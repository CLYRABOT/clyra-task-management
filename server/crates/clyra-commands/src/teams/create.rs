use clyra_domain::{
    AuditEventType, Role, can_create_team, hex_color, is_time_zone, js_len, js_trim,
    read_team_creation, team_key, team_name, too_big, too_small,
};
use serde::Deserialize;
use serde_json::{Value, json};
use sqlx::{PgConnection, PgPool};
use uuid::Uuid;

use super::update::refuse_taken_key;
use crate::models::{LABEL, TEAM, WORKFLOW_STATE};
use crate::team_hierarchy::{lock_team_tree, require_team_parent};
use crate::{
    ActionKind, CommandContext, CommandError, ErrorCode, PendingAction, append_sync_actions, audit,
    groups, is_unique_violation_of, load_actor, require_role, team_row_groups,
};

/// Settings → Create a new team: the basics, plus access, time zone, a team to copy the setup
/// from (statuses, team labels, cycle and team rules; never members) and a parent (T19, T20).
#[derive(Debug, Clone, PartialEq, Eq, Default, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct CreateTeamInput {
    pub name: String,
    pub key: String,
    pub icon: Option<String>,
    pub color: Option<String>,
    pub private: Option<bool>,
    pub time_zone: Option<String>,
    pub copy_from_team_id: Option<Uuid>,
    pub parent_id: Option<Uuid>,
}

/// The input once every rule passed.
struct NewTeam {
    id: Uuid,
    name: String,
    key: String,
    icon: Option<String>,
    color: Option<String>,
    private: bool,
    time_zone: Option<String>,
    copy_from: Option<Uuid>,
    parent_id: Option<Uuid>,
}

fn validate(input: &CreateTeamInput) -> Result<NewTeam, CommandError> {
    let name = team_name(&input.name).map_err(|m| CommandError::validation("name", m))?;
    let key = team_key(&input.key).map_err(|m| CommandError::validation("key", m))?;
    let icon = match input.icon.as_deref().map(js_trim) {
        Some(i) if js_len(i) < 1 => return Err(CommandError::validation("icon", too_small(1))),
        Some(i) if js_len(i) > 32 => return Err(CommandError::validation("icon", too_big(32))),
        icon => icon.map(str::to_owned),
    };
    let color = match input.color.as_deref().map(hex_color) {
        Some(Err(m)) => return Err(CommandError::validation("color", m)),
        color => color.and_then(Result::ok).map(|c| c.to_lowercase()),
    };
    if let Some(tz) = input.time_zone.as_deref() {
        let problem = if js_len(tz) < 1 {
            Some(too_small(1))
        } else if js_len(tz) > 64 {
            Some(too_big(64))
        } else if !is_time_zone(tz) {
            Some("Unknown time zone".to_owned())
        } else {
            None
        };
        if let Some(problem) = problem {
            return Err(CommandError::validation("timeZone", problem));
        }
    }
    Ok(NewTeam {
        id: Uuid::now_v7(),
        name,
        key,
        icon,
        color,
        private: input.private.unwrap_or(false),
        time_zone: input.time_zone.clone(),
        copy_from: input.copy_from_team_id,
        parent_id: input.parent_id,
    })
}

/// The workflow a new team starts with (design §4.2: reports use `type`, never names).
const DEFAULT_STATES: [(&str, &str, &str); 6] = [
    ("Backlog", "backlog", "#a1a1aa"),
    ("Todo", "unstarted", "#71717a"),
    ("In Progress", "started", "#f59e0b"),
    ("In Review", "started", "#3b82f6"),
    ("Done", "completed", "#22c55e"),
    ("Canceled", "canceled", "#a1a1aa"),
];

/// Creates a team in the workspace; its creator becomes its owner. Returns the team as it syncs.
pub async fn create_team(
    pool: &PgPool,
    ctx: &CommandContext,
    workspace_id: Uuid,
    input: &CreateTeamInput,
) -> Result<Value, CommandError> {
    let team = validate(input)?;
    let mut tx = pool.begin().await?;
    let created = match insert_team(&mut tx, ctx, workspace_id, &team).await {
        Err(e) if is_unique_violation_of(&e, None) => {
            return Err(CommandError::conflict("A team with this key already exists").on("key"));
        }
        other => other?,
    };
    tx.commit().await?;
    Ok(created)
}

