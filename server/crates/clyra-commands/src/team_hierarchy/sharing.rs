//! What a sub-team shares with its parent (T21, T22; `team-hierarchy.ts`): who besides its members
//! sees a private sub-team, whether it takes the parent's workflow states and estimates, and the
//! lookups issue commands use to find the states and labels a team's issues may have.

use clyra_domain::{
    AuditEventType, InheritingTeam, TeamNode, TeamSubAccess, states_team_id, team_ancestors,
};
use serde::Deserialize;
use serde_json::{Map, Value, json};
use sqlx::{PgConnection, PgPool};
use uuid::Uuid;

use crate::models::{ISSUE, TEAM};
use crate::teams::everyone_regroups;
use crate::{
    Action, ActionKind, CheckOptions, CommandContext, CommandError, ErrorCode, PendingAction,
    Resource, append_sync_actions, audit, authorize, groups, load_actor, lock_team_tree,
    team_row_groups,
};

/// The live teams of `team_id`'s workspace with their parents and inheritance.
async fn inheriting_teams(
    conn: &mut PgConnection,
    team_id: Uuid,
) -> Result<Vec<InheritingTeam>, CommandError> {
    let rows: Vec<(Uuid, Option<Uuid>, bool)> = sqlx::query_as(
        "select id, parent_id, inherit_states from team
          where deleted_at is null
            and workspace_id = (select workspace_id from team where id = $1)",
    )
    .bind(team_id)
    .fetch_all(&mut *conn)
    .await?;
    Ok(rows
        .into_iter()
        .map(|(id, parent_id, inherit_states)| InheritingTeam {
            id,
            parent_id,
            inherit_states,
        })
        .collect())
}

/// The team whose workflow states `team_id`'s issues use.
pub async fn effective_states_team(
    conn: &mut PgConnection,
    team_id: Uuid,
) -> Result<Uuid, CommandError> {
    let teams = inheriting_teams(conn, team_id).await?;
    Ok(states_team_id(&teams, team_id))
}

/// The team and every team above it: a sub-team's issues may carry labels from all of them.
pub async fn label_team_ids(
    conn: &mut PgConnection,
    team_id: Uuid,
) -> Result<Vec<Uuid>, CommandError> {
    let teams = inheriting_teams(conn, team_id).await?;
    let nodes: Vec<TeamNode> = teams
        .iter()
        .map(|t| TeamNode {
            id: t.id,
            parent_id: t.parent_id,
        })
        .collect();
    let mut ids = vec![team_id];
    ids.extend(team_ancestors(&nodes, team_id));
    Ok(ids)
}

/// Moves `team_id`'s issues from one team's states to another's, to the first state of the same
/// kind (Todo → the other set's first unstarted state). A kind the other set lacks goes to its
/// first unstarted state, or its first backlog one.
pub(crate) async fn remap_states_by_kind(
    conn: &mut PgConnection,
    team_id: Uuid,
    from_team: Uuid,
    to_team: Uuid,
) -> Result<Vec<PendingAction>, CommandError> {
    let load = "select id, type::text from workflow_state where team_id = $1 order by position, id";
    let from: Vec<(Uuid, String)> = sqlx::query_as(load)
        .bind(from_team)
        .fetch_all(&mut *conn)
        .await?;
    let to: Vec<(Uuid, String)> = sqlx::query_as(load)
        .bind(to_team)
        .fetch_all(&mut *conn)
        .await?;
    let first_of = |kind: &str| to.iter().find(|(_, k)| k == kind).map(|(id, _)| *id);
    let fallback = first_of("unstarted")
        .or_else(|| first_of("backlog"))
        .or_else(|| to.first().map(|(id, _)| *id));
    let mut actions = Vec::new();
    for (state, kind) in &from {
        let Some(target) = first_of(kind).or(fallback) else {
            continue;
        };
        let moved: Vec<Uuid> = sqlx::query_scalar(
            "update issue set state_id = $3, updated_at = now()
              where team_id = $1 and state_id = $2 returning id",
        )
        .bind(team_id)
        .bind(state)
        .bind(target)
        .fetch_all(&mut *conn)
        .await?;
        actions.extend(moved.into_iter().map(|id| PendingAction {
            model: ISSUE.name,
            model_id: id,
            action: ActionKind::Update,
            groups: vec![groups::team(team_id)],
            data: Some(json!({ "stateId": target })),
        }));
    }
    Ok(actions)
}

async fn team_value(conn: &mut PgConnection, team_id: Uuid) -> Result<Value, CommandError> {
    Ok(sqlx::query_scalar(&format!(
        "select {} from team t where t.id = $1",
        TEAM.value()
    ))
    .bind(team_id)
    .fetch_one(&mut *conn)
    .await?)
}

fn manage(actor: &crate::Actor, team_id: Uuid) -> Result<(), CommandError> {
    authorize(
        actor,
        Action::TeamManage,
        Resource::team(team_id),
        CheckOptions::default(),
    )
}

/// Who sees a private sub-team besides its members.
#[derive(Debug, Clone, Default, PartialEq, Eq, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct SubAccessInput {
    pub sub_access: String,
}

