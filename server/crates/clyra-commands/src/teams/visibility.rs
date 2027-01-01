//! Making a team private or public (T7; `team-visibility.ts` in `packages/commands`): access,
//! cleanup and sync in one transaction.

use clyra_domain::AuditEventType;
use serde::Deserialize;
use serde_json::{Value, json};
use sqlx::PgPool;
use uuid::Uuid;

use super::delete::everyone_regroups;
use crate::models::{ISSUE, SUBSCRIPTION, TEAM, TEAM_MEMBER};
use crate::{
    Action, ActionKind, CheckOptions, CommandContext, CommandError, DomainEvent, HistoryEntry,
    PendingAction, Resource, append_sync_actions, audit, authorize, emit, groups, load_actor,
    record_issue_history,
};

/// What the visibility switch sends.
#[derive(Debug, Clone, Copy, Default, PartialEq, Eq, Deserialize)]
pub struct VisibilityInput {
    pub private: bool,
}

/// Makes a team private or public. Workspace admins and team owners.
///
/// Going private: only team members keep access, and everyone else's open apps drop the team;
/// people who aren't on it are unassigned from its issues (recorded in their history) and lose
/// their subscriptions to them; whoever makes it private becomes a team owner, so it is never
/// closed to the one person who can undo it; self-joining closes. Going public gives every member
/// but guests access again. A sub-team of a private parent stays private (T21), and a team with
/// public sub-teams can't be made private until they are.
pub async fn set_team_visibility(
    pool: &PgPool,
    ctx: &CommandContext,
    workspace_id: Uuid,
    team_id: Uuid,
    input: VisibilityInput,
) -> Result<Value, CommandError> {
    let make_private = input.private;
    let mut tx = pool.begin().await?;
    let conn = &mut *tx;
    let actor = load_actor(conn, workspace_id, &ctx.who).await?;
    authorize(
        &actor,
        Action::TeamManage,
        Resource::team(team_id),
        CheckOptions::default(),
    )?;
    let prev: Option<(Value, bool, bool, bool)> = sqlx::query_as(&format!(
        "select {}, t.private,
                coalesce((select p.private from team p where p.id = t.parent_id), false),
                exists (select 1 from team s
                         where s.parent_id = t.id and not s.private and s.deleted_at is null)
           from team t where t.id = $1 and t.workspace_id = $2 for update",
        TEAM.value()
    ))
    .bind(team_id)
    .bind(workspace_id)
    .fetch_optional(&mut *conn)
    .await?;
    let (prev, private, parent_private, public_sub_team) =
        prev.ok_or_else(|| CommandError::not_found("Team not found"))?;
    if private == make_private {
        return Ok(prev);
    }
    if !make_private && parent_private {
        return Err(CommandError::refused(
            crate::ErrorCode::Validation,
            "Its parent team is private, so this team stays private",
        ));
    }
    if make_private && public_sub_team {
        return Err(CommandError::refused(
            crate::ErrorCode::Validation,
            "Make its sub-teams private first",
        ));
    }
    let (team, join_policy): (Value, String) = sqlx::query_as(&format!(
        "update team t set private = $2,
                join_policy = case when $2 then 'invite'::team_join_policy else t.join_policy end,
                updated_at = now()
          where t.id = $1 returning {}, t.join_policy::text",
        TEAM.value()
    ))
    .bind(team_id)
    .bind(make_private)
    .fetch_one(&mut *conn)
    .await?;
    let mut actions = Vec::new();
    if make_private {
        actions.extend(become_owner(conn, ctx, workspace_id, team_id).await?);
        actions.extend(unassign_outsiders(conn, ctx, workspace_id, team_id).await?);
        actions.extend(unsubscribe_outsiders(conn, team_id).await?);
    }
    // Members already hold the team; everyone else gains or loses it through a group change,
    // after which the sync server works out access from the database.
    actions.push(PendingAction {
        model: TEAM.name,
        model_id: team_id,
        action: ActionKind::Update,
        groups: vec![groups::team(team_id)],
        data: Some(json!({ "private": make_private, "joinPolicy": join_policy })),
    });
    actions.extend(everyone_regroups(conn, workspace_id, team_id).await?);
    let metadata = json!({ "teamId": team_id, "private": make_private });
    audit(
        conn,
        ctx,
        workspace_id,
        AuditEventType::TeamVisibilityChanged,
        metadata,
    )
    .await?;
    let me = Some(ctx.who.principal_id);
    let changed = DomainEvent::TeamVisibilityChanged {
        team_id,
        private: make_private,
    };
    emit(conn, workspace_id, me, &[changed]).await?;
    append_sync_actions(conn, workspace_id, me, &actions, ctx.client_tx_id).await?;
    tx.commit().await?;
    Ok(team)
}

