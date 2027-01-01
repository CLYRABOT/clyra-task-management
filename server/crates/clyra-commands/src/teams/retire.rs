//! Retiring a team (T11; `team-retire.ts` in `packages/commands`): the team stays readable by
//! link and search, but nothing in it changes until it is brought back. Open issues are canceled
//! first, or moved away beforehand with the team issue move (T12).

use clyra_domain::AuditEventType;
use serde::Deserialize;
use serde_json::{Value, json};
use sqlx::PgPool;
use uuid::Uuid;

use super::delete::refuse_with_sub_teams;
use crate::models::{TEAM, iso};
use crate::{
    Action, ActionKind, CheckOptions, CommandContext, CommandError, ErrorCode, PendingAction,
    Resource, append_sync_actions, audit, authorize, load_actor, team_row_groups,
};

/// What happens to the team's open issues: canceled, or kept as they are.
#[derive(Debug, Clone, Default, PartialEq, Eq, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct RetireInput {
    /// `cancel` or `keep`.
    pub open_issues: String,
}

fn parse_open_issues(raw: &str) -> Result<bool, CommandError> {
    match raw {
        "cancel" => Ok(true),
        "keep" => Ok(false),
        _ => Err(CommandError::validation(
            "openIssues",
            "Invalid option: expected one of \"cancel\"|\"keep\"",
        )),
    }
}

/// Retires a team. Whoever manages the team; a team with live sub-teams can't be retired, and a
/// retired one can't be retired again.
///
/// Canceling open issues runs each through the issue update command (history, sync and the close
/// rules, as a manual cancel), which comes to Rust with R3.3. Until then a team whose open issues
/// would be canceled is refused here, and the Node server does it.
pub async fn retire_team(
    pool: &PgPool,
    ctx: &CommandContext,
    workspace_id: Uuid,
    team_id: Uuid,
    input: &RetireInput,
) -> Result<Value, CommandError> {
    let cancel = parse_open_issues(&input.open_issues)?;
    let mut tx = pool.begin().await?;
    let conn = &mut *tx;
    let actor = load_actor(conn, workspace_id, &ctx.who).await?;
    authorize(
        &actor,
        Action::TeamManage,
        Resource::team(team_id),
        CheckOptions::default(),
    )?;
    refuse_with_sub_teams(conn, team_id, "retire").await?;
    if cancel {
        let canceled: Option<Uuid> = sqlx::query_scalar(
            "select id from workflow_state where team_id = $1 and type = 'canceled'
              order by position limit 1",
        )
        .bind(team_id)
        .fetch_optional(&mut *conn)
        .await?;
        if canceled.is_none() {
            return Err(CommandError::validation(
                "openIssues",
                "The team has no canceled status",
            ));
        }
        let open: i64 = sqlx::query_scalar(
            "select count(*) from issue i join workflow_state w on w.id = i.state_id
              where i.team_id = $1 and i.deleted_at is null
                and w.type in ('triage', 'backlog', 'unstarted', 'started')",
        )
        .bind(team_id)
        .fetch_one(&mut *conn)
        .await?;
        if open > 0 {
            return Err(CommandError::refused(
                ErrorCode::Conflict,
                "Canceling open issues isn't available on this server yet",
            ));
        }
    }
    let team: Option<(Value, String)> = sqlx::query_as(&format!(
        "update team t set retired_at = now(), updated_at = now()
          where t.id = $1 and t.retired_at is null
        returning {}, {}",
        TEAM.value(),
        iso("t.retired_at"),
    ))
    .bind(team_id)
    .fetch_optional(&mut *conn)
    .await?;
    let (team, retired_at) = team.ok_or_else(|| CommandError::conflict("Team is retired"))?;
    let metadata = json!({ "teamId": team_id, "openIssues": input.open_issues });
    audit(
        conn,
        ctx,
        workspace_id,
        AuditEventType::TeamRetired,
        metadata,
    )
    .await?;
    let retired = PendingAction {
        model: TEAM.name,
        model_id: team_id,
        action: ActionKind::Update,
        groups: team_row_groups(team_id),
        data: Some(json!({ "retiredAt": retired_at })),
    };
    let me = Some(ctx.who.principal_id);
    append_sync_actions(conn, workspace_id, me, &[retired], ctx.client_tx_id).await?;
    tx.commit().await?;
    Ok(team)
}

/// Brings a retired team back to normal. Team owners and admins.
pub async fn unretire_team(
    pool: &PgPool,
    ctx: &CommandContext,
    workspace_id: Uuid,
    team_id: Uuid,
) -> Result<Value, CommandError> {
    let mut tx = pool.begin().await?;
    let conn = &mut *tx;
    let actor = load_actor(conn, workspace_id, &ctx.who).await?;
    let retired_too = CheckOptions {
        allow_retired: true,
    };
    authorize(
        &actor,
        Action::TeamManage,
        Resource::team(team_id),
        retired_too,
    )?;
    let team: Option<Value> = sqlx::query_scalar(&format!(
        "update team t set retired_at = null, updated_at = now() where t.id = $1 returning {}",
        TEAM.value()
    ))
    .bind(team_id)
    .fetch_optional(&mut *conn)
    .await?;
    let team = team.ok_or_else(|| CommandError::not_found("Team not found"))?;
    let metadata = json!({
        "teamId": team_id,
        "from": { "retired": true },
        "to": { "retired": false },
    });
    audit(
        conn,
        ctx,
        workspace_id,
        AuditEventType::TeamUpdated,
        metadata,
    )
    .await?;
    let back = PendingAction {
        model: TEAM.name,
        model_id: team_id,
        action: ActionKind::Update,
        groups: team_row_groups(team_id),
        data: Some(json!({ "retiredAt": null })),
    };
    let me = Some(ctx.who.principal_id);
    append_sync_actions(conn, workspace_id, me, &[back], ctx.client_tx_id).await?;
    tx.commit().await?;
    Ok(team)
}
