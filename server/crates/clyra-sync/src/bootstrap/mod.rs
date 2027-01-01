//! Bootstrap (design §5.4, `bootstrap()` in `packages/sync`): everything a client renders from,
//! read from ONE repeatable-read snapshot so the cursor in the meta line matches the rows exactly.
//!
//! Unlike Node, rows are streamed as they are read: Postgres builds each line's JSON, and the
//! body is sent in chunks, so a large workspace never sits in memory whole. Refusals (sign-in,
//! membership) happen before the first byte; a failure later cuts the body short, and a body
//! without its meta line is one the client throws away.

use std::io;

use bytes::Bytes;
use clyra_domain::{EAGER_CLOSED_ISSUE_DAYS, NOTIFICATIONS_PER_USER, Role, SYNC_SCHEMA_VERSION};
use futures_util::TryStreamExt as _;
use sqlx::postgres::PgArguments;
use sqlx::query::QueryScalar;
use sqlx::{PgConnection, PgPool, Postgres};
use tokio::sync::mpsc;
use uuid::Uuid;

use crate::documents::visible_root_ids;
use crate::error::SyncError;
use clyra_commands::models::Model;
use clyra_commands::{Actor, SignIn, Who, load_actor, sync_groups_for};

use crate::lines;

/// Chunks of about this size go to the socket; small enough to start sending early.
const CHUNK: usize = 64 * 1024;

pub type Chunk = Result<Bytes, io::Error>;

/// What to read: the whole workspace, or only some teams (a partial bootstrap after gaining
/// access to them).
#[derive(Debug, Clone, Default)]
pub struct Scope {
    pub teams: Option<Vec<Uuid>>,
}

/// Opens the snapshot and checks access, then streams the lines from a task that owns the
/// snapshot. Dropping the receiver (the client went away) stops the reads and ends the snapshot.
pub async fn bootstrap(
    pool: &PgPool,
    workspace_id: Uuid,
    principal_id: Uuid,
    sign_in: &SignIn,
    scope: Scope,
) -> Result<mpsc::Receiver<Chunk>, SyncError> {
    let mut tx = pool.begin().await?;
    sqlx::query("set transaction isolation level repeatable read, read only")
        .execute(&mut *tx)
        .await?;
    let actor = load_actor(
        &mut tx,
        workspace_id,
        &Who::with_sign_in(principal_id, sign_in.clone()),
    )
    .await?;
    let (sender, receiver) = mpsc::channel(4);
    tokio::spawn(async move {
        let mut out = Out {
            buf: String::with_capacity(CHUNK * 2),
            sender,
        };
        match write_all(&mut tx, &actor, &scope, &mut out).await {
            Ok(()) => {
                // Read only: nothing to commit, ending it is all.
                if let Err(err) = tx.rollback().await {
                    tracing::warn!(error = %err, "ending the bootstrap snapshot failed");
                }
            }
            Err(Stop::Closed) => {}
            Err(Stop::Database(err)) => {
                tracing::error!(error = %err, %workspace_id, "bootstrap failed mid-stream");
                // The cause stays on the server: an error in the body only aborts the response.
                let _ = out.sender.send(Err(io::Error::other(err))).await;
            }
        }
    });
    Ok(receiver)
}

enum Stop {
    /// The client went away.
    Closed,
    Database(sqlx::Error),
}

impl From<sqlx::Error> for Stop {
    fn from(err: sqlx::Error) -> Self {
        Self::Database(err)
    }
}

struct Out {
    buf: String,
    sender: mpsc::Sender<Chunk>,
}

impl Out {
    async fn push(&mut self, model: &str, row: &str) -> Result<(), Stop> {
        lines::line(&mut self.buf, model, row);
        self.buf.push('\n');
        if self.buf.len() >= CHUNK {
            self.flush().await
        } else {
            Ok(())
        }
    }

    async fn flush(&mut self) -> Result<(), Stop> {
        if self.buf.is_empty() {
            return Ok(());
        }
        let chunk = std::mem::replace(&mut self.buf, String::with_capacity(CHUNK * 2));
        self.sender
            .send(Ok(Bytes::from(chunk)))
            .await
            .map_err(|_| Stop::Closed)
    }
}

