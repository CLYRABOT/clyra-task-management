//! Moving all of a team's issues to another team (T12, `team-issue-move.ts` in
//! `packages/commands`). The command records the run and hands it to a job through the outbox;
//! the job moves the issues one by one through the issue update command, as the person who
//! asked, so each gets a new identifier plus an alias, statuses mapped by kind and labels by
//! name, exactly like moving a single issue. That job stays on the Node worker until the issue
//! commands come to Rust (R3.3).

use clyra_domain::{AuditEventType, is_uuid};
use serde::{Deserialize, Serialize};
use serde_json::json;
use sqlx::PgPool;
use uuid::Uuid;

use crate::{
    Action, CheckOptions, CommandContext, CommandError, DomainEvent, ErrorCode, Resource, audit,
    authorize, emit, load_actor,
};

/// Where the issues go.
#[derive(Debug, Clone, Default, PartialEq, Eq, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct IssueMoveInput {
    pub to_team_id: String,
}

/// A move's progress (`TeamIssueMove`): `status` is `running`, `done` or `failed`.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, sqlx::FromRow)]
#[serde(rename_all = "camelCase")]
pub struct TeamIssueMove {
    pub id: Uuid,
    pub from_team_id: Uuid,
    pub to_team_id: Uuid,
    pub status: String,
    pub total: i32,
    pub moved: i32,
    pub failed: i32,
    pub error: Option<String>,
}

const COLUMNS: &str = "id, from_team_id, to_team_id, status, total, moved, failed, error";

/// Starts moving every live issue of `from_team_id` to another team. Whoever manages the team and
/// may write issues in the other one. One move per team runs at a time, and a team without
/// issues has nothing to move.
pub async fn start_team_issue_move(
    pool: &PgPool,
    ctx: &CommandContext,
    workspace_id: Uuid,
    from_team_id: Uuid,
    input: &IssueMoveInput,
) -> Result<TeamIssueMove, CommandError> {
    let to_team_id = Some(input.to_team_id.as_str())
        .filter(|s| is_uuid(s))
        .and_then(|s| Uuid::parse_str(s).ok())
        .ok_or_else(|| CommandError::validation("toTeamId", "Invalid UUID"))?;
    if to_team_id == from_team_id {
        return Err(CommandError::validation("toTeamId", "Pick another team"));
    }
    let mut tx = pool.begin().await?;
    let conn = &mut *tx;
    let actor = load_actor(conn, workspace_id, &ctx.who).await?;
    let on = CheckOptions::default();
    authorize(&actor, Action::TeamManage, Resource::team(from_team_id), on)?;
    authorize(&actor, Action::IssueWrite, Resource::team(to_team_id), on)?;
    // One run per team at a time, so two jobs never fight over the same issues.
    sqlx::query("select 1 from team where id = $1 for update")
        .bind(from_team_id)
        .execute(&mut *conn)
        .await?;
    let running: bool = sqlx::query_scalar(
        "select exists (select 1 from team_issue_move where from_team_id = $1 and status = 'running')",
    )
    .bind(from_team_id)
    .fetch_one(&mut *conn)
    .await?;
    if running {
        return Err(CommandError::conflict(
            "This team's issues are already moving",
        ));
    }
    let total: i32 = sqlx::query_scalar(
        "select count(*)::int from issue where team_id = $1 and deleted_at is null",
    )
    .bind(from_team_id)
    .fetch_one(&mut *conn)
    .await?;
    if total == 0 {
        return Err(CommandError::refused(
            ErrorCode::Validation,
            "This team has no issues to move",
        ));
    }
    let run: TeamIssueMove = sqlx::query_as(&format!(
        "insert into team_issue_move
           (id, workspace_id, from_team_id, to_team_id, requested_by, total)
         values ($1, $2, $3, $4, $5, $6) returning {COLUMNS}"
    ))
    .bind(Uuid::now_v7())
    .bind(workspace_id)
    .bind(from_team_id)
    .bind(to_team_id)
    .bind(ctx.who.principal_id)
    .bind(total)
    .fetch_one(&mut *conn)
    .await?;
    let metadata = json!({ "teamId": from_team_id, "movedIssuesTo": to_team_id, "total": total });
    audit(
        conn,
        ctx,
        workspace_id,
        AuditEventType::TeamUpdated,
        metadata,
    )
    .await?;
    let me = Some(ctx.who.principal_id);
    let events = [DomainEvent::TeamIssuesMoveRequested { move_id: run.id }];
    emit(conn, workspace_id, me, &events).await?;
    tx.commit().await?;
    Ok(run)
}

/// A move's progress, for whoever may see the team the issues come from; anyone else is told
/// it doesn't exist.
pub async fn team_issue_move(
    pool: &PgPool,
    ctx: &CommandContext,
    workspace_id: Uuid,
    move_id: Uuid,
) -> Result<TeamIssueMove, CommandError> {
    let mut conn = pool.acquire().await?;
    let actor = load_actor(&mut conn, workspace_id, &ctx.who).await?;
    let run: Option<TeamIssueMove> = sqlx::query_as(&format!(
        "select {COLUMNS} from team_issue_move where id = $1 and workspace_id = $2"
    ))
    .bind(move_id)
    .bind(workspace_id)
    .fetch_optional(&mut *conn)
    .await?;
    run.filter(|r| actor.team_ids.contains(&r.from_team_id))
        .ok_or_else(|| CommandError::not_found("Not found"))
}