async fn insert_team(
    conn: &mut PgConnection,
    ctx: &CommandContext,
    workspace_id: Uuid,
    team: &NewTeam,
) -> Result<Value, CommandError> {
    let me = ctx.who.principal_id;
    let parent_private = refuse_unless_creatable(conn, ctx, workspace_id, team).await?;
    // Nothing under a private parent is visible workspace-wide (T21).
    let private = team.private || parent_private;
    sqlx::query(
        "insert into team (id, workspace_id, name, key, icon, color, private, parent_id)
         values ($1, $2, $3, $4, $5, $6, $7, $8)",
    )
    .bind(team.id)
    .bind(workspace_id)
    .bind(&team.name)
    .bind(&team.key)
    .bind(team.icon.as_deref())
    .bind(team.color.as_deref())
    .bind(private)
    .bind(team.parent_id)
    .execute(&mut *conn)
    .await?;
    let synced = apply_setup(conn, team).await?;
    let team_member_id = Uuid::now_v7();
    sqlx::query(
        "insert into team_member (id, team_id, principal_id, workspace_id, role)
         values ($1, $2, $3, $4, 'owner')",
    )
    .bind(team_member_id)
    .bind(team.id)
    .bind(me)
    .bind(workspace_id)
    .execute(&mut *conn)
    .await?;
    let states = insert_states(conn, workspace_id, team.id, team.copy_from).await?;
    let labels = match team.copy_from {
        Some(source) => copy_team_labels(conn, workspace_id, source, team.id).await?,
        None => Vec::new(),
    };
    let in_team = vec![groups::team(team.id)];
    let mut actions = vec![
        // A new public team is visible to every member: their sessions recompute groups first,
        // so the rows below reach them. A private team concerns only its creator for now.
        PendingAction {
            model: "group",
            model_id: team.id,
            action: ActionKind::Groups,
            groups: vec![if private {
                groups::user(me)
            } else {
                groups::workspace(workspace_id)
            }],
            data: Some(json!({ "teamId": team.id })),
        },
        PendingAction {
            model: TEAM.name,
            model_id: team.id,
            action: ActionKind::Insert,
            groups: team_row_groups(team.id),
            data: Some(synced.clone()),
        },
        PendingAction {
            model: "team_member",
            model_id: team_member_id,
            action: ActionKind::Insert,
            groups: in_team.clone(),
            data: Some(json!({
                "id": team_member_id,
                "workspaceId": workspace_id,
                "teamId": team.id,
                "principalId": me,
                "role": "owner",
            })),
        },
    ];
    for (model, rows) in [(WORKFLOW_STATE.name, states), (LABEL.name, labels)] {
        actions.extend(rows.into_iter().map(|(id, data)| PendingAction {
            model,
            model_id: id,
            action: ActionKind::Insert,
            groups: in_team.clone(),
            data: Some(data),
        }));
    }
    append_sync_actions(conn, workspace_id, Some(me), &actions, ctx.client_tx_id).await?;
    let metadata = json!({
        "teamId": team.id,
        "key": team.key,
        "private": private,
        "parentId": team.parent_id,
    });
    audit(
        conn,
        ctx,
        workspace_id,
        AuditEventType::TeamCreated,
        metadata,
    )
    .await?;
    Ok(synced)
}

/// Runs every check before a team is created; returns whether its parent is private.
async fn refuse_unless_creatable(
    conn: &mut PgConnection,
    ctx: &CommandContext,
    workspace_id: Uuid,
    team: &NewTeam,
) -> Result<bool, CommandError> {
    let role = require_role(
        conn,
        workspace_id,
        &ctx.who,
        &[Role::Owner, Role::Admin, Role::Member],
    )
    .await?;
    let features: Option<Value> =
        sqlx::query_scalar("select features from workspace where id = $1")
            .bind(workspace_id)
            .fetch_optional(&mut *conn)
            .await?
            .flatten();
    if !can_create_team(role, read_team_creation(features.as_ref())) {
        return Err(CommandError::refused(
            ErrorCode::Forbidden,
            "Only workspace admins can create teams",
        ));
    }
    refuse_taken_key(conn, workspace_id, &team.key, None).await?;
    let actor = load_actor(conn, workspace_id, &ctx.who).await?;
    // A sub-team (T20): the parent must fit, and its creator be on it like every member.
    let mut parent_private = false;
    if let Some(parent_id) = team.parent_id {
        lock_team_tree(conn, workspace_id).await?;
        let max_depth = ctx.capabilities.max_team_depth;
        require_team_parent(conn, workspace_id, team.id, parent_id, max_depth).await?;
        if !actor.sees_team(parent_id) {
            return Err(CommandError::not_found("Parent team not found").on("parentId"));
        }
        if !actor.member_of.contains(&parent_id) {
            return Err(CommandError::validation(
                "parentId",
                "Join the parent team first",
            ));
        }
        parent_private = sqlx::query_scalar("select private from team where id = $1")
            .bind(parent_id)
            .fetch_one(&mut *conn)
            .await?;
    }
    // Copying a setup needs the source team to be one the creator can see.
    if let Some(source) = team.copy_from
        && !actor.sees_team(source)
    {
        return Err(CommandError::not_found("Team not found").on("copyFromTeamId"));
    }
    Ok(parent_private)
}

