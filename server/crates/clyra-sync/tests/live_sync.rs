//! `/sync/ws`, the live delta stream, as the browser uses it: who may connect, what each person
//! receives as the log grows, how visibility changes reach an open socket, and presence. The log
//! is appended to as Node's `appendSyncActions` does, `NOTIFY` included. Needs `DATABASE_URL`.

use std::net::SocketAddr;
use std::time::Duration;

use base64::Engine as _;
use clyra_auth::SessionCookie;
use clyra_domain::SYNC_SCHEMA_VERSION;
use clyra_sync::{Hub, SyncState, router};
use clyra_testing::FreshDatabase;
use futures_util::{SinkExt as _, StreamExt as _};
use hmac::{Hmac, Mac as _};
use serde_json::{Value, json};
use sqlx::PgPool;
use tokio::net::TcpStream;
use tokio_tungstenite::tungstenite::client::IntoClientRequest as _;
use tokio_tungstenite::tungstenite::{Error as WsError, Message};
use tokio_tungstenite::{MaybeTlsStream, WebSocketStream};
use uuid::Uuid;

const SECRET: &str = "test-secret-key-that-is-32-chars!!";
const ORIGIN: &str = "http://localhost:5183";
const WAIT: Duration = Duration::from_secs(5);

type Socket = WebSocketStream<MaybeTlsStream<TcpStream>>;

/// A Better Auth session cookie for `token`, signed as Better Auth signs it.
fn cookie_for(token: &str) -> String {
    let mut mac = Hmac::<sha2::Sha256>::new_from_slice(SECRET.as_bytes()).expect("a key");
    mac.update(token.as_bytes());
    let sig = base64::engine::general_purpose::STANDARD.encode(mac.finalize().into_bytes());
    let value = format!("{token}.{sig}");
    let value = percent_encoding::utf8_percent_encode(&value, percent_encoding::NON_ALPHANUMERIC);
    format!("better-auth.session_token={value}")
}

struct Person {
    id: Uuid,
    session: Uuid,
    cookie: String,
}

struct Place {
    db: FreshDatabase,
    pool: PgPool,
    addr: SocketAddr,
    hub: Hub,
    workspace: Uuid,
    team: Uuid,
}

impl Place {
    async fn new() -> Option<Self> {
        let db = FreshDatabase::create().await?;
        clyra_db::migrate(&db.url).await.expect("migrated");
        let pool = clyra_db::connect(&db.url, 5).expect("a postgres URL");
        let workspace = Uuid::now_v7();
        sqlx::query("insert into workspace (id, name, url_key) values ($1, 'Acme', 'acme')")
            .bind(workspace)
            .execute(&pool)
            .await
            .expect("workspace");
        let team = Uuid::now_v7();
        sqlx::query(
            "insert into team (id, workspace_id, name, key) values ($1, $2, 'Engineering', 'ENG')",
        )
        .bind(team)
        .bind(workspace)
        .execute(&pool)
        .await
        .expect("team");
        let hub = Hub::new(pool.clone());
        hub.start();
        let app = router(SyncState {
            pool: pool.clone(),
            cookie: SessionCookie::new(ORIGIN, SECRET),
            hub: hub.clone(),
            allowed_origin: ORIGIN.into(),
        });
        let listener = tokio::net::TcpListener::bind("127.0.0.1:0")
            .await
            .expect("a port");
        let addr = listener.local_addr().expect("an address");
        tokio::spawn(async move { axum::serve(listener, app).await });
        // The hub's LISTEN connection needs a moment before a NOTIFY can reach it.
        tokio::time::sleep(Duration::from_millis(300)).await;
        Some(Self {
            db,
            pool,
            addr,
            hub,
            workspace,
            team,
        })
    }

    async fn done(self) {
        self.hub.shutdown();
        self.pool.close().await;
        self.db.drop_now().await;
    }

