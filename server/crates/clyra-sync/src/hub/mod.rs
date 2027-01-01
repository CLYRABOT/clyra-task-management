//! The live delta stream (design §5.5, `createSyncHub` in `packages/sync`): `/sync/ws`.
//!
//! One `LISTEN` connection per process. On `NOTIFY sync` the new actions of that workspace are read
//! once and handed to each of its sockets, which keeps what its sync groups allow. Presence,
//! session revocation and invitation nudges travel over `NOTIFY` too, in the same payloads as the
//! Node hub, so Rust and Node nodes can serve one workspace side by side.

use std::collections::{HashMap, HashSet};
use std::sync::atomic::{AtomicBool, AtomicU64, Ordering};
use std::sync::{Arc, Mutex, PoisonError};
use std::time::{Duration, Instant};

use axum::extract::ws::{CloseFrame, Message, WebSocket};
use clyra_domain::SYNC_SCHEMA_VERSION;
use serde_json::json;
use sqlx::PgPool;
use sqlx::postgres::PgListener;
use tokio::sync::{Mutex as AsyncMutex, mpsc};
use uuid::Uuid;

use clyra_commands::ErrorCode as CommandCode;
use clyra_commands::{SignIn, Who, load_actor, sync_groups_for};

/// Ping interval: under Cloudflare's ~100 s idle timeout, and finds dead peers.
pub const PING_EVERY: Duration = Duration::from_secs(25);
/// A connection further behind than this re-bootstraps instead of replaying the log.
const MAX_CATCH_UP: i64 = 5_000;
/// A node that stops announcing its presence for this long is considered gone.
const PRESENCE_TTL: Duration = Duration::from_secs(60);
/// Deliveries waiting for one socket. A socket this far behind is closed (4008) and resumes from
/// its cursor, as Node closes one whose send buffer passes 8 MB.
const INBOX: usize = 256;
/// Presence announcements carry at most this many users (NOTIFY payloads cap at 8 KB).
const ANNOUNCED_USERS: usize = 200;

const CHANNELS: [&str; 4] = ["sync", "presence", "session_revoked", "invitations"];

/// Close codes the client acts on (`engine.ts`).
pub mod close {
    pub const REBOOTSTRAP: u16 = 4000;
    pub const SCHEMA_VERSION: u16 = 4001;
    pub const NOT_A_MEMBER: u16 = 4003;
    pub const TOO_FAR_BEHIND: u16 = 4008;
    pub const SESSION_REVOKED: u16 = 4401;
    pub const GOING_AWAY: u16 = 1001;
    pub const ERROR: u16 = 1011;
}

/// One action of the log: what the hub filters on, and the `SyncAction` JSON it sends.
#[derive(Debug)]
struct Action {
    sync_id: i64,
    /// A `G` action: whoever is in its groups may see different things now.
    regroups: bool,
    groups: Vec<String>,
    json: String,
}

const ACTION_JSON: &str = "select sync_id, action = 'G', sync_groups,
       json_build_object('syncId', sync_id, 'model', model, 'modelId', model_id,
         'action', action, 'groups', sync_groups, 'data', data, 'clientTxId', client_tx_id)::text
  from sync_action";

type ActionRow = (i64, bool, Vec<String>, String);

fn to_actions(rows: Vec<ActionRow>) -> Vec<Action> {
    rows.into_iter()
        .map(|(sync_id, regroups, groups, json)| Action {
            sync_id,
            regroups,
            groups,
            json,
        })
        .collect()
}

enum ToConn {
    Actions(Arc<[Action]>),
    Text(String),
}