/// Lays the time zone and the copied team's rules over the column defaults; private teams are
/// invite-only. Returns the team as it syncs.
async fn apply_setup(conn: &mut PgConnection, team: &NewTeam) -> Result<Value, CommandError> {
    Ok(sqlx::query_scalar(&format!(
        "update team t set
            time_zone = coalesce($3, s.time_zone, t.time_zone),
            cycles_enabled = coalesce(s.cycles_enabled, t.cycles_enabled),
            cycle_duration_weeks = coalesce(s.cycle_duration_weeks, t.cycle_duration_weeks),
            cycle_start_day = coalesce(s.cycle_start_day, t.cycle_start_day),
            cycle_cooldown_weeks = coalesce(s.cycle_cooldown_weeks, t.cycle_cooldown_weeks),
            cycle_upcoming_count = coalesce(s.cycle_upcoming_count, t.cycle_upcoming_count),
            cycle_auto_add_started = coalesce(s.cycle_auto_add_started, t.cycle_auto_add_started),
            cycle_auto_add_completed =
              coalesce(s.cycle_auto_add_completed, t.cycle_auto_add_completed),
            cycle_remove_to_backlog =
              coalesce(s.cycle_remove_to_backlog, t.cycle_remove_to_backlog),
            auto_close_parent = coalesce(s.auto_close_parent, t.auto_close_parent),
            auto_close_children = coalesce(s.auto_close_children, t.auto_close_children),
            member_manage = coalesce(s.member_manage, t.member_manage),
            settings_manage = coalesce(s.settings_manage, t.settings_manage),
            join_policy = case when t.private then 'invite'
                               else coalesce(s.join_policy, t.join_policy) end
           from (select 1) one left join team s on s.id = $2
          where t.id = $1
          returning {}",
        TEAM.value()
    ))
    .bind(team.id)
    .bind(team.copy_from)
    .bind(team.time_zone.as_deref())
    .fetch_one(&mut *conn)
    .await?)
}

/// The new team's statuses: the source team's, in order, or the default workflow.
async fn insert_states(
    conn: &mut PgConnection,
    workspace_id: Uuid,
    team_id: Uuid,
    source: Option<Uuid>,
) -> Result<Vec<(Uuid, Value)>, CommandError> {
    let template: Vec<(String, String, String)> = match source {
        Some(source) => {
            sqlx::query_as(
                "select name, type::text, color from workflow_state
                  where team_id = $1 order by position",
            )
            .bind(source)
            .fetch_all(&mut *conn)
            .await?
        }
        None => DEFAULT_STATES
            .iter()
            .map(|(n, t, c)| ((*n).to_owned(), (*t).to_owned(), (*c).to_owned()))
            .collect(),
    };
    let ids: Vec<Uuid> = template.iter().map(|_| Uuid::now_v7()).collect();
    let (names, (types, colors)): (Vec<String>, (Vec<String>, Vec<String>)) =
        template.into_iter().map(|(n, t, c)| (n, (t, c))).unzip();
    Ok(sqlx::query_as(&format!(
        "with t as (
           insert into workflow_state (id, workspace_id, team_id, name, type, color, position)
           select s.id, $2, $3, s.name, s.type::workflow_state_type, s.color, s.n - 1
             from unnest($1::uuid[], $4::text[], $5::text[], $6::text[])
                  with ordinality as s(id, name, type, color, n)
           returning *)
         select t.id, {} from t order by t.position",
        WORKFLOW_STATE.value()
    ))
    .bind(&ids)
    .bind(workspace_id)
    .bind(team_id)
    .bind(&names)
    .bind(&types)
    .bind(&colors)
    .fetch_all(&mut *conn)
    .await?)
}

/// Copies a team's own labels onto a new team: groups first, then the labels, each keeping its
/// group.
async fn copy_team_labels(
    conn: &mut PgConnection,
    workspace_id: Uuid,
    from_team: Uuid,
    to_team: Uuid,
) -> Result<Vec<(Uuid, Value)>, CommandError> {
    let source: Vec<(Uuid, bool)> = sqlx::query_as(
        "select id, parent_id is null from label
          where team_id = $1 order by parent_id is not null, created_at, id",
    )
    .bind(from_team)
    .fetch_all(&mut *conn)
    .await?;
    if source.is_empty() {
        return Ok(Vec::new());
    }
    let old: Vec<Uuid> = source.iter().map(|(id, _)| *id).collect();
    let top: Vec<bool> = source.iter().map(|(_, top)| *top).collect();
    let new: Vec<Uuid> = source.iter().map(|_| Uuid::now_v7()).collect();
    Ok(sqlx::query_as(&format!(
        "with ids as (
           select * from unnest($1::uuid[], $2::uuid[], $3::bool[])
                    with ordinality as m(old, new, top, n)),
         t as (
           insert into label
             (id, workspace_id, team_id, name, color, description, parent_id, is_group,
              archived_at)
           select m.new, $4, $5, l.name, l.color, l.description, p.new, l.is_group, l.archived_at
             from label l
             join ids m on m.old = l.id
             left join ids p on p.old = l.parent_id and p.top
           returning *)
         select t.id, {} from t join ids on ids.new = t.id order by ids.n",
        LABEL.value()
    ))
    .bind(&old)
    .bind(&new)
    .bind(&top)
    .bind(workspace_id)
    .bind(to_team)
    .fetch_all(&mut *conn)
    .await?)
}
