//! The sync log (design §5.3, `appendSyncActions` in `packages/commands`): every write appends
//! what changed, numbered per workspace with no gaps, for bootstrap cursors and live deltas.

use serde_json::{Value, json};
use sqlx::PgConnection;
use uuid::Uuid;

use crate::CommandError;

/// What happened to a row.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum ActionKind {
    Insert,
    Update,
    Delete,
    Archive,
    /// Restored from the archive.
    Unarchive,
    /// The groups someone belongs to changed: clients reload theirs.
    Groups,
}

impl ActionKind {
    pub fn as_str(self) -> &'static str {
        match self {
            Self::Insert => "I",
            Self::Update => "U",
            Self::Delete => "D",
            Self::Archive => "A",
            Self::Unarchive => "V",
            Self::Groups => "G",
        }
    }
}

/// One change for the log, before it has a sync id.
#[derive(Debug, Clone, PartialEq)]
pub struct PendingAction {
    pub model: &'static str,
    pub model_id: Uuid,
    pub action: ActionKind,
    /// Who receives it: the connections holding any of these groups.
    pub groups: Vec<String>,
    /// The row as clients store it (inserts and updates), or None.
    pub data: Option<Value>,
}

/// Appends the actions of one write transaction and returns the last sync id (0 when there was
/// nothing to append). Raising `workspace.last_sync_id` takes the workspace row lock, which
/// serializes commits per workspace, so sync ids become visible in order. The `sync` NOTIFY is
/// delivered at commit, and never for a transaction that rolls back.
pub async fn append_sync_actions(
    conn: &mut PgConnection,
    workspace_id: Uuid,
    actor_id: Option<Uuid>,
    actions: &[PendingAction],
    client_tx_id: Option<Uuid>,
) -> Result<i64, CommandError> {
    if actions.is_empty() {
        return Ok(0);
    }
    // A transaction can't hold anywhere near i64::MAX actions.
    let count = i64::try_from(actions.len()).unwrap_or(i64::MAX);
    let last: Option<i64> = sqlx::query_scalar(
        "update workspace set last_sync_id = last_sync_id + $2 where id = $1 returning last_sync_id",
    )
    .bind(workspace_id)
    .bind(count)
    .fetch_optional(&mut *conn)
    .await?;
    let last = last.ok_or_else(|| CommandError::not_found("Workspace not found"))?;
    let rows: Vec<Value> = actions
        .iter()
        .map(|a| {
            json!({
                "model": a.model,
                "model_id": a.model_id,
                "action": a.action.as_str(),
                "groups": a.groups,
                "data": a.data,
            })
        })
        .collect();
    sqlx::query(
        "insert into sync_action
           (workspace_id, sync_id, model, model_id, action, sync_groups, data, actor_id, client_tx_id)
         select $1, $2 + x.n - 1, x.a ->> 'model', (x.a ->> 'model_id')::uuid, x.a ->> 'action',
                array(select jsonb_array_elements_text(x.a -> 'groups')),
                nullif(x.a -> 'data', 'null'::jsonb), $3, $4
           from jsonb_array_elements($5) with ordinality as x(a, n)",
    )
    .bind(workspace_id)
    .bind(last - count + 1)
    .bind(actor_id)
    .bind(client_tx_id)
    .bind(Value::Array(rows))
    .execute(&mut *conn)
    .await?;
    sqlx::query("select pg_notify('sync', $1)")
        .bind(format!("{workspace_id}:{last}"))
        .execute(&mut *conn)
        .await?;
    Ok(last)
}

/// The sync groups a change can go to.
pub mod groups {
    use uuid::Uuid;

    /// Everyone in the workspace, guests included.
    pub fn workspace(id: Uuid) -> String {
        format!("ws:{id}")
    }

    /// Workspace members other than guests (initiatives).
    pub fn members(id: Uuid) -> String {
        format!("wsm:{id}")
    }

    /// Everyone who can see the team.
    pub fn team(id: Uuid) -> String {
        format!("team:{id}")
    }

    /// One person only (their favorites, notifications, subscriptions).
    pub fn user(id: Uuid) -> String {
        format!("user:{id}")
    }
}