/// Runs one model query and writes a line per row.
async fn emit(
    out: &mut Out,
    conn: &mut PgConnection,
    model: &Model,
    query: QueryScalar<'_, Postgres, String, PgArguments>,
) -> Result<(), Stop> {
    let mut rows = query.fetch(&mut *conn);
    while let Some(row) = rows.try_next().await? {
        out.push(model.name, &row).await?;
    }
    Ok(())
}

/// The eager issues of the teams in `$1` (Node's rule): open, closed in the last
/// [`EAGER_CLOSED_ISSUE_DAYS`] days, or what one of my notifications (`$2` workspace, `$3` me) is
/// about. Older closed ones load lazily through `/sync/batch`.
fn eager_issues(alias: &str) -> String {
    format!(
        "{alias}.team_id = any($1) and {alias}.deleted_at is null and {alias}.archived_at is null
         and (({alias}.completed_at is null and {alias}.canceled_at is null)
              or {alias}.completed_at > now() - interval '{EAGER_CLOSED_ISSUE_DAYS} days'
              or {alias}.canceled_at > now() - interval '{EAGER_CLOSED_ISSUE_DAYS} days'
              or {alias}.id in (select n.issue_id from notification n
                                 where n.workspace_id = $2 and n.user_id = $3))"
    )
}

/// Live projects shared with any team in `$1`.
const VISIBLE_PROJECTS: &str = "select p.id from project p where p.deleted_at is null
     and p.id in (select pt.project_id from project_team pt where pt.team_id = any($1))";

/// Initiatives that aren't deleted, in workspace `$1`.
const LIVE_INITIATIVES: &str =
    "select i.id from initiative i where i.workspace_id = $1 and i.deleted_at is null";

