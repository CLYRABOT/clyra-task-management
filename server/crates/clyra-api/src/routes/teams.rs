//! Teams: creating and listing them, their members and visibility, their place in the team tree,
//! retiring, deleting and restoring them, pins, and moving their issues elsewhere.

use std::collections::HashMap;
use std::fmt::Write as _;

use axum::Json;
use axum::extract::{Path, Query, State};
use axum::http::StatusCode;
use axum::response::{IntoResponse, Response};
use clyra_commands::models::iso;
use clyra_commands::{
    ConvertInput, CreateTeamInput, DeleteTeamInput, InheritanceInput, IssueMoveInput, PinInput,
    RetireInput, SetParentInput, SubAccessInput, VisibilityInput, add_team_member,
    convert_to_sub_team, create_team, delete_team, join_team, list_workspace_teams, load_actor,
    pin_team_resource, plan_sub_team_conversion, remove_team_member, restore_team, retire_team,
    set_team_inheritance, set_team_member_role, set_team_parent, set_team_sub_access,
    set_team_visibility, start_team_issue_move, team_issue_move, unpin_team_resource,
    unretire_team,
};
use serde_json::{Value, json};
use sqlx::PgConnection;
use uuid::Uuid;

use super::{ApiState, done};
use crate::caller::Caller;
use crate::error::ApiError;
use crate::input::{Body, id, string_field};

type Answer = Result<Response, ApiError>;
type Ids = Path<(String, String)>;

/// Every column of a team row, as the Node server's `select()` sends it: `camelCase` keys, and
/// timestamps (the `true` ones) as `toISOString()` writes them.
const TEAM_COLUMNS: [(&str, &str, bool); 36] = [
    ("id", "id", false),
    ("workspaceId", "workspace_id", false),
    ("name", "name", false),
    ("key", "key", false),
    ("previousKeys", "previous_keys", false),
    ("description", "description", false),
    ("icon", "icon", false),
    ("color", "color", false),
    ("private", "private", false),
    ("issueSeq", "issue_seq", false),
    ("cycleSeq", "cycle_seq", false),
    ("timeZone", "time_zone", false),
    ("cyclesEnabled", "cycles_enabled", false),
    ("cycleDurationWeeks", "cycle_duration_weeks", false),
    ("cycleStartDay", "cycle_start_day", false),
    ("cycleCooldownWeeks", "cycle_cooldown_weeks", false),
    ("cycleUpcomingCount", "cycle_upcoming_count", false),
    ("cycleAutoAddStarted", "cycle_auto_add_started", false),
    ("cycleAutoAddCompleted", "cycle_auto_add_completed", false),
    ("cycleRemoveToBacklog", "cycle_remove_to_backlog", false),
    ("autoCloseParent", "auto_close_parent", false),
    ("autoCloseChildren", "auto_close_children", false),
    ("joinPolicy", "join_policy", false),
    ("memberManage", "member_manage", false),
    ("settingsManage", "settings_manage", false),
    ("parentId", "parent_id", false),
    ("subAccess", "sub_access", false),
    ("inheritStates", "inherit_states", false),
    ("inheritEstimates", "inherit_estimates", false),
    ("docLinkSharing", "doc_link_sharing", false),
    ("docLinkSharers", "doc_link_sharers", false),
    ("deletedAt", "deleted_at", true),
    ("deletedBy", "deleted_by", false),
    ("retiredAt", "retired_at", true),
    ("createdAt", "created_at", true),
    ("updatedAt", "updated_at", true),
];

fn team_row_json() -> String {
    let mut sql = String::from("jsonb_build_object(");
    for (i, (key, column, timestamp)) in TEAM_COLUMNS.iter().enumerate() {
        if i > 0 {
            sql.push_str(", ");
        }
        let expr = if *timestamp {
            iso(&format!("t.{column}"))
        } else {
            format!("t.{column}")
        };
        let _ = write!(sql, "'{key}', {expr}");
    }
    sql.push(')');
    sql
}

