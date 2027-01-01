//! Putting a team under another one, or taking it out (T20, `setTeamParent` in
//! `team-hierarchy.ts`). The conversion wizard (T23, `teams/convert.rs`) handles the involved
//! cases; this is the direct move, refused unless the team's members are already on the new
//! parent.

use std::collections::{HashMap, HashSet};

use clyra_domain::{AuditEventType, is_uuid, team_ancestors};
use serde::Deserialize;
use serde_json::{Value, json};
use sqlx::{PgConnection, PgPool};
use uuid::Uuid;

use super::sharing::{effective_states_team, label_team_ids, remap_states_by_kind};
use super::{lock_team_tree, nodes, require_team_parent};
use crate::cycles::effective_cycles_team;
use crate::models::{ISSUE, ISSUE_LABEL, LABEL, TEAM};
use crate::teams::{Patch, everyone_regroups};
use crate::{
    Action, ActionKind, CheckOptions, CommandContext, CommandError, ErrorCode, PendingAction,
    Resource, append_sync_actions, audit, authorize, groups, load_actor, team_row_groups,
};

/// Where the team goes: under `parentId`, or to the top level with `null`. The key is required.
#[derive(Debug, Clone, Default, PartialEq, Eq, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct SetParentInput {
    #[serde(default)]
    pub parent_id: Patch<String>,
}

fn parse_parent(input: &SetParentInput) -> Result<Option<Uuid>, CommandError> {
    match &input.parent_id {
        Patch::Keep => Err(CommandError::validation(
            "parentId",
            "Invalid input: expected string, received undefined",
        )),
        Patch::Set(None) => Ok(None),
        Patch::Set(Some(raw)) => Some(raw.as_str())
            .filter(|s| is_uuid(s))
            .and_then(|s| Uuid::parse_str(s).ok())
            .map(Some)
            .ok_or_else(|| CommandError::validation("parentId", "Invalid UUID")),
    }
}

/// The team's row, selected for update.
struct Placed {
    parent_id: Option<Uuid>,
    private: bool,
}