#[expect(
    clippy::too_many_lines,
    reason = "one query per model, in the order Node sends them"
)]
async fn write_all(
    conn: &mut PgConnection,
    actor: &Actor,
    scope: &Scope,
    out: &mut Out,
) -> Result<(), Stop> {
    use clyra_commands::models::{
        COMMENT, COMMENT_REACTION, CYCLE, DOCUMENT, DOCUMENT_MEMBER, DOCUMENT_PIN, DOCUMENT_VIEW,
        FAVORITE, FAVORITE_FOLDER, INITIATIVE, INITIATIVE_PARENT, INITIATIVE_PROJECT,
        INITIATIVE_UPDATE, INITIATIVE_UPDATE_REACTION, ISSUE, ISSUE_LABEL, ISSUE_REACTION,
        ISSUE_RELATION, LABEL, NOTIFICATION, PROJECT, PROJECT_DEPENDENCY, PROJECT_LABEL,
        PROJECT_MILESTONE, PROJECT_UPDATE, PROJECT_UPDATE_REACTION, REMINDER, SUBSCRIPTION, TEAM,
        TEAM_MEMBER, TEAM_NOTIFICATION_SETTING, TEAM_RESOURCE, USER, VIEW, VIEW_SUBSCRIPTION,
        WORKFLOW_STATE,
    };

    let ws = actor.workspace_id;
    let me = actor.principal_id;
    let last_sync_id: i64 = sqlx::query_scalar("select last_sync_id from workspace where id = $1")
        .bind(ws)
        .fetch_optional(&mut *conn)
        .await?
        .unwrap_or(0);
    let partial = scope.teams.is_some();
    let team_ids: Vec<Uuid> = match &scope.teams {
        Some(wanted) => actor
            .team_ids
            .iter()
            .copied()
            .filter(|t| wanted.contains(t))
            .collect(),
        None => actor.team_ids.clone(),
    };
    let mine = |table: &str| format!("{table} t where t.workspace_id = $1 and t.user_id = $2");

    if !partial {
        let sql = USER.select(
            r#"member t left join "user" u on u.id = t.principal_id where t.workspace_id = $1"#,
        );
        emit(out, conn, &USER, sqlx::query_scalar(&sql).bind(ws)).await?;
        let sql = LABEL.select("label t where t.workspace_id = $1 and t.team_id is null");
        emit(out, conn, &LABEL, sqlx::query_scalar(&sql).bind(ws)).await?;
        let sql = PROJECT_LABEL.select("project_label t where t.workspace_id = $1");
        emit(out, conn, &PROJECT_LABEL, sqlx::query_scalar(&sql).bind(ws)).await?;
        // Personal rows: only mine (they sync to the user: group).
        for model in [
            &FAVORITE_FOLDER,
            &FAVORITE,
            &SUBSCRIPTION,
            &TEAM_NOTIFICATION_SETTING,
        ] {
            let sql = model.select(&mine(model.name));
            emit(out, conn, model, sqlx::query_scalar(&sql).bind(ws).bind(me)).await?;
        }
        let sql = NOTIFICATION.select(&format!(
            "{} order by t.created_at desc limit {NOTIFICATIONS_PER_USER}",
            mine("notification")
        ));
        emit(
            out,
            conn,
            &NOTIFICATION,
            sqlx::query_scalar(&sql).bind(ws).bind(me),
        )
        .await?;
        // Initiatives are for members; guests don't see them.
        if actor.role != Role::Guest {
            let sql = INITIATIVE
                .select("initiative t where t.workspace_id = $1 and t.deleted_at is null");
            emit(out, conn, &INITIATIVE, sqlx::query_scalar(&sql).bind(ws)).await?;
            // Updates of soft-deleted initiatives stay in the database but not in replicas.
            for model in [&INITIATIVE_UPDATE, &INITIATIVE_UPDATE_REACTION] {
                let sql = model.select(&format!(
                    "{} t where t.initiative_id in ({LIVE_INITIATIVES})",
                    model.name
                ));
                emit(out, conn, model, sqlx::query_scalar(&sql).bind(ws)).await?;
            }
            for model in [&INITIATIVE_PARENT, &INITIATIVE_PROJECT] {
                let sql = model.select(&format!("{} t where t.workspace_id = $1", model.name));
                emit(out, conn, model, sqlx::query_scalar(&sql).bind(ws)).await?;
            }
        }
    }

    if !team_ids.is_empty() {
        let sql = TEAM.select("team t where t.id = any($1)");
        emit(out, conn, &TEAM, sqlx::query_scalar(&sql).bind(&team_ids)).await?;
        for model in [
            &TEAM_MEMBER,
            &WORKFLOW_STATE,
            &LABEL,
            &CYCLE,
            &TEAM_RESOURCE,
        ] {
            let sql = model.select(&format!("{} t where t.team_id = any($1)", model.name));
            emit(out, conn, model, sqlx::query_scalar(&sql).bind(&team_ids)).await?;
        }
        let sql = VIEW.select(
            "view t where t.scope = 'team' and t.team_id = any($1) and t.deleted_at is null",
        );
        emit(out, conn, &VIEW, sqlx::query_scalar(&sql).bind(&team_ids)).await?;

        // Projects shared with any visible team, with all their links (a team id the viewer
        // can't see is only an id), milestones, dependencies and updates.
        let sql = PROJECT.select(&format!("project t where t.id in ({VISIBLE_PROJECTS})"));
        emit(
            out,
            conn,
            &PROJECT,
            sqlx::query_scalar(&sql).bind(&team_ids),
        )
        .await?;
        let sql = PROJECT_MILESTONE.select(&format!(
            "project_milestone t where t.project_id in ({VISIBLE_PROJECTS})"
        ));
        emit(
            out,
            conn,
            &PROJECT_MILESTONE,
            sqlx::query_scalar(&sql).bind(&team_ids),
        )
        .await?;
        let sql = PROJECT_DEPENDENCY.select(&format!(
            "project_dependency t where t.project_id in ({VISIBLE_PROJECTS})
                or t.blocked_by_id in ({VISIBLE_PROJECTS})"
        ));
        emit(
            out,
            conn,
            &PROJECT_DEPENDENCY,
            sqlx::query_scalar(&sql).bind(&team_ids),
        )
        .await?;
        for model in [&PROJECT_UPDATE, &PROJECT_UPDATE_REACTION] {
            let sql = model.select(&format!(
                "{} t where t.project_id in ({VISIBLE_PROJECTS})",
                model.name
            ));
            emit(out, conn, model, sqlx::query_scalar(&sql).bind(&team_ids)).await?;
        }

        let sql = ISSUE.select(&format!("issue t where {}", eager_issues("t")));
        emit(
            out,
            conn,
            &ISSUE,
            sqlx::query_scalar(&sql).bind(&team_ids).bind(ws).bind(me),
        )
        .await?;
        let issues = format!("select i.id from issue i where {}", eager_issues("i"));
        for (model, order) in [
            (&ISSUE_LABEL, ""),
            (&ISSUE_REACTION, ""),
            (&COMMENT, " order by t.created_at"),
            (&COMMENT_REACTION, ""),
        ] {
            let sql = model.select(&format!(
                "{} t where t.issue_id in ({issues}){order}",
                model.name
            ));
            emit(
                out,
                conn,
                model,
                sqlx::query_scalar(&sql).bind(&team_ids).bind(ws).bind(me),
            )
            .await?;
        }
        let sql = ISSUE_RELATION.select(&format!(
            "issue_relation t where t.issue_id in ({issues}) or t.related_issue_id in ({issues})"
        ));
        emit(
            out,
            conn,
            &ISSUE_RELATION,
            sqlx::query_scalar(&sql).bind(&team_ids).bind(ws).bind(me),
        )
        .await?;
    }

    // Documents resolve access through their root (D24), so they're sent in both modes: a partial
    // bootstrap upserts, and gaining a team may open its documents.
    let roots = visible_root_ids(conn, actor).await?;
    if !roots.is_empty() {
        let pages =
            "select d.id from document d where d.root_id = any($1) and d.deleted_at is null";
        let sql = DOCUMENT.select("document t where t.root_id = any($1) and t.deleted_at is null");
        emit(out, conn, &DOCUMENT, sqlx::query_scalar(&sql).bind(&roots)).await?;
        let sql = DOCUMENT_MEMBER.select("document_member t where t.document_id = any($1)");
        emit(
            out,
            conn,
            &DOCUMENT_MEMBER,
            sqlx::query_scalar(&sql).bind(&roots),
        )
        .await?;
        // Their comment threads (DOC17).
        let sql = COMMENT.select(&format!(
            "comment t where t.document_id in ({pages}) order by t.created_at"
        ));
        emit(out, conn, &COMMENT, sqlx::query_scalar(&sql).bind(&roots)).await?;
        let sql = COMMENT_REACTION.select(&format!(
            "comment_reaction t where t.document_id in ({pages})"
        ));
        emit(
            out,
            conn,
            &COMMENT_REACTION,
            sqlx::query_scalar(&sql).bind(&roots),
        )
        .await?;
    }

    if !partial {
        for model in [&DOCUMENT_VIEW, &DOCUMENT_PIN, &REMINDER] {
            let sql = model.select(&mine(model.name));
            emit(out, conn, model, sqlx::query_scalar(&sql).bind(ws).bind(me)).await?;
        }
        // Saved views: my personal ones, and the workspace's unless I'm a guest. Team views came
        // with their team above.
        let sql = VIEW.select(
            "view t where t.workspace_id = $1 and t.deleted_at is null
               and ((t.scope = 'personal' and t.owner_id = $2) or ($3 and t.scope = 'workspace'))",
        );
        let members = actor.role != Role::Guest;
        emit(
            out,
            conn,
            &VIEW,
            sqlx::query_scalar(&sql).bind(ws).bind(me).bind(members),
        )
        .await?;
        let sql = VIEW_SUBSCRIPTION.select(&mine("view_subscription"));
        emit(
            out,
            conn,
            &VIEW_SUBSCRIPTION,
            sqlx::query_scalar(&sql).bind(ws).bind(me),
        )
        .await?;
    }

    let mut meta = serde_json::json!({
        "lastSyncId": last_sync_id,
        "groups": sync_groups_for(actor),
        "schemaVersion": SYNC_SCHEMA_VERSION,
        "principalId": me,
    });
    if partial {
        meta["teams"] = serde_json::json!(team_ids);
    }
    out.buf
        .push_str(&serde_json::json!({ "meta": meta }).to_string());
    out.buf.push('\n');
    out.flush().await
}