struct Entry {
    workspace: Uuid,
    principal: Uuid,
    session: String,
    inbox: mpsc::Sender<ToConn>,
    close: mpsc::Sender<(u16, &'static str)>,
}

impl Entry {
    fn deliver(&self, msg: ToConn) {
        if self.inbox.try_send(msg).is_err() {
            let _ = self
                .close
                .try_send((close::TOO_FAR_BEHIND, "too far behind"));
        }
    }
}

/// Who opened a socket, as the upgrade request showed it.
#[derive(Debug, Clone)]
pub struct Opener {
    pub principal: Uuid,
    pub session: String,
    pub sign_in: SignIn,
}

/// The hub of this process. Cheap to clone.
#[derive(Clone)]
pub struct Hub(Arc<Inner>);

impl std::fmt::Debug for Hub {
    fn fmt(&self, f: &mut std::fmt::Formatter<'_>) -> std::fmt::Result {
        f.debug_struct("Hub")
            .field("node", &self.0.node)
            .finish_non_exhaustive()
    }
}

#[derive(Default)]
struct Presence {
    /// Other nodes' users per workspace, with when they last said so.
    remote: HashMap<Uuid, HashMap<String, (Vec<String>, Instant)>>,
    /// The list last pushed per workspace, so an unchanged one isn't sent again.
    last_sent: HashMap<Uuid, String>,
}

struct Inner {
    pool: PgPool,
    node: Uuid,
    next_id: AtomicU64,
    conns: Mutex<HashMap<u64, Entry>>,
    /// Per workspace with sockets here: the last sync id read from the log.
    last_fetched: Mutex<HashMap<Uuid, i64>>,
    /// Reads of one workspace's log run one at a time.
    fanout_locks: Mutex<HashMap<Uuid, Arc<AsyncMutex<()>>>>,
    presence: Mutex<Presence>,
    stopping: AtomicBool,
}

/// The data behind these locks stays consistent even if a holder panicked.
fn lock<T>(m: &Mutex<T>) -> std::sync::MutexGuard<'_, T> {
    m.lock().unwrap_or_else(PoisonError::into_inner)
}

impl Hub {
    pub fn new(pool: PgPool) -> Self {
        Self(Arc::new(Inner {
            pool,
            node: Uuid::now_v7(),
            next_id: AtomicU64::new(1),
            conns: Mutex::default(),
            last_fetched: Mutex::default(),
            fanout_locks: Mutex::default(),
            presence: Mutex::default(),
            stopping: AtomicBool::new(false),
        }))
    }

    /// Starts listening and the presence heartbeat. Call once.
    pub fn start(&self) {
        tokio::spawn(self.clone().listen());
        let hub = self.clone();
        tokio::spawn(async move {
            let mut beat = tokio::time::interval(PING_EVERY);
            beat.tick().await;
            while !hub.0.stopping.load(Ordering::Relaxed) {
                beat.tick().await;
                for ws in hub.workspaces() {
                    hub.announce(ws).await;
                    hub.push_presence(ws);
                }
            }
        });
    }

    /// Closes every socket (1001), so a graceful shutdown doesn't wait on them.
    pub fn shutdown(&self) {
        self.0.stopping.store(true, Ordering::Relaxed);
        for entry in lock(&self.0.conns).values() {
            let _ = entry
                .close
                .try_send((close::GOING_AWAY, "server shutting down"));
        }
    }

    /// Sockets open on this node.
    pub fn connections(&self) -> usize {
        lock(&self.0.conns).len()
    }

    fn workspaces(&self) -> HashSet<Uuid> {
        lock(&self.0.conns).values().map(|e| e.workspace).collect()
    }

    async fn listen(self) {
        while !self.0.stopping.load(Ordering::Relaxed) {
            match PgListener::connect_with(&self.0.pool).await {
                Ok(mut listener) => {
                    if let Err(err) = listener.listen_all(CHANNELS).await {
                        tracing::warn!(error = %err, "sync LISTEN failed; retrying");
                    } else {
                        // Pick up anything committed while we weren't listening.
                        self.refetch_all();
                        self.receive(&mut listener).await;
                    }
                }
                Err(err) => tracing::warn!(error = %err, "sync LISTEN connect failed; retrying"),
            }
            tokio::time::sleep(Duration::from_secs(1)).await;
        }
    }

