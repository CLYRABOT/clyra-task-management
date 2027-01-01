//! Pinned team resources (T14; `team-resources.ts` in `packages/commands`): links, issues and
//! projects on a team's home page. Pinning follows the team's settings permission, like labels
//! and workflow.

use clyra_domain::{
    MAX_TEAM_RESOURCES, TeamResourceKind, UNKNOWN_RESOURCE_KIND, is_uuid, link_title, web_link,
};
use serde::Deserialize;
use serde_json::Value;
use sqlx::{PgConnection, PgPool};
use uuid::Uuid;

use crate::models::TEAM_RESOURCE;
use crate::{
    Action, ActionKind, CheckOptions, CommandContext, CommandError, ErrorCode, PendingAction,
    Resource, append_sync_actions, authorize, groups, is_unique_violation_of, load_actor,
};

/// What to pin: a web link with an optional label (`kind: link`), or an issue or project by id.
#[derive(Debug, Clone, Default, PartialEq, Eq, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct PinInput {
    #[serde(default)]
    pub kind: Option<String>,
    pub url: Option<String>,
    pub title: Option<String>,
    pub target_id: Option<String>,
}

/// A checked pin: what it is, and the columns it fills.
struct Pin {
    kind: TeamResourceKind,
    url: Option<String>,
    title: Option<String>,
    target_id: Option<Uuid>,
}

fn validate(input: &PinInput) -> Result<Pin, CommandError> {
    let kind = input
        .kind
        .as_deref()
        .and_then(TeamResourceKind::parse)
        .ok_or_else(|| CommandError::validation("kind", UNKNOWN_RESOURCE_KIND))?;
    if kind == TeamResourceKind::Link {
        let url = input.url.as_deref().ok_or_else(|| {
            CommandError::validation("url", "Invalid input: expected string, received undefined")
        })?;
        let url = web_link(url).map_err(|m| CommandError::validation("url", m))?;
        let title =
            link_title(input.title.as_deref()).map_err(|m| CommandError::validation("title", m))?;
        return Ok(Pin {
            kind,
            url: Some(url),
            title,
            target_id: None,
        });
    }
    let target = input.target_id.as_deref().ok_or_else(|| {
        CommandError::validation(
            "targetId",
            "Invalid input: expected string, received undefined",
        )
    })?;
    let target = Some(target)
        .filter(|t| is_uuid(t))
        .and_then(|t| Uuid::parse_str(t).ok())
        .ok_or_else(|| CommandError::validation("targetId", "Invalid UUID"))?;
    Ok(Pin {
        kind,
        url: None,
        title: None,
        target_id: Some(target),
    })
}

/// Only the team's own live issues and the live projects it works on may be pinned, so everyone
/// who sees the pin can see what it points at.
async fn require_target(
    conn: &mut PgConnection,
    team_id: Uuid,
    pin: &Pin,
) -> Result<(), CommandError> {
    let Some(target) = pin.target_id else {
        return Ok(());
    };
    let (sql, refusal) = if pin.kind == TeamResourceKind::Issue {
        (
            "select exists (select 1 from issue
                             where id = $1 and team_id = $2 and deleted_at is null)",
            "Pin an issue of this team",
        )
    } else {
        (
            "select exists (select 1 from project_team l join project p on p.id = l.project_id
                             where l.project_id = $1 and l.team_id = $2 and p.deleted_at is null)",
            "Pin a project this team works on",
        )
    };
    let found: bool = sqlx::query_scalar(sql)
        .bind(target)
        .bind(team_id)
        .fetch_one(&mut *conn)
        .await?;
    if found {
        Ok(())
    } else {
        Err(CommandError::validation("targetId", refusal))
    }
}

/// Pins something to the end of the team's home page list. Returns the pin as it syncs.
pub async fn pin_team_resource(
    pool: &PgPool,
    ctx: &CommandContext,
    workspace_id: Uuid,
    team_id: Uuid,
    input: &PinInput,
) -> Result<Value, CommandError> {
    let pin = validate(input)?;
    let mut tx = pool.begin().await?;
    let conn = &mut *tx;
    let actor = load_actor(conn, workspace_id, &ctx.who).await?;
    authorize(
        &actor,
        Action::WorkflowManage,
        Resource::team(team_id),
        CheckOptions::default(),
    )?;
    require_target(conn, team_id, &pin).await?;
    let (count, last): (i64, Option<i32>) =
        sqlx::query_as("select count(*), max(sort_order) from team_resource where team_id = $1")
            .bind(team_id)
            .fetch_one(&mut *conn)
            .await?;
    if usize::try_from(count).unwrap_or(usize::MAX) >= MAX_TEAM_RESOURCES {
        return Err(CommandError::refused(
            ErrorCode::Validation,
            format!("A team can pin up to {MAX_TEAM_RESOURCES} resources"),
        ));
    }
    let id = Uuid::now_v7();
    let inserted: Result<Value, CommandError> = sqlx::query_scalar(&format!(
        "with t as (
           insert into team_resource
                  (id, workspace_id, team_id, kind, url, title, target_id, sort_order, created_by)
           values ($1, $2, $3, $4::team_resource_kind, $5, $6, $7, $8, $9) returning *
         )
         select ({})::jsonb from t",
        TEAM_RESOURCE.json()
    ))
    .bind(id)
    .bind(workspace_id)
    .bind(team_id)
    .bind(pin.kind.as_str())
    .bind(&pin.url)
    .bind(&pin.title)
    .bind(pin.target_id)
    .bind(last.unwrap_or(-1) + 1)
    .bind(ctx.who.principal_id)
    .fetch_one(&mut *conn)
    .await
    .map_err(CommandError::from);
    let synced = match inserted {
        Err(e) if is_unique_violation_of(&e, None) => {
            return Err(CommandError::conflict("That's already pinned"));
        }
        other => other?,
    };
    let action = PendingAction {
        model: TEAM_RESOURCE.name,
        model_id: id,
        action: ActionKind::Insert,
        groups: vec![groups::team(team_id)],
        data: Some(synced.clone()),
    };
    let me = Some(ctx.who.principal_id);
    append_sync_actions(conn, workspace_id, me, &[action], ctx.client_tx_id).await?;
    tx.commit().await?;
    Ok(synced)
}

/// Removes a pin from the team that holds it.
pub async fn unpin_team_resource(
    pool: &PgPool,
    ctx: &CommandContext,
    workspace_id: Uuid,
    team_id: Uuid,
    resource_id: Uuid,
) -> Result<(), CommandError> {
    let mut tx = pool.begin().await?;
    let conn = &mut *tx;
    let actor = load_actor(conn, workspace_id, &ctx.who).await?;
    authorize(
        &actor,
        Action::WorkflowManage,
        Resource::team(team_id),
        CheckOptions::default(),
    )?;
    let gone = sqlx::query(
        "delete from team_resource where id = $1 and team_id = $2 and workspace_id = $3",
    )
    .bind(resource_id)
    .bind(team_id)
    .bind(workspace_id)
    .execute(&mut *conn)
    .await?;
    if gone.rows_affected() == 0 {
        return Err(CommandError::not_found("Resource not found"));
    }
    let action = PendingAction {
        model: TEAM_RESOURCE.name,
        model_id: resource_id,
        action: ActionKind::Delete,
        groups: vec![groups::team(team_id)],
        data: None,
    };
    let me = Some(ctx.who.principal_id);
    append_sync_actions(conn, workspace_id, me, &[action], ctx.client_tx_id).await?;
    tx.commit().await?;
    Ok(())
}
