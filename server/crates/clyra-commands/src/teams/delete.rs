//! Deleting and restoring a team (T10, D19; `team-delete.ts` and `team-admin.ts` in
//! `packages/commands`). Delete is soft: the team, its issues, cycles and labels drop out of every
//! surface because access ignores deleted teams; a restore within the window brings everything
//! back, and the daily prune purges what is past it.

use clyra_domain::{AuditEventType, Role, js_trim};
use serde::Deserialize;
use serde_json::{Value, json};
use sqlx::{PgConnection, PgPool};
use uuid::Uuid;

use crate::models::{FAVORITE, NOTIFICATION, TEAM, iso};
use crate::{
    Action, ActionKind, CheckOptions, CommandContext, CommandError, ErrorCode, PendingAction,
    Resource, append_sync_actions, audit, authorize, group_change, groups, load_actor,
    require_role,
};

/// How long a deleted team can be restored before the prune removes it for good.
pub const TEAM_RESTORE_DAYS: i32 = 30;

/// What the delete dialog sends: the team's key, typed to confirm.
#[derive(Debug, Clone, Default, PartialEq, Eq, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct DeleteTeamInput {
    pub confirm_key: String,
}

/// Everyone in the workspace works out their access again: the team leaves (or returns to)
/// their replicas.
pub(crate) async fn everyone_regroups(
    conn: &mut PgConnection,
    workspace_id: Uuid,
    team_id: Uuid,
) -> Result<Vec<PendingAction>, CommandError> {
    let people: Vec<Uuid> = sqlx::query_scalar(
        "select principal_id from member where workspace_id = $1 order by principal_id",
    )
    .bind(workspace_id)
    .fetch_all(&mut *conn)
    .await?;
    Ok(people
        .into_iter()
        .map(|p| group_change(p, team_id))
        .collect())
}

/// Deleting or retiring a parent would strand its sub-teams: they are moved or closed first.
pub(crate) async fn refuse_with_sub_teams(
    conn: &mut PgConnection,
    team_id: Uuid,
    what: &str,
) -> Result<(), CommandError> {
    let subs: Vec<String> = sqlx::query_scalar(
        "select name from team where parent_id = $1 and deleted_at is null order by name, id",
    )
    .bind(team_id)
    .fetch_all(&mut *conn)
    .await?;
    if subs.is_empty() {
        return Ok(());
    }
    Err(CommandError::conflict(format!(
        "Move or delete its sub-teams ({}) before you {what} it",
        subs.join(", ")
    )))
}

/// Deletes a team, once its key is typed to confirm. Whoever manages the team; a retired team
/// can still be deleted. A workspace keeps at least one team.
pub async fn delete_team(
    pool: &PgPool,
    ctx: &CommandContext,
    workspace_id: Uuid,
    team_id: Uuid,
    input: &DeleteTeamInput,
) -> Result<(), CommandError> {
    let confirm = js_trim(&input.confirm_key).to_uppercase();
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
    // Serializes deletes in the workspace, so two can't each leave "one other" team.
    sqlx::query("select 1 from workspace where id = $1 for update")
        .bind(workspace_id)
        .execute(&mut *conn)
        .await?;
    let team: Option<(String, String)> = sqlx::query_as(
        "select key, name from team
          where id = $1 and workspace_id = $2 and deleted_at is null for update",
    )
    .bind(team_id)
    .bind(workspace_id)
    .fetch_optional(&mut *conn)
    .await?;
    let (key, name) = team.ok_or_else(|| CommandError::not_found("Team not found"))?;
    if confirm != key {
        return Err(CommandError::validation(
            "confirmKey",
            format!("Type {key} to confirm"),
        ));
    }
    refuse_with_sub_teams(conn, team_id, "delete").await?;
    let others: i64 = sqlx::query_scalar(
        "select count(*) from team where workspace_id = $1 and deleted_at is null and id <> $2",
    )
    .bind(workspace_id)
    .bind(team_id)
    .fetch_one(&mut *conn)
    .await?;
    if others == 0 {
        return Err(CommandError::conflict(
            "A workspace needs at least one team",
        ));
    }
    sqlx::query(
        "update team set deleted_at = now(), deleted_by = $2, updated_at = now() where id = $1",
    )
    .bind(team_id)
    .bind(ctx.who.principal_id)
    .execute(&mut *conn)
    .await?;
    let metadata = json!({ "teamId": team_id, "key": key, "name": name });
    audit(
        conn,
        ctx,
        workspace_id,
        AuditEventType::TeamDeleted,
        metadata,
    )
    .await?;
    let actions = everyone_regroups(conn, workspace_id, team_id).await?;
    let me = Some(ctx.who.principal_id);
    append_sync_actions(conn, workspace_id, me, &actions, ctx.client_tx_id).await?;
    tx.commit().await?;
    Ok(())
}

