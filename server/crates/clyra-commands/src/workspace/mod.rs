//! Workspaces (`workspace.ts` in `packages/commands`): checking a URL and creating a workspace.

use clyra_domain::{js_len, too_big, url_key, workspace_name};
use serde::{Deserialize, Serialize};
use serde_json::{Value, json};
use sqlx::{PgConnection, PgPool};
use uuid::Uuid;

use crate::models::USER;
use crate::{
    ActionKind, CommandContext, CommandError, PendingAction, append_sync_actions, groups,
    is_unique_violation_of,
};

/// Whether a workspace URL is free, and one that is when it isn't.
#[derive(Debug, Clone, PartialEq, Eq, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct UrlKeyCheck {
    pub available: bool,
    /// The URL as it will be stored, when it is free.
    #[serde(skip_serializing_if = "Option::is_none")]
    pub key: Option<String>,
    /// Why it can't be used, when it can't.
    #[serde(skip_serializing_if = "Option::is_none")]
    pub reason: Option<String>,
    /// A free URL close to it, when it is taken.
    #[serde(skip_serializing_if = "Option::is_none")]
    pub suggestion: Option<String>,
}

/// Is a workspace URL free? Suggests `acme-2`, `acme-3`… when it is taken.
pub async fn check_url_key(
    conn: &mut PgConnection,
    raw: &str,
) -> Result<UrlKeyCheck, CommandError> {
    let refused = |reason: &str, suggestion: Option<String>| UrlKeyCheck {
        available: false,
        key: None,
        reason: Some(reason.to_owned()),
        suggestion,
    };
    let key = match url_key(raw) {
        Ok(key) => key,
        Err(reason) => return Ok(refused(reason, None)),
    };
    // The key itself, then the numbered ones; cut to the longest URL allowed (ASCII, so bytes).
    let candidates: Vec<String> = std::iter::once(key.clone())
        .chain((2..50).map(|i| {
            let mut c = format!("{key}-{i}");
            c.truncate(32);
            c
        }))
        .collect();
    let taken: Vec<String> =
        sqlx::query_scalar("select url_key from workspace where url_key = any($1)")
            .bind(&candidates)
            .fetch_all(&mut *conn)
            .await?;
    if !taken.contains(&key) {
        return Ok(UrlKeyCheck {
            available: true,
            key: Some(key),
            reason: None,
            suggestion: None,
        });
    }
    let suggestion = candidates[1..].iter().find(|c| !taken.contains(c)).cloned();
    Ok(refused("Already taken", suggestion))
}

/// A new workspace as the person fills it in.
#[derive(Debug, Clone, PartialEq, Eq, Default, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct WorkspaceInput {
    pub name: String,
    pub url_key: String,
    pub logo_url: Option<String>,
}

/// A workspace just created.
#[derive(Debug, Clone, PartialEq, Eq, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct CreatedWorkspace {
    pub id: Uuid,
    pub name: String,
    pub url_key: String,
    pub logo_url: Option<String>,
}

/// Creates a workspace owned by whoever asks, who becomes its first member.
pub async fn create_workspace(
    pool: &PgPool,
    ctx: &CommandContext,
    input: &WorkspaceInput,
) -> Result<CreatedWorkspace, CommandError> {
    let name = workspace_name(&input.name).map_err(|m| CommandError::validation("name", m))?;
    let url_key = url_key(&input.url_key).map_err(|m| CommandError::validation("urlKey", m))?;
    if input.logo_url.as_deref().is_some_and(|l| js_len(l) > 500) {
        return Err(CommandError::validation("logoUrl", too_big(500)));
    }
    let workspace = CreatedWorkspace {
        id: Uuid::now_v7(),
        name,
        url_key,
        logo_url: input.logo_url.clone(),
    };
    let mut tx = pool.begin().await?;
    match insert_workspace(&mut tx, ctx, &workspace).await {
        Ok(()) => {}
        Err(e) if is_unique_violation_of(&e, None) => {
            return Err(CommandError::conflict("That URL is already taken").on("urlKey"));
        }
        Err(e) => return Err(e),
    }
    tx.commit().await?;
    Ok(workspace)
}

async fn insert_workspace(
    conn: &mut PgConnection,
    ctx: &CommandContext,
    ws: &CreatedWorkspace,
) -> Result<(), CommandError> {
    let me = ctx.who.principal_id;
    sqlx::query(
        "insert into workspace (id, name, url_key, logo_url, created_by) values ($1, $2, $3, $4, $5)",
    )
    .bind(ws.id)
    .bind(&ws.name)
    .bind(&ws.url_key)
    .bind(ws.logo_url.as_deref())
    .bind(me)
    .execute(&mut *conn)
    .await?;
    sqlx::query(
        "insert into member (id, workspace_id, principal_id, role) values ($1, $2, $3, 'owner')",
    )
    .bind(Uuid::now_v7())
    .bind(ws.id)
    .bind(me)
    .execute(&mut *conn)
    .await?;
    let user: Value = sqlx::query_scalar(&format!(
        r#"select {} from member t left join "user" u on u.id = t.principal_id
            where t.workspace_id = $1 and t.principal_id = $2"#,
        USER.value()
    ))
    .bind(ws.id)
    .bind(me)
    .fetch_one(&mut *conn)
    .await?;
    let everyone = vec![groups::workspace(ws.id)];
    let actions = [
        PendingAction {
            model: "workspace",
            model_id: ws.id,
            action: ActionKind::Insert,
            groups: everyone.clone(),
            data: Some(json!({
                "id": ws.id,
                "name": ws.name,
                "urlKey": ws.url_key,
                "logoUrl": ws.logo_url,
            })),
        },
        PendingAction {
            model: USER.name,
            model_id: me,
            action: ActionKind::Insert,
            groups: everyone,
            data: Some(user),
        },
    ];
    append_sync_actions(conn, ws.id, Some(me), &actions, None).await?;
    Ok(())
}