/// Whole team rows, in the order the database lists them.
async fn team_rows(
    conn: &mut PgConnection,
    workspace: Uuid,
    ids: &[Uuid],
) -> Result<Vec<Value>, ApiError> {
    if ids.is_empty() {
        return Ok(Vec::new());
    }
    let sql = format!(
        "select {} from team t where t.workspace_id = $1 and t.id = any($2)",
        team_row_json()
    );
    Ok(sqlx::query_scalar(&sql)
        .bind(workspace)
        .bind(ids)
        .fetch_all(&mut *conn)
        .await?)
}

fn team_id_of(team: &Value) -> Uuid {
    team["id"].as_str().map_or_else(Uuid::nil, id)
}

fn team(team: Value) -> Response {
    Json(Value::Object(
        [("team".to_owned(), team)].into_iter().collect(),
    ))
    .into_response()
}

pub async fn create(
    State(s): State<ApiState>,
    caller: Caller,
    Path(ws): Path<String>,
    body: Body,
) -> Answer {
    let input: CreateTeamInput = body.input()?;
    let ws = id(&ws);
    let created = create_team(&s.pool, &caller.ctx, ws, &input).await?;
    let mut conn = s.pool.acquire().await?;
    let row = team_rows(&mut conn, ws, &[team_id_of(&created)])
        .await?
        .pop()
        .unwrap_or(created);
    Ok((StatusCode::CREATED, Json(json!({ "team": row }))).into_response())
}

/// The teams this person may see: guests and private teams need a team membership.
pub async fn list(State(s): State<ApiState>, caller: Caller, Path(ws): Path<String>) -> Answer {
    let ws = id(&ws);
    let mut conn = s.pool.acquire().await?;
    let actor = load_actor(&mut conn, ws, &caller.ctx.who).await?;
    let teams = team_rows(&mut conn, ws, &actor.team_ids).await?;
    Ok(Json(json!({ "teams": teams })).into_response())
}

pub async fn admin_list(
    State(s): State<ApiState>,
    caller: Caller,
    Path(ws): Path<String>,
) -> Answer {
    let mut conn = s.pool.acquire().await?;
    let teams = list_workspace_teams(&mut conn, &caller.ctx, id(&ws)).await?;
    Ok(Json(json!({ "teams": teams })).into_response())
}

pub async fn add_member(
    State(s): State<ApiState>,
    caller: Caller,
    Path((ws, team)): Ids,
    body: Body,
) -> Answer {
    let principal = id(string_field(&body, "principalId")?);
    add_team_member(&s.pool, &caller.ctx, id(&ws), id(&team), principal).await?;
    Ok(done())
}

pub async fn member_role(
    State(s): State<ApiState>,
    caller: Caller,
    Path((ws, team, principal)): Path<(String, String, String)>,
    body: Body,
) -> Answer {
    // Anything but a role's name fails the role check the same way.
    let role = body
        .field("role")
        .and_then(Value::as_str)
        .unwrap_or_default();
    set_team_member_role(
        &s.pool,
        &caller.ctx,
        id(&ws),
        id(&team),
        id(&principal),
        role,
    )
    .await?;
    Ok(done())
}

pub async fn remove_member(
    State(s): State<ApiState>,
    caller: Caller,
    Path((ws, team, principal)): Path<(String, String, String)>,
) -> Answer {
    remove_team_member(&s.pool, &caller.ctx, id(&ws), id(&team), id(&principal)).await?;
    Ok(done())
}

pub async fn visibility(
    State(s): State<ApiState>,
    caller: Caller,
    Path((ws, t)): Ids,
    body: Body,
) -> Answer {
    let input: VisibilityInput = body.input()?;
    Ok(team(
        set_team_visibility(&s.pool, &caller.ctx, id(&ws), id(&t), input).await?,
    ))
}

/// Starts moving every issue of the team to another one; the worker does the moving.
pub async fn move_issues(
    State(s): State<ApiState>,
    caller: Caller,
    Path((ws, t)): Ids,
    body: Body,
) -> Answer {
    let input: IssueMoveInput = body.input()?;
    let started = start_team_issue_move(&s.pool, &caller.ctx, id(&ws), id(&t), &input).await?;
    Ok((StatusCode::ACCEPTED, Json(json!({ "move": started }))).into_response())
}