/// Brings a deleted team back within the restore window, with its key. Admins, or the team's
/// owners. Returns the team as it syncs.
pub async fn restore_team(
    pool: &PgPool,
    ctx: &CommandContext,
    workspace_id: Uuid,
    team_id: Uuid,
) -> Result<Value, CommandError> {
    let mut tx = pool.begin().await?;
    let conn = &mut *tx;
    let actor = load_actor(conn, workspace_id, &ctx.who).await?;
    let team: Option<(String, bool)> = sqlx::query_as(&format!(
        "select key, deleted_at < now() - make_interval(days => {TEAM_RESTORE_DAYS})
           from team where id = $1 and workspace_id = $2 and deleted_at is not null for update"
    ))
    .bind(team_id)
    .bind(workspace_id)
    .fetch_optional(&mut *conn)
    .await?;
    let (key, too_old) = team.ok_or_else(|| CommandError::not_found("Team not found"))?;
    // Access ignores deleted teams, so the usual team check can't see this one.
    if !actor.role.is_admin() && !actor.owner_of.contains(&team_id) {
        return Err(CommandError::refused(
            ErrorCode::Forbidden,
            "Only admins and the team's owners can restore it",
        ));
    }
    if too_old {
        return Err(CommandError::conflict(
            "This team was deleted too long ago to restore",
        ));
    }
    let restored: Value = sqlx::query_scalar(&format!(
        "update team t set deleted_at = null, deleted_by = null, updated_at = now()
          where t.id = $1 returning {}",
        TEAM.value()
    ))
    .bind(team_id)
    .fetch_one(&mut *conn)
    .await?;
    let metadata = json!({ "teamId": team_id, "key": key });
    audit(
        conn,
        ctx,
        workspace_id,
        AuditEventType::TeamRestored,
        metadata,
    )
    .await?;
    let actions = everyone_regroups(conn, workspace_id, team_id).await?;
    let me = Some(ctx.who.principal_id);
    append_sync_actions(conn, workspace_id, me, &actions, ctx.client_tx_id).await?;
    tx.commit().await?;
    Ok(restored)
}

/// Purges teams deleted longer ago than `days` (the restore window when None), in one workspace
/// or all. The database cascade removes their issues, cycles and labels; the personal rows that
/// pointed at them (notifications, favorites) get delete actions so open apps drop them too. One
/// team per transaction, so a rerun finds what is left. Returns how many were purged.
pub async fn purge_deleted_teams(
    pool: &PgPool,
    days: Option<i32>,
    workspace_id: Option<Uuid>,
) -> Result<usize, CommandError> {
    let doomed: Vec<(Uuid, Uuid)> = sqlx::query_as(
        "select id, workspace_id from team
          where deleted_at is not null and deleted_at < now() - make_interval(days => $1)
            and ($2::uuid is null or workspace_id = $2)
          order by deleted_at, id",
    )
    .bind(days.unwrap_or(TEAM_RESTORE_DAYS))
    .bind(workspace_id)
    .fetch_all(pool)
    .await?;
    let mut purged = 0;
    for (team_id, ws) in doomed {
        let mut tx = pool.begin().await?;
        let conn = &mut *tx;
        let notes: Vec<(Uuid, Uuid)> = sqlx::query_as(
            "select id, user_id from notification
              where issue_id in (select id from issue where team_id = $1) order by id",
        )
        .bind(team_id)
        .fetch_all(&mut *conn)
        .await?;
        let favorites: Vec<(Uuid, Uuid)> = sqlx::query_as(
            "select id, user_id from favorite
              where team_id = $1 or issue_id in (select id from issue where team_id = $1)
              order by id",
        )
        .bind(team_id)
        .fetch_all(&mut *conn)
        .await?;
        let gone = sqlx::query("delete from team where id = $1 and deleted_at is not null")
            .bind(team_id)
            .execute(&mut *conn)
            .await?;
        if gone.rows_affected() == 0 {
            continue;
        }
        let dropped = |model: &'static str| {
            move |(id, user): (Uuid, Uuid)| PendingAction {
                model,
                model_id: id,
                action: ActionKind::Delete,
                groups: vec![groups::user(user)],
                data: None,
            }
        };
        let actions: Vec<PendingAction> = notes
            .into_iter()
            .map(dropped(NOTIFICATION.name))
            .chain(favorites.into_iter().map(dropped(FAVORITE.name)))
            .collect();
        append_sync_actions(conn, ws, None, &actions, None).await?;
        tx.commit().await?;
        purged += 1;
    }
    Ok(purged)
}

/// Administration → Teams (T6): every team with its member and issue counts and owners, deleted
/// ones included (Recently deleted). Admins see private teams here but not their issues (D17).
/// Each row is the team as it syncs plus `memberCount`, `issueCount`, `ownerIds`, `joined` and
/// `deletedAt`.
pub async fn list_workspace_teams(
    conn: &mut PgConnection,
    ctx: &CommandContext,
    workspace_id: Uuid,
) -> Result<Vec<Value>, CommandError> {
    require_role(conn, workspace_id, &ctx.who, &[Role::Owner, Role::Admin]).await?;
    let rows: Vec<Value> = sqlx::query_scalar(&format!(
        "select {} || jsonb_build_object(
                  'memberCount', (select count(*)::int from team_member m where m.team_id = t.id),
                  'issueCount', (select count(*)::int from issue i
                                  where i.team_id = t.id and i.deleted_at is null),
                  'ownerIds', coalesce((select jsonb_agg(m.principal_id order by m.principal_id)
                                          from team_member m
                                         where m.team_id = t.id and m.role = 'owner'), '[]'),
                  'joined', exists (select 1 from team_member m
                                     where m.team_id = t.id and m.principal_id = $2),
                  'deletedAt', {})
           from team t where t.workspace_id = $1 order by t.name, t.id",
        TEAM.value(),
        iso("t.deleted_at"),
    ))
    .bind(workspace_id)
    .bind(ctx.who.principal_id)
    .fetch_all(&mut *conn)
    .await?;
    Ok(rows)
}