    /// Someone signed in, a member of the workspace with `role` (None: not in it).
    async fn person(&self, name: &str, role: Option<&str>) -> Person {
        let id = Uuid::now_v7();
        let session = Uuid::now_v7();
        let token = format!("tok-{id}");
        sqlx::query(r#"insert into "user" (id, name, email, username) values ($1, $2, $3, $4)"#)
            .bind(id)
            .bind(name)
            .bind(format!("{id}@example.com"))
            .bind(id.to_string())
            .execute(&self.pool)
            .await
            .expect("user");
        sqlx::query("insert into principal (id, kind) values ($1, 'user')")
            .bind(id)
            .execute(&self.pool)
            .await
            .expect("principal");
        sqlx::query(
            "insert into session (id, token, user_id, expires_at) values ($1, $2, $3, now() + interval '1 hour')",
        )
        .bind(session)
        .bind(&token)
        .bind(id)
        .execute(&self.pool)
        .await
        .expect("session");
        if let Some(role) = role {
            sqlx::query(
                "insert into member (id, workspace_id, principal_id, role) values ($1, $2, $3, $4::member_role)",
            )
            .bind(Uuid::now_v7())
            .bind(self.workspace)
            .bind(id)
            .bind(role)
            .execute(&self.pool)
            .await
            .expect("member");
        }
        Person {
            id,
            session,
            cookie: cookie_for(&token),
        }
    }

    async fn join_team(&self, who: &Person) {
        sqlx::query(
            "insert into team_member (id, workspace_id, team_id, principal_id, role) values ($1, $2, $3, $4, 'member')",
        )
        .bind(Uuid::now_v7())
        .bind(self.workspace)
        .bind(self.team)
        .bind(who.id)
        .execute(&self.pool)
        .await
        .expect("team member");
    }

    /// Appends one action to the log and notifies, as a Node command does. Returns its sync id.
    async fn append(&self, model: &str, action: &str, groups: &[String], tx: Option<Uuid>) -> i64 {
        let mut t = self.pool.begin().await.expect("a transaction");
        let id: i64 = sqlx::query_scalar(
            "update workspace set last_sync_id = last_sync_id + 1 where id = $1 returning last_sync_id",
        )
        .bind(self.workspace)
        .fetch_one(&mut *t)
        .await
        .expect("a sync id");
        sqlx::query(
            "insert into sync_action (workspace_id, sync_id, model, model_id, action, sync_groups, data, client_tx_id)
             values ($1, $2, $3, $4, $5, $6, $7, $8)",
        )
        .bind(self.workspace)
        .bind(id)
        .bind(model)
        .bind(Uuid::now_v7())
        .bind(action)
        .bind(groups)
        .bind(json!({ "title": "Fix login" }))
        .bind(tx)
        .execute(&mut *t)
        .await
        .expect("an action");
        sqlx::query("select pg_notify('sync', $1)")
            .bind(format!("{}:{id}", self.workspace))
            .execute(&mut *t)
            .await
            .expect("notified");
        t.commit().await.expect("committed");
        id
    }

    fn team_group(&self) -> String {
        format!("team:{}", self.team)
    }

    fn url(&self, cursor: i64, version: i64) -> String {
        format!(
            "ws://{}/sync/ws?workspaceId={}&cursor={cursor}&schemaVersion={version}",
            self.addr, self.workspace
        )
    }

    async fn connect_to(
        &self,
        url: &str,
        cookie: Option<&str>,
        origin: &str,
    ) -> Result<Socket, u16> {
        let mut req = url.into_client_request().expect("a request");
        req.headers_mut()
            .insert("origin", origin.parse().expect("a header"));
        if let Some(cookie) = cookie {
            req.headers_mut()
                .insert("cookie", cookie.parse().expect("a header"));
        }
        match tokio_tungstenite::connect_async(req).await {
            Ok((socket, _)) => Ok(socket),
            Err(WsError::Http(res)) => Err(res.status().as_u16()),
            Err(err) => panic!("connect: {err}"),
        }
    }

    async fn watch(&self, who: &Person, cursor: i64) -> Socket {
        let url = self.url(cursor, SYNC_SCHEMA_VERSION);
        self.connect_to(&url, Some(&who.cookie), ORIGIN)
            .await
            .expect("connected")
    }
}

/// The next message matching `pred` (pings skipped), or a panic after [`WAIT`].
async fn next(socket: &mut Socket, pred: impl Fn(&Value) -> bool) -> Value {
    tokio::time::timeout(WAIT, async {
        loop {
            match socket.next().await {
                Some(Ok(Message::Text(text))) => {
                    let msg: Value = serde_json::from_str(&text).expect("JSON");
                    if pred(&msg) {
                        return msg;
                    }
                }
                Some(Ok(_)) => {}
                other => panic!("socket ended while waiting: {other:?}"),
            }
        }
    })
    .await
    .expect("the message arrived in time")
}

/// The close code the server ended the socket with.
async fn closed(socket: &mut Socket) -> u16 {
    tokio::time::timeout(WAIT, async {
        loop {
            match socket.next().await {
                Some(Ok(Message::Close(Some(frame)))) => return u16::from(frame.code),
                Some(Ok(_)) => {}
                other => panic!("socket ended without a close frame: {other:?}"),
            }
        }
    })
    .await
    .expect("closed in time")
}

fn is(t: &'static str) -> impl Fn(&Value) -> bool {
    move |m| m["t"] == t
}

mod refused_connections {
    use super::*;