/// Whoever closes the team owns it: added as an owner, or promoted.
async fn become_owner(
    conn: &mut sqlx::PgConnection,
    ctx: &CommandContext,
    workspace_id: Uuid,
    team_id: Uuid,
) -> Result<Option<PendingAction>, CommandError> {
    let me = ctx.who.principal_id;
    let mine: Option<(Uuid, String)> = sqlx::query_as(
        "select id, role::text from team_member where team_id = $1 and principal_id = $2",
    )
    .bind(team_id)
    .bind(me)
    .fetch_optional(&mut *conn)
    .await?;
    let team_group = vec![groups::team(team_id)];
    match mine {
        None => {
            let id = Uuid::now_v7();
            sqlx::query(
                "insert into team_member (id, team_id, principal_id, workspace_id, role)
                 values ($1, $2, $3, $4, 'owner')",
            )
            .bind(id)
            .bind(team_id)
            .bind(me)
            .bind(workspace_id)
            .execute(&mut *conn)
            .await?;
            Ok(Some(PendingAction {
                model: TEAM_MEMBER.name,
                model_id: id,
                action: ActionKind::Insert,
                groups: team_group,
                data: Some(json!({
                    "id": id,
                    "workspaceId": workspace_id,
                    "teamId": team_id,
                    "principalId": me,
                    "role": "owner",
                })),
            }))
        }
        Some((id, role)) if role != "owner" => {
            sqlx::query("update team_member set role = 'owner' where id = $1")
                .bind(id)
                .execute(&mut *conn)
                .await?;
            Ok(Some(PendingAction {
                model: TEAM_MEMBER.name,
                model_id: id,
                action: ActionKind::Update,
                groups: team_group,
                data: Some(json!({ "role": "owner" })),
            }))
        }
        Some(_) => Ok(None),
    }
}

/// Unassigns people who aren't on the team from its live issues, recording each in the issue's
/// history with who was assigned before.
async fn unassign_outsiders(
    conn: &mut sqlx::PgConnection,
    ctx: &CommandContext,
    workspace_id: Uuid,
    team_id: Uuid,
) -> Result<Vec<PendingAction>, CommandError> {
    let unassigned: Vec<(Uuid, Uuid)> = sqlx::query_as(
        "with out as (
           select id, assignee_id from issue
            where team_id = $1 and deleted_at is null and assignee_id is not null
              and assignee_id not in (select principal_id from team_member where team_id = $1)
            order by id for update
         )
         update issue i set assignee_id = null, updated_at = now()
           from out where i.id = out.id
         returning i.id, out.assignee_id",
    )
    .bind(team_id)
    .fetch_all(&mut *conn)
    .await?;
    let mut actions = Vec::with_capacity(unassigned.len() * 2);
    for (issue_id, was) in unassigned {
        actions.push(PendingAction {
            model: ISSUE.name,
            model_id: issue_id,
            action: ActionKind::Update,
            groups: vec![groups::team(team_id)],
            data: Some(json!({ "assigneeId": null })),
        });
        let entry = HistoryEntry {
            issue_id,
            actor_id: Some(ctx.who.principal_id),
            kind: "updated",
            changes: json!({ "assigneeId": { "from": was, "to": null } }),
        };
        actions.push(record_issue_history(conn, workspace_id, team_id, &entry).await?);
    }
    Ok(actions)
}

/// Drops the subscriptions people who aren't on the team have to its issues.
async fn unsubscribe_outsiders(
    conn: &mut sqlx::PgConnection,
    team_id: Uuid,
) -> Result<Vec<PendingAction>, CommandError> {
    let dropped: Vec<Uuid> = sqlx::query_scalar(
        "delete from subscription
          where issue_id in (select id from issue where team_id = $1)
            and user_id not in (select principal_id from team_member where team_id = $1)
         returning id",
    )
    .bind(team_id)
    .fetch_all(&mut *conn)
    .await?;
    Ok(dropped
        .into_iter()
        .map(|id| PendingAction {
            model: SUBSCRIPTION.name,
            model_id: id,
            action: ActionKind::Delete,
            groups: vec![groups::team(team_id)],
            data: None,
        })
        .collect())
}
