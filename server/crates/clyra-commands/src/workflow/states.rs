//! A team's workflow statuses (`states.ts` in `packages/commands`): adding one, renaming,
//! recoloring and ordering them, and deleting one in favor of another.

use clyra_domain::{
    WorkflowStateType, creatable_state_type, hex_color, is_uuid, state_name, state_position,
};
use serde::Deserialize;
use serde_json::{Map, Value, json};
use sqlx::{PgConnection, PgPool};
use uuid::Uuid;

use crate::models::WORKFLOW_STATE;
use crate::{
    Action, ActionKind, Actor, CheckOptions, CommandContext, CommandError, ErrorCode,
    PendingAction, Resource, append_sync_actions, authorize, groups, load_actor,
};

pub(super) fn uuid_at(raw: &str, field: &str) -> Result<Uuid, CommandError> {
    Some(raw)
        .filter(|s| is_uuid(s))
        .and_then(|s| Uuid::parse_str(s).ok())
        .ok_or_else(|| CommandError::validation(field, "Invalid UUID"))
}

fn manage(actor: &Actor, team_id: Uuid) -> Result<(), CommandError> {
    authorize(
        actor,
        Action::WorkflowManage,
        Resource::team(team_id),
        CheckOptions::default(),
    )
}

async fn state_value(conn: &mut PgConnection, state_id: Uuid) -> Result<Value, CommandError> {
    Ok(sqlx::query_scalar(&format!(
        "select {} from workflow_state t where t.id = $1",
        WORKFLOW_STATE.value()
    ))
    .bind(state_id)
    .fetch_one(&mut *conn)
    .await?)
}

/// A status's team and kind, locked for the rest of the transaction.
async fn lock_state(
    conn: &mut PgConnection,
    workspace_id: Uuid,
    state_id: Uuid,
) -> Result<(Uuid, String), CommandError> {
    sqlx::query_as(
        "select team_id, type::text from workflow_state
          where id = $1 and workspace_id = $2 for update",
    )
    .bind(state_id)
    .bind(workspace_id)
    .fetch_optional(&mut *conn)
    .await?
    .ok_or_else(|| CommandError::not_found("Status not found"))
}

/// A new status, with the id the client chose.
#[derive(Debug, Clone, Default, PartialEq, Eq, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct CreateStateInput {
    pub id: String,
    pub team_id: String,
    pub name: String,
    #[serde(rename = "type")]
    pub kind: String,
    pub color: String,
}

/// Adds a status at the end of the team's order. Whoever manages the team's workflow. Returns the
/// status as it syncs.
pub async fn create_workflow_state(
    pool: &PgPool,
    ctx: &CommandContext,
    workspace_id: Uuid,
    input: &CreateStateInput,
) -> Result<Value, CommandError> {
    let id = uuid_at(&input.id, "id")?;
    let team_id = uuid_at(&input.team_id, "teamId")?;
    let name = state_name(&input.name).map_err(|m| CommandError::validation("name", m))?;
    let kind =
        creatable_state_type(&input.kind).map_err(|m| CommandError::validation("type", m))?;
    let color = hex_color(&input.color).map_err(|m| CommandError::validation("color", m))?;
    let mut tx = pool.begin().await?;
    let conn = &mut *tx;
    let actor = load_actor(conn, workspace_id, &ctx.who).await?;
    manage(&actor, team_id)?;
    sqlx::query(
        "insert into workflow_state (id, workspace_id, team_id, name, type, color, position)
         select $1, $2, $3, $4, $5::workflow_state_type, $6,
                coalesce(max(position), -1) + 1 from workflow_state where team_id = $3",
    )
    .bind(id)
    .bind(workspace_id)
    .bind(team_id)
    .bind(&name)
    .bind(kind.as_str())
    .bind(&color)
    .execute(&mut *conn)
    .await?;
    let state = state_value(conn, id).await?;
    let action = PendingAction {
        model: WORKFLOW_STATE.name,
        model_id: id,
        action: ActionKind::Insert,
        groups: vec![groups::team(team_id)],
        data: Some(state.clone()),
    };
    let me = Some(ctx.who.principal_id);
    append_sync_actions(conn, workspace_id, me, &[action], ctx.client_tx_id).await?;
    tx.commit().await?;
    Ok(state)
}

/// A change to a status: a field left out keeps its value.
#[derive(Debug, Clone, Default, PartialEq, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct StatePatch {
    pub name: Option<String>,
    pub color: Option<String>,
    /// Where it goes in the team's order; past the end means last.
    pub position: Option<f64>,
}

