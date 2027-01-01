//! The audit log (`audit` in `packages/commands`): who did what, from where. Entries are written
//! in the command's transaction, so one exists exactly when the change does, and they never go
//! on the sync stream.

use clyra_domain::AuditEventType;
use serde_json::{Value, json};
use sqlx::PgConnection;
use uuid::Uuid;

use crate::{CommandContext, CommandError};

/// Records `event` in the workspace's audit log, with `metadata` about it (an object).
pub async fn audit(
    conn: &mut PgConnection,
    ctx: &CommandContext,
    workspace_id: Uuid,
    event: AuditEventType,
    metadata: Value,
) -> Result<(), CommandError> {
    let key = ctx.who.api_key.as_ref();
    let mut metadata = if metadata.is_object() {
        metadata
    } else {
        json!({})
    };
    if let Some(key) = key {
        metadata["apiKeyId"] = json!(key.id);
    }
    let auth_method = match key {
        Some(_) => Some("api_key"),
        None => ctx.request.auth_method.as_deref(),
    };
    sqlx::query(
        "insert into audit_entry
           (id, workspace_id, type, actor_id, actor_kind, ip, user_agent, auth_method, metadata)
         values ($1, $2, $3, $4, $5, $6, $7, $8, $9)",
    )
    .bind(Uuid::now_v7())
    .bind(workspace_id)
    .bind(event.as_str())
    .bind(ctx.who.principal_id)
    .bind(if key.is_some() { "api_key" } else { "user" })
    .bind(ctx.request.ip.as_deref())
    .bind(ctx.request.user_agent.as_deref())
    .bind(auth_method)
    .bind(metadata)
    .execute(&mut *conn)
    .await?;
    Ok(())
}