    #[tokio::test]
    async fn refuses_a_socket_from_a_foreign_origin() {
        let Some(place) = Place::new().await else {
            return;
        };
        let owner = place.person("Owner", Some("admin")).await;
        let url = place.url(0, SYNC_SCHEMA_VERSION);
        let refused = place
            .connect_to(&url, Some(&owner.cookie), "https://evil.test")
            .await;
        assert_eq!(refused.err(), Some(403));
        place.done().await;
    }

    #[tokio::test]
    async fn refuses_a_socket_nobody_is_signed_in_for() {
        let Some(place) = Place::new().await else {
            return;
        };
        let url = place.url(0, SYNC_SCHEMA_VERSION);
        assert_eq!(place.connect_to(&url, None, ORIGIN).await.err(), Some(401));
        place.done().await;
    }

    #[tokio::test]
    async fn refuses_a_malformed_workspace_id_or_cursor() {
        let Some(place) = Place::new().await else {
            return;
        };
        let owner = place.person("Owner", Some("admin")).await;
        let bad_ws = format!("ws://{}/sync/ws?workspaceId=acme&cursor=0", place.addr);
        assert_eq!(
            place
                .connect_to(&bad_ws, Some(&owner.cookie), ORIGIN)
                .await
                .err(),
            Some(400)
        );
        let bad_cursor = place.url(-1, SYNC_SCHEMA_VERSION);
        assert_eq!(
            place
                .connect_to(&bad_cursor, Some(&owner.cookie), ORIGIN)
                .await
                .err(),
            Some(400)
        );
        place.done().await;
    }

    #[tokio::test]
    async fn tells_an_outdated_client_to_reload_with_the_servers_schema_version() {
        let Some(place) = Place::new().await else {
            return;
        };
        let owner = place.person("Owner", Some("admin")).await;
        let url = place.url(0, SYNC_SCHEMA_VERSION - 1);
        let mut old = place
            .connect_to(&url, Some(&owner.cookie), ORIGIN)
            .await
            .expect("opened");
        let reload = next(&mut old, is("reload")).await;
        assert_eq!(reload["schemaVersion"], SYNC_SCHEMA_VERSION);
        assert_eq!(closed(&mut old).await, 4001);
        place.done().await;
    }