/// Renames, recolors or moves a status. Whoever manages the team's workflow. Moving renumbers
/// the team's statuses 0…n-1, so no two share a place. Returns the status as it syncs.
pub async fn update_workflow_state(
    pool: &PgPool,
    ctx: &CommandContext,
    workspace_id: Uuid,
    state_id: Uuid,
    patch: &StatePatch,
) -> Result<Value, CommandError> {
    let mut fields = Map::new();
    if let Some(name) = &patch.name {
        let name = state_name(name).map_err(|m| CommandError::validation("name", m))?;
        fields.insert("name".into(), json!(name));
    }
    if let Some(color) = &patch.color {
        let color = hex_color(color).map_err(|m| CommandError::validation("color", m))?;
        fields.insert("color".into(), json!(color));
    }
    let position = patch
        .position
        .map(state_position)
        .transpose()
        .map_err(|m| CommandError::validation("position", m))?;
    let mut tx = pool.begin().await?;
    let conn = &mut *tx;
    let actor = load_actor(conn, workspace_id, &ctx.who).await?;
    let (team_id, _) = lock_state(conn, workspace_id, state_id).await?;
    manage(&actor, team_id)?;
    let team = vec![groups::team(team_id)];
    let mut actions = Vec::new();
    if !fields.is_empty() {
        sqlx::query(
            "update workflow_state set name = coalesce($2, name), color = coalesce($3, color)
              where id = $1",
        )
        .bind(state_id)
        .bind(fields.get("name").and_then(Value::as_str))
        .bind(fields.get("color").and_then(Value::as_str))
        .execute(&mut *conn)
        .await?;
        actions.push(PendingAction {
            model: WORKFLOW_STATE.name,
            model_id: state_id,
            action: ActionKind::Update,
            groups: team.clone(),
            data: Some(Value::Object(fields)),
        });
    }
    if let Some(position) = position {
        for (id, at) in move_state(conn, team_id, state_id, position).await? {
            actions.push(PendingAction {
                model: WORKFLOW_STATE.name,
                model_id: id,
                action: ActionKind::Update,
                groups: team.clone(),
                data: Some(json!({ "position": at })),
            });
        }
    }
    if !actions.is_empty() {
        let me = Some(ctx.who.principal_id);
        append_sync_actions(conn, workspace_id, me, &actions, ctx.client_tx_id).await?;
    }
    let state = state_value(conn, state_id).await?;
    tx.commit().await?;
    Ok(state)
}

/// Puts a status at `position` in its team's order and renumbers the rest. Returns the statuses
/// whose place changed.
async fn move_state(
    conn: &mut PgConnection,
    team_id: Uuid,
    state_id: Uuid,
    position: i32,
) -> Result<Vec<(Uuid, i32)>, CommandError> {
    let states: Vec<(Uuid, i32)> = sqlx::query_as(
        "select id, position from workflow_state where team_id = $1
          order by position, id for update",
    )
    .bind(team_id)
    .fetch_all(&mut *conn)
    .await?;
    let mut order: Vec<Uuid> = states
        .iter()
        .map(|(id, _)| *id)
        .filter(|id| *id != state_id)
        .collect();
    let at = usize::try_from(position).unwrap_or(0).min(order.len());
    order.insert(at, state_id);
    let mut changed = Vec::new();
    for (i, id) in order.into_iter().enumerate() {
        let i = i32::try_from(i).unwrap_or(i32::MAX);
        if states.iter().any(|(s, p)| *s == id && *p == i) {
            continue;
        }
        sqlx::query("update workflow_state set position = $2 where id = $1")
            .bind(id)
            .bind(i)
            .execute(&mut *conn)
            .await?;
        changed.push((id, i));
    }
    Ok(changed)
}

/// Which status takes the deleted one's issues.
#[derive(Debug, Clone, Default, PartialEq, Eq, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct DeleteStateInput {
    pub replacement_state_id: String,
}

/// Deletes a status, in favor of another status of the same team (IS7). Whoever manages the
/// team's workflow. A team keeps at least one status, and every kind keeps one (the close rules
/// and reports rely on each).
///
/// Issues in the status move the way a person moving them would: lifecycle dates, history,
/// SLAs, cycles and close rules follow, through the issue update command, which comes to Rust
/// with R3.3. Until then a status that live issues are in is refused here, and the Node server
/// deletes it. Deleted and archived issues only need a status that exists, so they move here.
pub async fn delete_workflow_state(
    pool: &PgPool,
    ctx: &CommandContext,
    workspace_id: Uuid,
    state_id: Uuid,
    input: &DeleteStateInput,
) -> Result<(), CommandError> {
    let replacement = uuid_at(&input.replacement_state_id, "replacementStateId")?;
    let mut tx = pool.begin().await?;
    let conn = &mut *tx;
    let actor = load_actor(conn, workspace_id, &ctx.who).await?;
    let (team_id, kind) = lock_state(conn, workspace_id, state_id).await?;
    manage(&actor, team_id)?;
    let states: Vec<(Uuid, String)> = sqlx::query_as(
        "select id, type::text from workflow_state where team_id = $1 order by position, id",
    )
    .bind(team_id)
    .fetch_all(&mut *conn)
    .await?;
    if states.len() <= 1 {
        return Err(CommandError::refused(
            ErrorCode::Validation,
            "A team needs at least one status",
        ));
    }
    let triage = kind == WorkflowStateType::Triage.as_str();
    if !triage && !states.iter().any(|(id, k)| *id != state_id && *k == kind) {
        return Err(CommandError::refused(
            ErrorCode::Validation,
            "This is the last status of its kind: add another one before deleting it",
        ));
    }
    if replacement == state_id || !states.iter().any(|(id, _)| *id == replacement) {
        return Err(CommandError::validation(
            "replacementStateId",
            "Pick another status from this team",
        ));
    }
    // Sub-teams sharing this workflow (T22) have issues here too, so match on the status alone.
    let live: bool = sqlx::query_scalar(
        "select exists (select 1 from issue
          where state_id = $1 and deleted_at is null and archived_at is null)",
    )
    .bind(state_id)
    .fetch_one(&mut *conn)
    .await?;
    if live {
        return Err(CommandError::conflict(
            "Moving issues out of a status isn't available on this server yet",
        ));
    }
    sqlx::query("update issue set state_id = $2 where state_id = $1")
        .bind(state_id)
        .bind(replacement)
        .execute(&mut *conn)
        .await?;
    sqlx::query("delete from workflow_state where id = $1")
        .bind(state_id)
        .execute(&mut *conn)
        .await?;
    let action = PendingAction {
        model: WORKFLOW_STATE.name,
        model_id: state_id,
        action: ActionKind::Delete,
        groups: vec![groups::team(team_id)],
        data: None,
    };
    let me = Some(ctx.who.principal_id);
    append_sync_actions(conn, workspace_id, me, &[action], ctx.client_tx_id).await?;
    tx.commit().await?;
    Ok(())
}