async fn lock_team(
    conn: &mut PgConnection,
    workspace_id: Uuid,
    team_id: Uuid,
) -> Result<Placed, CommandError> {
    let row: Option<(Option<Uuid>, bool)> = sqlx::query_as(
        "select parent_id, private from team
          where id = $1 and workspace_id = $2 and deleted_at is null for update",
    )
    .bind(team_id)
    .bind(workspace_id)
    .fetch_optional(&mut *conn)
    .await?;
    let (parent_id, private) = row.ok_or_else(|| CommandError::not_found("Team not found"))?;
    Ok(Placed { parent_id, private })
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

/// Refuses a parent the tree can't take, a private parent over a public team (T21), and a parent
/// some of the team's members (guests aside) aren't on, up the whole chain.
async fn check_new_parent(
    conn: &mut PgConnection,
    ctx: &CommandContext,
    workspace_id: Uuid,
    team_id: Uuid,
    team: &Placed,
    parent_id: Uuid,
) -> Result<(), CommandError> {
    let depth = ctx.capabilities.max_team_depth;
    let tree = require_team_parent(conn, workspace_id, team_id, parent_id, depth).await?;
    let name = tree
        .iter()
        .find(|t| t.id == parent_id)
        .map_or_else(String::new, |t| t.name.clone());
    let parent_private: bool = sqlx::query_scalar("select private from team where id = $1")
        .bind(parent_id)
        .fetch_one(&mut *conn)
        .await?;
    if parent_private && !team.private {
        return Err(CommandError::validation(
            "parentId",
            format!("{name} is private, so make this team private first"),
        ));
    }
    let mut chain = vec![parent_id];
    chain.extend(team_ancestors(&nodes(&tree), parent_id));
    let outside: i64 = sqlx::query_scalar(
        "select count(*) from team_member tm
           join member m on m.principal_id = tm.principal_id and m.workspace_id = $1
          where tm.team_id = $2 and m.role <> 'guest'
            and exists (
              select 1 from unnest($3::uuid[]) c(id)
               where not exists (
                 select 1 from team_member o where o.team_id = c.id and o.principal_id = tm.principal_id))",
    )
    .bind(workspace_id)
    .bind(team_id)
    .bind(&chain)
    .fetch_one(&mut *conn)
    .await?;
    if outside > 0 {
        let who = if outside == 1 {
            "1 member isn't".to_owned()
        } else {
            format!("{outside} members aren't")
        };
        return Err(CommandError::refused(
            ErrorCode::Conflict,
            format!("{who} on {name}; add them there first"),
        )
        .on("parentId"));
    }
    Ok(())
}

/// Puts a team under another one, or takes it to the top level (`None`). Whoever manages both
/// teams. A team at the top level inherits nothing, so its issues go back to its own statuses;
/// labels and open cycles of teams no longer above it stop applying to its issues. Returns the
/// team as it syncs.
pub async fn set_team_parent(
    pool: &PgPool,
    ctx: &CommandContext,
    workspace_id: Uuid,
    team_id: Uuid,
    input: &SetParentInput,
) -> Result<Value, CommandError> {
    let parent_id = parse_parent(input)?;
    let mut tx = pool.begin().await?;
    let conn = &mut *tx;
    let actor = load_actor(conn, workspace_id, &ctx.who).await?;
    let manage = |team| {
        authorize(
            &actor,
            Action::TeamManage,
            Resource::team(team),
            CheckOptions::default(),
        )
    };
    manage(team_id)?;
    if let Some(parent_id) = parent_id {
        manage(parent_id)?;
    }
    lock_team_tree(conn, workspace_id).await?;
    let team = lock_team(conn, workspace_id, team_id).await?;
    if team.parent_id == parent_id {
        return team_value(conn, team_id).await;
    }
    if let Some(parent_id) = parent_id {
        check_new_parent(conn, ctx, workspace_id, team_id, &team, parent_id).await?;
    }
    let states_before = effective_states_team(conn, team_id).await?;
    let (inherit_states, inherit_estimates, restricted): (bool, bool, bool) = sqlx::query_as(
        "update team set parent_id = $2,
                inherit_states = $2 is not null and inherit_states,
                inherit_estimates = $2 is not null and inherit_estimates,
                updated_at = now()
          where id = $1
          returning inherit_states, inherit_estimates, private and sub_access = 'restricted'",
    )
    .bind(team_id)
    .bind(parent_id)
    .fetch_one(&mut *conn)
    .await?;
    let metadata = json!({
        "teamId": team_id,
        "from": { "parentId": team.parent_id },
        "to": { "parentId": parent_id },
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
        data: Some(json!({
            "parentId": parent_id,
            "inheritStates": inherit_states,
            "inheritEstimates": inherit_estimates,
        })),
    }];
    let states_after = effective_states_team(conn, team_id).await?;
    if states_after != states_before {
        actions.extend(remap_states_by_kind(conn, team_id, states_before, states_after).await?);
    }
    actions.extend(detach_labels(conn, workspace_id, team_id).await?);
    actions.extend(leave_foreign_cycles(conn, team_id).await?);
    // A restricted sub-team follows its parent's members, so who sees it may have changed.
    if restricted {
        actions.extend(everyone_regroups(conn, workspace_id, team_id).await?);
    }
    let me = Some(ctx.who.principal_id);
    append_sync_actions(conn, workspace_id, me, &actions, ctx.client_tx_id).await?;
    let value = team_value(conn, team_id).await?;
    tx.commit().await?;
    Ok(value)
}

/// A label on one of the team's issues that belongs to a team no longer above it.
#[derive(sqlx::FromRow)]
struct ForeignLink {
    link_id: Uuid,
    issue_id: Uuid,
    label_id: Uuid,
    name: String,
    color: String,
    description: Option<String>,
}

/// After a team leaves a parent (T24): labels of teams no longer above it that its issues use
/// become team-owned copies, reusing a team label of the same name (case aside). The other
/// team's label stays as it is.
async fn detach_labels(
    conn: &mut PgConnection,
    workspace_id: Uuid,
    team_id: Uuid,
) -> Result<Vec<PendingAction>, CommandError> {
    let allowed = label_team_ids(conn, team_id).await?;
    let foreign: Vec<ForeignLink> = sqlx::query_as(
        "select il.id as link_id, il.issue_id, l.id as label_id, l.name, l.color, l.description
           from issue_label il
           join issue i on i.id = il.issue_id
           join label l on l.id = il.label_id
          where i.team_id = $1 and l.team_id is not null and l.team_id <> all($2)
          order by il.id",
    )
    .bind(team_id)
    .bind(&allowed)
    .fetch_all(&mut *conn)
    .await?;
    if foreign.is_empty() {
        return Ok(Vec::new());
    }
    let team = vec![groups::team(team_id)];
    let mut actions = Vec::new();
    let copies = label_copies(conn, workspace_id, team_id, &foreign, &mut actions).await?;
    let linked: Vec<(Uuid, Uuid)> = sqlx::query_as(
        "select il.issue_id, il.label_id from issue_label il
           join issue i on i.id = il.issue_id where i.team_id = $1",
    )
    .bind(team_id)
    .fetch_all(&mut *conn)
    .await?;
    let mut have: HashSet<(Uuid, Uuid)> = linked.into_iter().collect();
    for l in &foreign {
        sqlx::query("delete from issue_label where id = $1")
            .bind(l.link_id)
            .execute(&mut *conn)
            .await?;
        actions.push(PendingAction {
            model: ISSUE_LABEL.name,
            model_id: l.link_id,
            action: ActionKind::Delete,
            groups: team.clone(),
            data: None,
        });
        let Some(to) = copies.get(&l.label_id).copied() else {
            continue;
        };
        if !have.insert((l.issue_id, to)) {
            continue;
        }
        let id = Uuid::now_v7();
        sqlx::query(
            "insert into issue_label (id, workspace_id, issue_id, label_id) values ($1, $2, $3, $4)",
        )
        .bind(id)
        .bind(workspace_id)
        .bind(l.issue_id)
        .bind(to)
        .execute(&mut *conn)
        .await?;
        actions.push(PendingAction {
            model: ISSUE_LABEL.name,
            model_id: id,
            action: ActionKind::Insert,
            groups: team.clone(),
            data: Some(json!({
                "id": id,
                "workspaceId": workspace_id,
                "issueId": l.issue_id,
                "labelId": to,
            })),
        });
    }
    Ok(actions)
}

/// The team's own label each foreign label becomes: one of the same name (case aside), or a new
/// copy, whose insert joins `actions`.
async fn label_copies(
    conn: &mut PgConnection,
    workspace_id: Uuid,
    team_id: Uuid,
    foreign: &[ForeignLink],
    actions: &mut Vec<PendingAction>,
) -> Result<HashMap<Uuid, Uuid>, CommandError> {
    let own: Vec<(Uuid, String)> = sqlx::query_as(
        "select id, name from label where team_id = $1 and not is_group order by created_at, id",
    )
    .bind(team_id)
    .fetch_all(&mut *conn)
    .await?;
    let mut by_name: HashMap<String, Uuid> = HashMap::new();
    for (id, name) in own {
        by_name.entry(name.to_lowercase()).or_insert(id);
    }
    let mut copies: HashMap<Uuid, Uuid> = HashMap::new();
    for l in foreign {
        if copies.contains_key(&l.label_id) {
            continue;
        }
        if let Some(same) = by_name.get(&l.name.to_lowercase()) {
            copies.insert(l.label_id, *same);
            continue;
        }
        let id = Uuid::now_v7();
        let copy: Value = sqlx::query_scalar(&format!(
            "with t as (
               insert into label (id, workspace_id, team_id, name, color, description)
               values ($1, $2, $3, $4, $5, $6) returning *)
             select {} from t",
            LABEL.value()
        ))
        .bind(id)
        .bind(workspace_id)
        .bind(team_id)
        .bind(&l.name)
        .bind(&l.color)
        .bind(&l.description)
        .fetch_one(&mut *conn)
        .await?;
        by_name.insert(l.name.to_lowercase(), id);
        copies.insert(l.label_id, id);
        actions.push(PendingAction {
            model: LABEL.name,
            model_id: id,
            action: ActionKind::Insert,
            groups: vec![groups::team(team_id)],
            data: Some(copy),
        });
    }
    Ok(copies)
}

/// The team's issues leave open cycles that aren't on the schedule it follows now. Completed
/// cycles keep their history.
async fn leave_foreign_cycles(
    conn: &mut PgConnection,
    team_id: Uuid,
) -> Result<Vec<PendingAction>, CommandError> {
    let schedule = effective_cycles_team(conn, team_id).await?;
    let stranded: Vec<Uuid> = sqlx::query_scalar(
        "update issue set cycle_id = null, updated_at = now()
          where team_id = $1
            and cycle_id in (select id from cycle where team_id <> $2 and completed_at is null)
          returning id",
    )
    .bind(team_id)
    .bind(schedule)
    .fetch_all(&mut *conn)
    .await?;
    Ok(stranded
        .into_iter()
        .map(|id| PendingAction {
            model: ISSUE.name,
            model_id: id,
            action: ActionKind::Update,
            groups: vec![groups::team(team_id)],
            data: Some(json!({ "cycleId": null })),
        })
        .collect())
}