pub async fn issue_move(
    State(s): State<ApiState>,
    caller: Caller,
    Path((ws, moving)): Ids,
) -> Answer {
    let found = team_issue_move(&s.pool, &caller.ctx, id(&ws), id(&moving)).await?;
    Ok(Json(json!({ "move": found })).into_response())
}

pub async fn parent(
    State(s): State<ApiState>,
    caller: Caller,
    Path((ws, t)): Ids,
    body: Body,
) -> Answer {
    let input: SetParentInput = body.input()?;
    Ok(team(
        set_team_parent(&s.pool, &caller.ctx, id(&ws), id(&t), &input).await?,
    ))
}

pub async fn sub_access(
    State(s): State<ApiState>,
    caller: Caller,
    Path((ws, t)): Ids,
    body: Body,
) -> Answer {
    let input: SubAccessInput = body.input()?;
    Ok(team(
        set_team_sub_access(&s.pool, &caller.ctx, id(&ws), id(&t), &input).await?,
    ))
}

pub async fn inheritance(
    State(s): State<ApiState>,
    caller: Caller,
    Path((ws, t)): Ids,
    body: Body,
) -> Answer {
    let input: InheritanceInput = body.input()?;
    Ok(team(
        set_team_inheritance(&s.pool, &caller.ctx, id(&ws), id(&t), &input).await?,
    ))
}

pub async fn convert_plan(
    State(s): State<ApiState>,
    caller: Caller,
    Path((ws, t)): Ids,
    Query(q): Query<HashMap<String, String>>,
) -> Answer {
    let parent = id(q.get("parentId").map_or("", String::as_str));
    let plan = plan_sub_team_conversion(&s.pool, &caller.ctx, id(&ws), id(&t), parent).await?;
    Ok(Json(plan).into_response())
}

pub async fn convert(
    State(s): State<ApiState>,
    caller: Caller,
    Path((ws, t)): Ids,
    body: Body,
) -> Answer {
    let input: ConvertInput = body.input()?;
    let converted = convert_to_sub_team(&s.pool, &caller.ctx, id(&ws), id(&t), &input).await?;
    Ok(Json(converted).into_response())
}

pub async fn retire(
    State(s): State<ApiState>,
    caller: Caller,
    Path((ws, t)): Ids,
    body: Body,
) -> Answer {
    let input: RetireInput = body.input()?;
    Ok(team(
        retire_team(&s.pool, &caller.ctx, id(&ws), id(&t), &input).await?,
    ))
}

pub async fn unretire(State(s): State<ApiState>, caller: Caller, Path((ws, t)): Ids) -> Answer {
    Ok(team(
        unretire_team(&s.pool, &caller.ctx, id(&ws), id(&t)).await?,
    ))
}

pub async fn delete(
    State(s): State<ApiState>,
    caller: Caller,
    Path((ws, t)): Ids,
    body: Body,
) -> Answer {
    let input: DeleteTeamInput = body.input()?;
    delete_team(&s.pool, &caller.ctx, id(&ws), id(&t), &input).await?;
    Ok(done())
}

pub async fn restore(State(s): State<ApiState>, caller: Caller, Path((ws, t)): Ids) -> Answer {
    Ok(team(
        restore_team(&s.pool, &caller.ctx, id(&ws), id(&t)).await?,
    ))
}

pub async fn pin(
    State(s): State<ApiState>,
    caller: Caller,
    Path((ws, t)): Ids,
    body: Body,
) -> Answer {
    let input: PinInput = body.input()?;
    let resource = pin_team_resource(&s.pool, &caller.ctx, id(&ws), id(&t), &input).await?;
    Ok((StatusCode::CREATED, Json(json!({ "resource": resource }))).into_response())
}

pub async fn unpin(
    State(s): State<ApiState>,
    caller: Caller,
    Path((ws, t, resource)): Path<(String, String, String)>,
) -> Answer {
    unpin_team_resource(&s.pool, &caller.ctx, id(&ws), id(&t), id(&resource)).await?;
    Ok(done())
}

pub async fn join(State(s): State<ApiState>, caller: Caller, Path((ws, t)): Ids) -> Answer {
    join_team(&s.pool, &caller.ctx, id(&ws), id(&t)).await?;
    Ok(done())
}