    async fn receive(&self, listener: &mut PgListener) {
        while !self.0.stopping.load(Ordering::Relaxed) {
            match listener.try_recv().await {
                Ok(Some(n)) => self.on_notification(n.channel(), n.payload()),
                // The connection dropped and sqlx reconnected: notifications may have been lost.
                Ok(None) => {
                    tracing::warn!("sync LISTEN connection lost; reconnected");
                    self.refetch_all();
                }
                Err(err) => {
                    tracing::warn!(error = %err, "sync LISTEN connection lost; reconnecting");
                    return;
                }
            }
        }
    }

    fn refetch_all(&self) {
        let known: Vec<Uuid> = lock(&self.0.last_fetched).keys().copied().collect();
        for ws in known {
            self.schedule_fanout(ws);
        }
    }

    fn on_notification(&self, channel: &str, payload: &str) {
        match channel {
            "presence" => self.on_remote_presence(payload),
            "session_revoked" => self.close_session(payload),
            "invitations" => self.on_invitations(payload),
            _ => {
                let ws = payload
                    .split(':')
                    .next()
                    .and_then(|w| Uuid::parse_str(w).ok());
                if let Some(ws) = ws {
                    self.schedule_fanout(ws);
                }
            }
        }
    }

    /// A session was revoked (on any node): its sockets here close with 4401.
    fn close_session(&self, session: &str) {
        if session.is_empty() {
            return;
        }
        for entry in lock(&self.0.conns)
            .values()
            .filter(|e| e.session == session)
        {
            let _ = entry
                .close
                .try_send((close::SESSION_REVOKED, "session revoked"));
        }
    }

    /// Only a nudge to refetch: the API decides what each person may see.
    fn on_invitations(&self, payload: &str) {
        let Some((kind, id)) = payload.split_once(':') else {
            return;
        };
        let Ok(id) = Uuid::parse_str(id) else { return };
        let (scope, pick): (&str, fn(&Entry, Uuid) -> bool) = match kind {
            "user" => ("mine", |e, id| e.principal == id),
            "ws" => ("workspace", |e, id| e.workspace == id),
            _ => return,
        };
        let text = json!({ "t": "invitations", "scope": scope }).to_string();
        for entry in lock(&self.0.conns).values().filter(|e| pick(e, id)) {
            entry.deliver(ToConn::Text(text.clone()));
        }
    }

    fn schedule_fanout(&self, ws: Uuid) {
        let hub = self.clone();
        tokio::spawn(async move {
            let gate = {
                let mut locks = lock(&hub.0.fanout_locks);
                locks.entry(ws).or_default().clone()
            };
            let _one_at_a_time = gate.lock().await;
            if let Err(err) = hub.fanout(ws).await {
                tracing::error!(error = %err, workspace = %ws, "sync fanout failed");
            }
        });
    }

    async fn fanout(&self, ws: Uuid) -> Result<(), sqlx::Error> {
        // Nobody on this node watches this workspace.
        let Some(from) = lock(&self.0.last_fetched).get(&ws).copied() else {
            return Ok(());
        };
        let sql = format!(
            "{ACTION_JSON} where workspace_id = $1 and sync_id > $2 order by sync_id limit {MAX_CATCH_UP}"
        );
        let rows: Vec<ActionRow> = sqlx::query_as(&sql)
            .bind(ws)
            .bind(from)
            .fetch_all(&self.0.pool)
            .await?;
        let Some(last) = rows.last().map(|r| r.0) else {
            return Ok(());
        };
        let full = rows.len() == usize::try_from(MAX_CATCH_UP).unwrap_or(usize::MAX);
        lock(&self.0.last_fetched).insert(ws, last);
        let actions: Arc<[Action]> = to_actions(rows).into();
        for entry in lock(&self.0.conns).values().filter(|e| e.workspace == ws) {
            entry.deliver(ToConn::Actions(actions.clone()));
        }
        if full {
            self.schedule_fanout(ws);
        }
        Ok(())
    }

