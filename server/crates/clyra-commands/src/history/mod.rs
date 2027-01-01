//! Issue history (`historyAction` in `packages/commands`): an entry for each change to an issue,
//! synced to the issue's team.

use serde_json::Value;
use sqlx::PgConnection;
use uuid::Uuid;

use crate::models::ISSUE_HISTORY;
use crate::{ActionKind, CommandError, PendingAction, groups};

/// One change to record.
#[derive(Debug, Clone, PartialEq)]
pub struct HistoryEntry<'a> {
    pub issue_id: Uuid,
    pub actor_id: Option<Uuid>,
    /// What kind of change (`created`, `updated`, `moved`…).
    pub kind: &'a str,
    /// Fields that changed, `{field: {from, to}}`.
    pub changes: Value,
}

/// Inserts the entry and returns its sync action for the caller to append.
pub async fn record_issue_history(
    conn: &mut PgConnection,
    workspace_id: Uuid,
    team_id: Uuid,
    entry: &HistoryEntry<'_>,
) -> Result<PendingAction, CommandError> {
    let sql = format!(
        "with t as (
           insert into issue_history (id, workspace_id, issue_id, actor_id, kind, changes)
           values ($1, $2, $3, $4, $5, $6) returning *
         )
         select ({})::jsonb from t",
        ISSUE_HISTORY.json()
    );
    let id = Uuid::now_v7();
    let data: Value = sqlx::query_scalar(&sql)
        .bind(id)
        .bind(workspace_id)
        .bind(entry.issue_id)
        .bind(entry.actor_id)
        .bind(entry.kind)
        .bind(&entry.changes)
        .fetch_one(&mut *conn)
        .await?;
    Ok(PendingAction {
        model: ISSUE_HISTORY.name,
        model_id: id,
        action: ActionKind::Insert,
        groups: vec![groups::team(team_id)],
        data: Some(data),
    })
}