    #[tokio::test]
    async fn closes_the_socket_of_someone_outside_the_workspace() {
        let Some(place) = Place::new().await else {
            return;
        };
        let stranger = place.person("Stranger", None).await;
        let mut socket = place.watch(&stranger, 0).await;
        assert_eq!(closed(&mut socket).await, 4003);
        place.done().await;
    }
}

mod changes {
    use super::*;

    #[tokio::test]
    async fn replays_what_happened_after_the_clients_cursor() {
        let Some(place) = Place::new().await else {
            return;
        };
        let owner = place.person("Owner", Some("admin")).await;
        place.join_team(&owner).await;
        let first = place
            .append("issue", "I", &[place.team_group()], None)
            .await;
        let second = place
            .append("issue", "U", &[place.team_group()], None)
            .await;
        let mut socket = place.watch(&owner, first).await;
        let delta = next(&mut socket, is("delta")).await;
        assert_eq!(delta["lastSyncId"], second);
        let ids: Vec<&Value> = delta["actions"]
            .as_array()
            .expect("actions")
            .iter()
            .map(|a| &a["syncId"])
            .collect();
        assert_eq!(ids, [&json!(second)]);
        place.done().await;
    }

    #[tokio::test]
    async fn streams_a_change_live_tagged_with_its_client_transaction_id() {
        let Some(place) = Place::new().await else {
            return;
        };
        let owner = place.person("Owner", Some("admin")).await;
        place.join_team(&owner).await;
        let mut socket = place.watch(&owner, 0).await;
        next(&mut socket, is("presence")).await;
        let tx = Uuid::now_v7();
        let id = place
            .append("issue", "I", &[place.team_group()], Some(tx))
            .await;
        let delta = next(&mut socket, |m| m["t"] == "delta" && m["lastSyncId"] == id).await;
        let action = &delta["actions"][0];
        assert_eq!(action["model"], "issue");
        assert_eq!(action["action"], "I");
        assert_eq!(action["clientTxId"], tx.to_string());
        assert_eq!(action["groups"], json!([place.team_group()]));
        assert_eq!(action["data"], json!({ "title": "Fix login" }));
        place.done().await;
    }

    #[tokio::test]
    async fn hides_a_change_outside_the_persons_groups_but_still_moves_their_cursor() {
        let Some(place) = Place::new().await else {
            return;
        };
        let guest = place.person("Gus", Some("guest")).await;
        let mut socket = place.watch(&guest, 0).await;
        next(&mut socket, is("presence")).await;
        let id = place
            .append("issue", "I", &[place.team_group()], None)
            .await;
        let delta = next(&mut socket, |m| m["t"] == "delta" && m["lastSyncId"] == id).await;
        assert_eq!(delta["actions"], json!([]));
        place.done().await;
    }

    #[tokio::test]
    async fn tells_a_client_too_far_behind_to_bootstrap_again() {
        let Some(place) = Place::new().await else {
            return;
        };
        let owner = place.person("Owner", Some("admin")).await;
        sqlx::query("update workspace set last_sync_id = 6000 where id = $1")
            .bind(place.workspace)
            .execute(&place.pool)
            .await
            .expect("a long history");
        let mut socket = place.watch(&owner, 10).await;
        assert_eq!(
            next(&mut socket, is("rebootstrap")).await["reason"],
            "too_far_behind"
        );
        assert_eq!(closed(&mut socket).await, 4000);
        place.done().await;
    }
}

mod access_changing_live {
    use super::*;

    #[tokio::test]
    async fn adds_a_team_live_when_a_guest_joins_it() {
        let Some(place) = Place::new().await else {
            return;
        };
        let guest = place.person("Gus", Some("guest")).await;
        let mut socket = place.watch(&guest, 0).await;
        next(&mut socket, is("presence")).await;
        place.join_team(&guest).await;
        let id = place
            .append("team_member", "G", &[format!("user:{}", guest.id)], None)
            .await;
        let groups = next(&mut socket, is("groups")).await;
        assert_eq!(groups["added"], json!([place.team_group()]));
        assert_eq!(groups["removed"], json!([]));
        assert_eq!(groups["syncId"], id);
        // From then on the team's changes reach them.
        let change = place
            .append("issue", "I", &[place.team_group()], None)
            .await;
        let delta = next(&mut socket, |m| {
            m["t"] == "delta" && m["lastSyncId"] == change
        })
        .await;
        assert_eq!(delta["actions"][0]["syncId"], change);
        place.done().await;
    }