    fn local_users(&self, ws: Uuid) -> Vec<String> {
        let users: HashSet<Uuid> = lock(&self.0.conns)
            .values()
            .filter(|e| e.workspace == ws)
            .map(|e| e.principal)
            .collect();
        users.into_iter().map(|u| u.to_string()).collect()
    }

    /// Everyone connected to the workspace, on any node, sorted.
    fn presence_of(&self, ws: Uuid) -> Vec<String> {
        let mut all: HashSet<String> = self.local_users(ws).into_iter().collect();
        let mut presence = lock(&self.0.presence);
        if let Some(nodes) = presence.remote.get_mut(&ws) {
            nodes.retain(|_, (_, at)| at.elapsed() <= PRESENCE_TTL);
            for (users, _) in nodes.values() {
                all.extend(users.iter().cloned());
            }
        }
        let mut all: Vec<String> = all.into_iter().collect();
        all.sort();
        all
    }

    /// Sends the merged list to this node's sockets, when it changed.
    fn push_presence(&self, ws: Uuid) {
        let users = self.presence_of(ws);
        let key = users.join(",");
        {
            let mut presence = lock(&self.0.presence);
            if presence.last_sent.get(&ws) == Some(&key) {
                return;
            }
            presence.last_sent.insert(ws, key);
        }
        let text = json!({ "t": "presence", "users": users }).to_string();
        for entry in lock(&self.0.conns).values().filter(|e| e.workspace == ws) {
            entry.deliver(ToConn::Text(text.clone()));
        }
    }

    async fn announce(&self, ws: Uuid) {
        let mut users = self.local_users(ws);
        users.truncate(ANNOUNCED_USERS);
        let payload = json!({ "node": self.0.node, "ws": ws, "users": users }).to_string();
        if let Err(err) = sqlx::query("select pg_notify('presence', $1)")
            .bind(payload)
            .execute(&self.0.pool)
            .await
        {
            tracing::debug!(error = %err, "presence announcement failed");
        }
    }

    fn presence_changed(&self, ws: Uuid) {
        self.push_presence(ws);
        let hub = self.clone();
        tokio::spawn(async move { hub.announce(ws).await });
    }

    fn on_remote_presence(&self, raw: &str) {
        #[derive(serde::Deserialize)]
        struct Announcement {
            node: String,
            ws: Uuid,
            users: Vec<String>,
        }
        let Ok(msg) = serde_json::from_str::<Announcement>(raw) else {
            return;
        };
        if msg.node == self.0.node.to_string() || !lock(&self.0.last_fetched).contains_key(&msg.ws)
        {
            return;
        }
        lock(&self.0.presence)
            .remote
            .entry(msg.ws)
            .or_default()
            .insert(msg.node, (msg.users, Instant::now()));
        self.push_presence(msg.ws);
    }

    /// Serves one upgraded socket until it closes. `version` is the client's schema version.
    pub async fn serve(
        self,
        mut socket: WebSocket,
        who: Opener,
        ws: Uuid,
        cursor: i64,
        version: i64,
    ) {
        if version != SYNC_SCHEMA_VERSION {
            let reload = json!({ "t": "reload", "schemaVersion": SYNC_SCHEMA_VERSION });
            let _ = socket.send(Message::Text(reload.to_string().into())).await;
            close_with(&mut socket, close::SCHEMA_VERSION, "schema version").await;
            return;
        }
        let groups = match self.groups_of(ws, &who).await {
            Ok(groups) => groups,
            Err(code) => {
                let reason = if code == close::NOT_A_MEMBER {
                    "not a member"
                } else {
                    "error"
                };
                close_with(&mut socket, code, reason).await;
                return;
            }
        };
        let (inbox_tx, inbox) = mpsc::channel(INBOX);
        let (close_tx, closer) = mpsc::channel(4);
        let id = self.0.next_id.fetch_add(1, Ordering::Relaxed);
        // Registered before the backlog is read, so nothing committed in between is missed.
        lock(&self.0.conns).insert(
            id,
            Entry {
                workspace: ws,
                principal: who.principal,
                session: who.session.clone(),
                inbox: inbox_tx,
                close: close_tx,
            },
        );
        let mut conn = Conn {
            hub: self.clone(),
            socket,
            who,
            ws,
            groups,
            cursor,
        };
        conn.run(inbox, closer).await;
        lock(&self.0.conns).remove(&id);
        self.presence_changed(ws);
    }