/// Opens a private sub-team to its parent's members (`restricted`) or closes it to them
/// (`private`). Whoever manages the team; only private sub-teams have the setting. Everyone's
/// sessions work out their access again. Returns the team as it syncs.
pub async fn set_team_sub_access(
    pool: &PgPool,
    ctx: &CommandContext,
    workspace_id: Uuid,
    team_id: Uuid,
    input: &SubAccessInput,
) -> Result<Value, CommandError> {
    let access = TeamSubAccess::parse_input(&input.sub_access)
        .map_err(|m| CommandError::validation("subAccess", m))?;
    let mut tx = pool.begin().await?;
    let conn = &mut *tx;
    let actor = load_actor(conn, workspace_id, &ctx.who).await?;
    manage(&actor, team_id)?;
    let row: Option<(bool, bool, String)> = sqlx::query_as(
        "select parent_id is not null, private, sub_access::text from team
          where id = $1 and workspace_id = $2 for update",
    )
    .bind(team_id)
    .bind(workspace_id)
    .fetch_optional(&mut *conn)
    .await?;
    let (sub_team, private, before) =
        row.ok_or_else(|| CommandError::not_found("Team not found"))?;
    if !sub_team || !private {
        return Err(CommandError::validation(
            "subAccess",
            "Only private sub-teams have this setting",
        ));
    }
    if before == access.as_str() {
        return team_value(conn, team_id).await;
    }
    sqlx::query(
        "update team set sub_access = $2::team_sub_access, updated_at = now() where id = $1",
    )
    .bind(team_id)
    .bind(access.as_str())
    .execute(&mut *conn)
    .await?;
    let metadata = json!({
        "teamId": team_id,
        "from": { "subAccess": before },
        "to": { "subAccess": access.as_str() },
    });
    audit(
        conn,
        ctx,
        workspace_id,
        AuditEventType::TeamUpdated,
        metadata,
    )
    .await?;
    let mut actions = vec![PendingAction {
        model: TEAM.name,
        model_id: team_id,
        action: ActionKind::Update,
        groups: team_row_groups(team_id),
        data: Some(json!({ "subAccess": access.as_str() })),
    }];
    actions.extend(everyone_regroups(conn, workspace_id, team_id).await?);
    let me = Some(ctx.who.principal_id);
    append_sync_actions(conn, workspace_id, me, &actions, ctx.client_tx_id).await?;
    let value = team_value(conn, team_id).await?;
    tx.commit().await?;
    Ok(value)
}

/// What a sub-team takes from its parent: a field left out keeps its value.
#[derive(Debug, Clone, Default, PartialEq, Eq, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct InheritanceInput {
    pub inherit_states: Option<bool>,
    pub inherit_estimates: Option<bool>,
}

/// Turns a sub-team's inheritance on or off (T22). Whoever manages the team; a top-level team
/// can't inherit. Switching states moves its issues to the same kind of status in the set it now
/// uses, and back. Returns the team as it syncs.
pub async fn set_team_inheritance(
    pool: &PgPool,
    ctx: &CommandContext,
    workspace_id: Uuid,
    team_id: Uuid,
    input: &InheritanceInput,
) -> Result<Value, CommandError> {
    let mut tx = pool.begin().await?;
    let conn = &mut *tx;
    let actor = load_actor(conn, workspace_id, &ctx.who).await?;
    manage(&actor, team_id)?;
    lock_team_tree(conn, workspace_id).await?;
    let row: Option<(bool, bool, bool)> = sqlx::query_as(
        "select parent_id is not null, inherit_states, inherit_estimates from team
          where id = $1 and workspace_id = $2 for update",
    )
    .bind(team_id)
    .bind(workspace_id)
    .fetch_optional(&mut *conn)
    .await?;
    let (sub_team, states, estimates) =
        row.ok_or_else(|| CommandError::not_found("Team not found"))?;
    if !sub_team && (input.inherit_states == Some(true) || input.inherit_estimates == Some(true)) {
        return Err(CommandError::refused(
            ErrorCode::Validation,
            "Only sub-teams inherit from a parent",
        ));
    }
    let changed: Vec<(&str, bool, bool)> = [
        ("inheritStates", states, input.inherit_states),
        ("inheritEstimates", estimates, input.inherit_estimates),
    ]
    .into_iter()
    .filter_map(|(field, was, to)| to.filter(|to| *to != was).map(|to| (field, was, to)))
    .collect();
    if changed.is_empty() {
        return team_value(conn, team_id).await;
    }
    let before = effective_states_team(conn, team_id).await?;
    sqlx::query(
        "update team set inherit_states = coalesce($2, inherit_states),
                inherit_estimates = coalesce($3, inherit_estimates), updated_at = now()
          where id = $1",
    )
    .bind(team_id)
    .bind(input.inherit_states)
    .bind(input.inherit_estimates)
    .execute(&mut *conn)
    .await?;
    let pick = |now: bool| -> Map<String, Value> {
        changed
            .iter()
            .map(|(field, was, to)| ((*field).to_owned(), json!(if now { to } else { was })))
            .collect()
    };
    let mut actions = vec![PendingAction {
        model: TEAM.name,
        model_id: team_id,
        action: ActionKind::Update,
        groups: team_row_groups(team_id),
        data: Some(Value::Object(pick(true))),
    }];
    let after = effective_states_team(conn, team_id).await?;
    if after != before {
        actions.extend(remap_states_by_kind(conn, team_id, before, after).await?);
    }
    let metadata = json!({ "teamId": team_id, "from": pick(false), "to": pick(true) });
    audit(
        conn,
        ctx,
        workspace_id,
        AuditEventType::TeamUpdated,
        metadata,
    )
    .await?;
    let me = Some(ctx.who.principal_id);
    append_sync_actions(conn, workspace_id, me, &actions, ctx.client_tx_id).await?;
    let value = team_value(conn, team_id).await?;
    tx.commit().await?;
    Ok(value)
}