    #[tokio::test]
    async fn closes_a_members_live_socket_when_theyre_suspended() {
        let Some(place) = Place::new().await else {
            return;
        };
        let sue = place.person("Sue", Some("member")).await;
        let mut socket = place.watch(&sue, 0).await;
        next(&mut socket, is("presence")).await;
        sqlx::query("update member set status = 'suspended' where principal_id = $1")
            .bind(sue.id)
            .execute(&place.pool)
            .await
            .expect("suspended");
        place
            .append("member", "G", &[format!("user:{}", sue.id)], None)
            .await;
        assert_eq!(closed(&mut socket).await, 4003);
        place.done().await;
    }

    #[tokio::test]
    async fn closes_the_sockets_of_a_revoked_session() {
        let Some(place) = Place::new().await else {
            return;
        };
        let owner = place.person("Owner", Some("admin")).await;
        let mut socket = place.watch(&owner, 0).await;
        next(&mut socket, is("presence")).await;
        sqlx::query("select pg_notify('session_revoked', $1)")
            .bind(owner.session.to_string())
            .execute(&place.pool)
            .await
            .expect("notified");
        assert_eq!(closed(&mut socket).await, 4401);
        place.done().await;
    }

    #[tokio::test]
    async fn nudges_a_person_to_refetch_their_invitations() {
        let Some(place) = Place::new().await else {
            return;
        };
        let owner = place.person("Owner", Some("admin")).await;
        let mut socket = place.watch(&owner, 0).await;
        next(&mut socket, is("presence")).await;
        sqlx::query("select pg_notify('invitations', $1)")
            .bind(format!("user:{}", owner.id))
            .execute(&place.pool)
            .await
            .expect("notified");
        assert_eq!(next(&mut socket, is("invitations")).await["scope"], "mine");
        place.done().await;
    }
}

mod presence {
    use super::*;

    fn online(ids: &[Uuid]) -> Value {
        let mut ids: Vec<String> = ids.iter().map(ToString::to_string).collect();
        ids.sort();
        json!(ids)
    }

    #[tokio::test]
    async fn lists_everyone_connected_to_the_workspace() {
        let Some(place) = Place::new().await else {
            return;
        };
        let owner = place.person("Owner", Some("admin")).await;
        let guest = place.person("Gus", Some("guest")).await;
        let mut a = place.watch(&owner, 0).await;
        next(&mut a, |m| {
            m["t"] == "presence" && m["users"] == online(&[owner.id])
        })
        .await;
        let mut b = place.watch(&guest, 0).await;
        let both = online(&[owner.id, guest.id]);
        next(&mut b, |m| m["t"] == "presence" && m["users"] == both).await;
        next(&mut a, |m| m["t"] == "presence" && m["users"] == both).await;
        place.done().await;
    }

    #[tokio::test]
    async fn drops_someone_from_the_list_when_they_disconnect() {
        let Some(place) = Place::new().await else {
            return;
        };
        let owner = place.person("Owner", Some("admin")).await;
        let guest = place.person("Gus", Some("guest")).await;
        let mut a = place.watch(&owner, 0).await;
        let mut b = place.watch(&guest, 0).await;
        next(&mut a, |m| {
            m["t"] == "presence" && m["users"] == online(&[owner.id, guest.id])
        })
        .await;
        b.close(None).await.expect("closed");
        next(&mut a, |m| {
            m["t"] == "presence" && m["users"] == online(&[owner.id])
        })
        .await;
        let _ = a.send(Message::Close(None)).await;
        place.done().await;
    }
}