    /// The groups for this person, or the close code that ends their socket.
    async fn groups_of(&self, ws: Uuid, who: &Opener) -> Result<HashSet<String>, u16> {
        let mut conn = self.0.pool.acquire().await.map_err(|_| close::ERROR)?;
        match load_actor(
            &mut conn,
            ws,
            &Who::with_sign_in(who.principal, who.sign_in.clone()),
        )
        .await
        {
            Ok(actor) => Ok(sync_groups_for(&actor).into_iter().collect()),
            Err(err)
                if matches!(
                    err.code(),
                    Some(CommandCode::NotFound | CommandCode::LoginMethodNotAllowed)
                ) =>
            {
                Err(close::NOT_A_MEMBER)
            }
            Err(err) => {
                tracing::error!(error = %err, "sync connection failed");
                Err(close::ERROR)
            }
        }
    }
}

async fn close_with(socket: &mut WebSocket, code: u16, reason: &'static str) {
    let frame = CloseFrame {
        code,
        reason: reason.into(),
    };
    let _ = socket.send(Message::Close(Some(frame))).await;
}

/// Why a socket's loop ended.
enum End {
    /// Closed with this code and reason.
    Close(u16, &'static str),
    /// The peer went away or stopped answering pings.
    Gone,
}

struct Conn {
    hub: Hub,
    socket: WebSocket,
    who: Opener,
    ws: Uuid,
    groups: HashSet<String>,
    cursor: i64,
}

impl Conn {
    async fn run(
        &mut self,
        mut inbox: mpsc::Receiver<ToConn>,
        mut closer: mpsc::Receiver<(u16, &'static str)>,
    ) {
        match self.catch_up().await {
            Ok(None) => {}
            Ok(Some(End::Close(code, reason))) => {
                return close_with(&mut self.socket, code, reason).await;
            }
            Ok(Some(End::Gone)) => return,
            Err(err) => {
                tracing::error!(error = %err, "sync connection failed");
                return close_with(&mut self.socket, close::ERROR, "error").await;
            }
        }
        // The newcomer gets the current list; everyone else hears about the newcomer.
        let users = self.hub.presence_of(self.ws);
        if self
            .text(json!({ "t": "presence", "users": users }).to_string())
            .await
            .is_err()
        {
            return;
        }
        self.hub.presence_changed(self.ws);

        let mut ping = tokio::time::interval(PING_EVERY);
        ping.tick().await;
        let mut alive = true;
        let end = loop {
            tokio::select! {
                biased;
                Some((code, reason)) = closer.recv() => break End::Close(code, reason),
                msg = self.socket.recv() => match msg {
                    Some(Ok(Message::Close(_)) | Err(_)) | None => break End::Gone,
                    Some(Ok(_)) => alive = true,
                },
                Some(msg) = inbox.recv() => {
                    let sent = match msg {
                        ToConn::Actions(actions) => self.deliver(&actions).await,
                        ToConn::Text(text) => self.text(text).await.map(|()| None),
                    };
                    match sent {
                        Ok(None) => {}
                        Ok(Some(end)) => break end,
                        Err(()) => break End::Gone,
                    }
                }
                _ = ping.tick() => {
                    if !alive {
                        break End::Gone;
                    }
                    alive = false;
                    let pinged = self.socket.send(Message::Ping(Vec::new().into())).await.is_ok()
                        && self.text(json!({ "t": "ping" }).to_string()).await.is_ok();
                    if !pinged {
                        break End::Gone;
                    }
                }
            }
        };
        if let End::Close(code, reason) = end {
            close_with(&mut self.socket, code, reason).await;
        }
    }

    async fn text(&mut self, text: String) -> Result<(), ()> {
        self.socket
            .send(Message::Text(text.into()))
            .await
            .map_err(|_| ())
    }

    /// Replays the log after the client's cursor, or tells it to bootstrap again.
    async fn catch_up(&mut self) -> Result<Option<End>, sqlx::Error> {
        let pool = &self.hub.0.pool;
        let head: i64 = sqlx::query_scalar("select last_sync_id from workspace where id = $1")
            .bind(self.ws)
            .fetch_optional(pool)
            .await?
            .unwrap_or(0);
        lock(&self.hub.0.last_fetched)
            .entry(self.ws)
            .or_insert(head);
        let oldest: i64 = sqlx::query_scalar(
            "select coalesce(min(sync_id), 0) from sync_action where workspace_id = $1",
        )
        .bind(self.ws)
        .fetch_one(pool)
        .await?;
        let too_old = self.cursor > 0 && oldest > self.cursor + 1;
        if head - self.cursor > MAX_CATCH_UP || too_old {
            let reason = if too_old {
                "cursor_too_old"
            } else {
                "too_far_behind"
            };
            let msg = json!({ "t": "rebootstrap", "reason": reason }).to_string();
            if self.text(msg).await.is_err() {
                return Ok(Some(End::Gone));
            }
            return Ok(Some(End::Close(close::REBOOTSTRAP, "rebootstrap")));
        }
        let sql =
            format!("{ACTION_JSON} where workspace_id = $1 and sync_id > $2 order by sync_id");
        let rows: Vec<ActionRow> = sqlx::query_as(&sql)
            .bind(self.ws)
            .bind(self.cursor)
            .fetch_all(pool)
            .await?;
        Ok(self
            .deliver(&to_actions(rows))
            .await
            .unwrap_or(Some(End::Gone)))
    }

    /// Sends what this socket's groups allow, switching groups at each `G` action for them.
    async fn deliver(&mut self, actions: &[Action]) -> Result<Option<End>, ()> {
        let mut out: Vec<&str> = Vec::new();
        let mut cursor = self.cursor;
        for a in actions {
            if a.sync_id <= cursor {
                continue;
            }
            let mine = a.groups.iter().any(|g| self.groups.contains(g));
            if a.regroups && mine {
                // Visibility changed: flush what came before under the old groups, then switch.
                if !out.is_empty() {
                    let delta = delta(&std::mem::take(&mut out), cursor);
                    self.text(delta).await?;
                }
                let Ok(now) = self.hub.groups_of(self.ws, &self.who).await else {
                    return Ok(Some(End::Close(close::NOT_A_MEMBER, "no longer a member")));
                };
                let mut added: Vec<&String> = now.difference(&self.groups).collect();
                let mut removed: Vec<&String> = self.groups.difference(&now).collect();
                added.sort();
                removed.sort();
                cursor = a.sync_id;
                if !added.is_empty() || !removed.is_empty() {
                    let msg = json!({ "t": "groups", "added": added, "removed": removed, "syncId": a.sync_id });
                    self.text(msg.to_string()).await?;
                }
                self.groups = now;
                continue;
            }
            if mine {
                out.push(&a.json);
            }
            cursor = a.sync_id;
        }
        self.cursor = cursor;
        // The cursor always advances, even when nothing was visible, so clients can await their tx.
        self.text(delta(&out, cursor)).await?;
        Ok(None)
    }
}

/// `{"t":"delta","actions":[…],"lastSyncId":n}` from actions already in JSON.
fn delta(actions: &[&str], last: i64) -> String {
    let mut s = String::with_capacity(actions.iter().map(|a| a.len() + 1).sum::<usize>() + 48);
    s.push_str("{\"t\":\"delta\",\"actions\":[");
    for (i, a) in actions.iter().enumerate() {
        if i > 0 {
            s.push(',');
        }
        s.push_str(a);
    }
    s.push_str("],\"lastSyncId\":");
    s.push_str(&last.to_string());
    s.push('}');
    s
}
