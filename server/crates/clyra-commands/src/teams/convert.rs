//! Converting a team into a sub-team (T23; `team-convert.ts` in `packages/commands`). The wizard
//! first asks for a plan (a dry run that changes nothing) and shows the conflicts, then applies
//! the person's choices in one transaction: members onto the parent, statuses mapped to the
//! parent's, clashing labels merged or renamed, and open cycles folded into the parent's schedule.

use std::collections::BTreeMap;

use clyra_domain::{AuditEventType, is_uuid, js_slice, team_ancestors};
use jiff::Timestamp;
use serde::{Deserialize, Serialize};
use serde_json::{Value, json};
use sqlx::{PgConnection, PgPool};
use uuid::Uuid;

use super::insert_team_member;
use crate::cycles::{fold_team_cycles, open_cycle};
use crate::models::{ISSUE, ISSUE_LABEL, LABEL, TEAM};
use crate::team_hierarchy::{lock_team_tree, nodes, require_team_parent, team_nodes};
use crate::{
    Action, ActionKind, Actor, CheckOptions, CommandContext, CommandError, ErrorCode,
    PendingAction, Resource, append_sync_actions, audit, authorize, groups, load_actor,
    team_row_groups,
};

/// The parent team as the wizard shows it.
#[derive(Debug, Clone, PartialEq, Eq, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct PlanParent {
    pub id: Uuid,
    pub name: String,
    pub private: bool,
    pub cycles_enabled: bool,
}

/// A team member who isn't on the parent (or a team above it) yet.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, sqlx::FromRow)]
#[serde(rename_all = "camelCase")]
pub struct MissingMember {
    pub principal_id: Uuid,
    pub name: String,
}

/// One of the team's own statuses, with the parent status its issues would go to by default.
#[derive(Debug, Clone, PartialEq, Eq, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct PlanState {
    pub id: Uuid,
    pub name: String,
    #[serde(rename = "type")]
    pub kind: String,
    pub issue_count: i64,
    /// Empty when the parent has no statuses.
    pub suggested_id: String,
}

/// One of the parent's statuses.
#[derive(Debug, Clone, PartialEq, Eq, Serialize)]
pub struct ParentState {
    pub id: Uuid,
    pub name: String,
    #[serde(rename = "type")]
    pub kind: String,
}

/// A team label with the same name as one of the parent's.
#[derive(Debug, Clone, PartialEq, Eq, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct ClashingLabel {
    pub id: Uuid,
    pub name: String,
    pub parent_label_id: Uuid,
    pub issue_count: i64,
}

/// A cycle, as the wizard names it.
#[derive(Debug, Clone, PartialEq, Eq, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct PlanCycle {
    pub id: Uuid,
    pub number: i32,
    pub name: Option<String>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub issue_count: Option<i64>,
}

/// The team's open cycles that close or go, and the parent cycle their unfinished work joins.
#[derive(Debug, Clone, PartialEq, Eq, Serialize)]
pub struct PlanCycles {
    pub open: Vec<PlanCycle>,
    pub target: Option<PlanCycle>,
}

/// What converting would change, and what stands in the way (`SubTeamPlan`).
#[derive(Debug, Clone, PartialEq, Eq, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct SubTeamPlan {
    pub parent: PlanParent,
    /// Problems no choice in the wizard fixes; converting is refused while there are any.
    pub blockers: Vec<String>,
    pub missing_members: Vec<MissingMember>,
    pub states: Vec<PlanState>,
    pub parent_states: Vec<ParentState>,
    pub labels: Vec<ClashingLabel>,
    /// Only when the parent runs cycles.
    pub cycles: Option<PlanCycles>,
}

/// The person's choices.
#[derive(Debug, Clone, Default, PartialEq, Eq, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct ConvertInput {
    pub parent_id: String,
    pub inherit_states: bool,
    /// Own state id → parent state id, when inheriting. Unlisted states map by kind.
    #[serde(default)]
    pub state_map: BTreeMap<String, String>,
    /// Team label id → `merge` into the parent's label of that name, or `rename` to keep both.
    #[serde(default)]
    pub labels: BTreeMap<String, String>,
    /// Put team members who aren't on the parent onto it.
    #[serde(default)]
    pub add_members: bool,
}

/// What the conversion did.
#[derive(Debug, Clone, PartialEq, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct Converted {
    pub team: Value,
    pub members_added: usize,
    pub issues_remapped: usize,
    pub labels_merged: usize,
    pub cycles_folded: usize,
}

/// The checked choices: the parent, state mapping and label choices (merge: true) by id.
struct Choice {
    parent_id: Uuid,
    state_map: BTreeMap<Uuid, Uuid>,
    merge: BTreeMap<Uuid, bool>,
}

fn uuid_at(raw: &str, field: &str) -> Result<Uuid, CommandError> {
    Some(raw)
        .filter(|s| is_uuid(s))
        .and_then(|s| Uuid::parse_str(s).ok())
        .ok_or_else(|| CommandError::validation(field, "Invalid UUID"))
}

fn key_at(raw: &str, field: &str) -> Result<Uuid, CommandError> {
    Some(raw)
        .filter(|s| is_uuid(s))
        .and_then(|s| Uuid::parse_str(s).ok())
        .ok_or_else(|| CommandError::validation(format!("{field}.{raw}"), "Invalid key in record"))
}

/// The choices as Zod checks them, field by field in the schema's order.
fn validate(input: &ConvertInput) -> Result<Choice, CommandError> {
    let parent_id = uuid_at(&input.parent_id, "parentId")?;
    let mut state_map = BTreeMap::new();
    for (from, to) in &input.state_map {
        let key = key_at(from, "stateMap")?;
        state_map.insert(key, uuid_at(to, &format!("stateMap.{from}"))?);
    }
    let mut merge = BTreeMap::new();
    for (label, how) in &input.labels {
        let key = key_at(label, "labels")?;
        let merged = match how.as_str() {
            "merge" => true,
            "rename" => false,
            _ => {
                return Err(CommandError::validation(
                    format!("labels.{label}"),
                    "Invalid option: expected one of \"merge\"|\"rename\"",
                ));
            }
        };
        merge.insert(key, merged);
    }
    Ok(Choice {
        parent_id,
        state_map,
        merge,
    })
}

/// The parent state an own state maps to by default: the first of the same kind, else the first
/// unstarted one, else the first.
fn suggest<'a>(kind: &str, parent_states: &'a [ParentState]) -> Option<&'a ParentState> {
    parent_states
        .iter()
        .find(|s| s.kind == kind)
        .or_else(|| parent_states.iter().find(|s| s.kind == "unstarted"))
        .or_else(|| parent_states.first())
}

async fn states_of(
    conn: &mut PgConnection,
    team_id: Uuid,
) -> Result<Vec<ParentState>, CommandError> {
    let rows: Vec<(Uuid, String, String)> = sqlx::query_as(
        "select id, name, type::text from workflow_state where team_id = $1 order by position, id",
    )
    .bind(team_id)
    .fetch_all(&mut *conn)
    .await?;
    Ok(rows
        .into_iter()
        .map(|(id, name, kind)| ParentState { id, name, kind })
        .collect())
}

/// Team members (not guests) who aren't on the parent and every team above it.
async fn missing_members(
    conn: &mut PgConnection,
    workspace_id: Uuid,
    team_id: Uuid,
    chain: &[Uuid],
) -> Result<Vec<MissingMember>, CommandError> {
    let members: Vec<MissingMember> = sqlx::query_as(
        "select m.principal_id, coalesce(u.name, 'Unknown') as name
           from team_member m
           join member w on w.principal_id = m.principal_id and w.workspace_id = $1
           left join \"user\" u on u.id = m.principal_id
          where m.team_id = $2 and w.role <> 'guest'
            and (select count(distinct c.team_id) from team_member c
                  where c.principal_id = m.principal_id and c.team_id = any($3)) < cardinality($3)
          order by name, m.principal_id",
    )
    .bind(workspace_id)
    .bind(team_id)
    .bind(chain)
    .fetch_all(&mut *conn)
    .await?;
    Ok(members)
}

async fn plan_states(
    conn: &mut PgConnection,
    team_id: Uuid,
    parent_states: &[ParentState],
) -> Result<Vec<PlanState>, CommandError> {
    let own: Vec<(Uuid, String, String, i64)> = sqlx::query_as(
        "select s.id, s.name, s.type::text,
                (select count(*) from issue i where i.state_id = s.id and i.team_id = $1
                    and i.deleted_at is null)
           from workflow_state s where s.team_id = $1 order by s.position, s.id",
    )
    .bind(team_id)
    .fetch_all(&mut *conn)
    .await?;
    Ok(own
        .into_iter()
        .map(|(id, name, kind, issue_count)| PlanState {
            suggested_id: suggest(&kind, parent_states)
                .map(|s| s.id.to_string())
                .unwrap_or_default(),
            id,
            name,
            kind,
            issue_count,
        })
        .collect())
}

/// Team labels that share a name with one of the parent's, ignoring case (labels are offered
/// from both once the team is under it).
async fn clashing_labels(
    conn: &mut PgConnection,
    team_id: Uuid,
    parent_id: Uuid,
) -> Result<Vec<ClashingLabel>, CommandError> {
    let labels = |team| {
        sqlx::query_as::<_, (Uuid, String)>(
            "select id, name from label where team_id = $1 and not is_group order by name, id",
        )
        .bind(team)
    };
    let mine = labels(team_id).fetch_all(&mut *conn).await?;
    let theirs = labels(parent_id).fetch_all(&mut *conn).await?;
    let mut out = Vec::new();
    for (id, name) in mine {
        let Some((twin, _)) = theirs
            .iter()
            .find(|(_, n)| n.to_lowercase() == name.to_lowercase())
        else {
            continue;
        };
        let issue_count: i64 =
            sqlx::query_scalar("select count(*) from issue_label where label_id = $1")
                .bind(id)
                .fetch_one(&mut *conn)
                .await?;
        out.push(ClashingLabel {
            id,
            name,
            parent_label_id: *twin,
            issue_count,
        });
    }
    Ok(out)
}

/// The team's open cycles and the parent cycle their work would join.
async fn plan_cycles(
    conn: &mut PgConnection,
    team_id: Uuid,
    parent_id: Uuid,
) -> Result<PlanCycles, CommandError> {
    let open: Vec<(Uuid, i32, Option<String>, i64)> = sqlx::query_as(
        "select c.id, c.number, c.name,
                (select count(*) from issue i where i.cycle_id = c.id and i.deleted_at is null)
           from cycle c where c.team_id = $1 and c.completed_at is null order by c.starts_on",
    )
    .bind(team_id)
    .fetch_all(&mut *conn)
    .await?;
    let target = match open_cycle(conn, parent_id, Timestamp::now()).await? {
        Some(id) => {
            let (number, name): (i32, Option<String>) =
                sqlx::query_as("select number, name from cycle where id = $1")
                    .bind(id)
                    .fetch_one(&mut *conn)
                    .await?;
            Some(PlanCycle {
                id,
                number,
                name,
                issue_count: None,
            })
        }
        None => None,
    };
    Ok(PlanCycles {
        open: open
            .into_iter()
            .map(|(id, number, name, n)| PlanCycle {
                id,
                number,
                name,
                issue_count: Some(n),
            })
            .collect(),
        target,
    })
}

/// Why the team can't go under the parent at all: already there, a parent the tree refuses, or
/// a private parent over a public team.
async fn blockers(
    conn: &mut PgConnection,
    ctx: &CommandContext,
    workspace_id: Uuid,
    team: (Uuid, &str, Option<Uuid>, bool),
    parent: &PlanParent,
) -> Result<Vec<String>, CommandError> {
    let (team_id, name, current_parent, private) = team;
    let mut out = Vec::new();
    if current_parent == Some(parent.id) {
        out.push(format!("{name} is already under {}", parent.name));
    }
    let depth = ctx.capabilities.max_team_depth;
    match require_team_parent(conn, workspace_id, team_id, parent.id, depth).await {
        Ok(_) => {}
        Err(CommandError::Refused { message, .. }) => out.push(message),
        Err(e) => return Err(e),
    }
    if parent.private && !private {
        out.push(format!(
            "{} is private: make {name} private first (Access settings)",
            parent.name
        ));
    }
    Ok(out)
}

async fn build_plan(
    conn: &mut PgConnection,
    ctx: &CommandContext,
    actor: &Actor,
    workspace_id: Uuid,
    team_id: Uuid,
    parent_id: Uuid,
) -> Result<SubTeamPlan, CommandError> {
    let manage = |team| {
        authorize(
            actor,
            Action::TeamManage,
            Resource::team(team),
            CheckOptions::default(),
        )
    };
    manage(team_id)?;
    manage(parent_id)?;
    let team: Option<(String, Option<Uuid>, bool)> = sqlx::query_as(
        "select name, parent_id, private from team
          where id = $1 and workspace_id = $2 and deleted_at is null",
    )
    .bind(team_id)
    .bind(workspace_id)
    .fetch_optional(&mut *conn)
    .await?;
    let (name, current_parent, private) =
        team.ok_or_else(|| CommandError::not_found("Team not found"))?;
    let parent: Option<(String, bool, bool)> =
        sqlx::query_as("select name, private, cycles_enabled from team where id = $1")
            .bind(parent_id)
            .fetch_optional(&mut *conn)
            .await?;
    let (parent_name, parent_private, cycles_enabled) =
        parent.ok_or_else(|| CommandError::not_found("Parent team not found").on("parentId"))?;
    let parent = PlanParent {
        id: parent_id,
        name: parent_name,
        private: parent_private,
        cycles_enabled,
    };
    let team = (team_id, name.as_str(), current_parent, private);
    let blockers = blockers(conn, ctx, workspace_id, team, &parent).await?;
    let tree = team_nodes(conn, workspace_id).await?;
    let chain: Vec<Uuid> = std::iter::once(parent_id)
        .chain(team_ancestors(&nodes(&tree), parent_id))
        .collect();
    let missing_members = missing_members(conn, workspace_id, team_id, &chain).await?;
    let parent_states = states_of(conn, parent_id).await?;
    let states = plan_states(conn, team_id, &parent_states).await?;
    let labels = clashing_labels(conn, team_id, parent_id).await?;
    let cycles = if cycles_enabled {
        Some(plan_cycles(conn, team_id, parent_id).await?)
    } else {
        None
    };
    Ok(SubTeamPlan {
        parent,
        blockers,
        missing_members,
        states,
        parent_states,
        labels,
        cycles,
    })
}

/// The dry run: what converting would change, and what stands in the way. Changes nothing.
pub async fn plan_sub_team_conversion(
    pool: &PgPool,
    ctx: &CommandContext,
    workspace_id: Uuid,
    team_id: Uuid,
    parent_id: Uuid,
) -> Result<SubTeamPlan, CommandError> {
    let mut tx = pool.begin().await?;
    let conn = &mut *tx;
    let actor = load_actor(conn, workspace_id, &ctx.who).await?;
    let plan = build_plan(conn, ctx, &actor, workspace_id, team_id, parent_id).await?;
    tx.rollback().await?;
    Ok(plan)
}

/// Moves each own state's issues to the chosen parent state (or the suggested one).
async fn remap_states(
    conn: &mut PgConnection,
    team_id: Uuid,
    plan: &SubTeamPlan,
    choice: &Choice,
    actions: &mut Vec<PendingAction>,
) -> Result<usize, CommandError> {
    let mut remapped = 0;
    for s in &plan.states {
        let to = choice
            .state_map
            .get(&s.id)
            .copied()
            .or_else(|| s.suggested_id.parse().ok())
            .filter(|to| plan.parent_states.iter().any(|p| p.id == *to))
            .ok_or_else(|| {
                CommandError::refused(
                    ErrorCode::Validation,
                    format!("Pick a {} status for {}", plan.parent.name, s.name),
                )
            })?;
        let moved: Vec<Uuid> = sqlx::query_scalar(
            "update issue set state_id = $3, updated_at = now()
              where team_id = $1 and state_id = $2 returning id",
        )
        .bind(team_id)
        .bind(s.id)
        .bind(to)
        .fetch_all(&mut *conn)
        .await?;
        remapped += moved.len();
        actions.extend(moved.into_iter().map(|id| PendingAction {
            model: ISSUE.name,
            model_id: id,
            action: ActionKind::Update,
            groups: vec![groups::team(team_id)],
            data: Some(json!({ "stateId": to })),
        }));
    }
    Ok(remapped)
}

/// Moves a label's issues onto another label and deletes it.
async fn merge_label_into(
    conn: &mut PgConnection,
    workspace_id: Uuid,
    from: Uuid,
    to: Uuid,
    team_id: Uuid,
) -> Result<Vec<PendingAction>, CommandError> {
    let links: Vec<(Uuid, Uuid)> =
        sqlx::query_as("delete from issue_label where label_id = $1 returning id, issue_id")
            .bind(from)
            .fetch_all(&mut *conn)
            .await?;
    let issue_ids: Vec<Uuid> = links.iter().map(|(_, issue)| *issue).collect();
    let has: Vec<Uuid> = sqlx::query_scalar(
        "select issue_id from issue_label where label_id = $1 and issue_id = any($2)",
    )
    .bind(to)
    .bind(&issue_ids)
    .fetch_all(&mut *conn)
    .await?;
    let team = vec![groups::team(team_id)];
    let mut actions: Vec<PendingAction> = links
        .iter()
        .map(|(id, _)| PendingAction {
            model: ISSUE_LABEL.name,
            model_id: *id,
            action: ActionKind::Delete,
            groups: team.clone(),
            data: None,
        })
        .collect();
    for issue_id in issue_ids.into_iter().filter(|i| !has.contains(i)) {
        let id = Uuid::now_v7();
        sqlx::query(
            "insert into issue_label (id, workspace_id, issue_id, label_id) values ($1, $2, $3, $4)",
        )
        .bind(id)
        .bind(workspace_id)
        .bind(issue_id)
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
                "issueId": issue_id,
                "labelId": to,
            })),
        });
    }
    sqlx::query("delete from label where id = $1")
        .bind(from)
        .execute(&mut *conn)
        .await?;
    actions.push(PendingAction {
        model: LABEL.name,
        model_id: from,
        action: ActionKind::Delete,
        groups: team,
        data: None,
    });
    Ok(actions)
}

/// Merges or renames each clashing label (rename unless the person chose merge): a kept one is
/// renamed with the team's key, so both stay apart.
async fn settle_labels(
    conn: &mut PgConnection,
    workspace_id: Uuid,
    team_id: Uuid,
    key: &str,
    plan: &SubTeamPlan,
    choice: &Choice,
    actions: &mut Vec<PendingAction>,
) -> Result<(), CommandError> {
    for l in &plan.labels {
        if choice.merge.get(&l.id).copied().unwrap_or(false) {
            let merged = merge_label_into(conn, workspace_id, l.id, l.parent_label_id, team_id);
            actions.extend(merged.await?);
            continue;
        }
        let renamed = format!("{} ({key})", l.name);
        let name = js_slice(&renamed, 48);
        sqlx::query("update label set name = $2 where id = $1")
            .bind(l.id)
            .bind(name)
            .execute(&mut *conn)
            .await?;
        actions.push(PendingAction {
            model: LABEL.name,
            model_id: l.id,
            action: ActionKind::Update,
            groups: vec![groups::team(team_id)],
            data: Some(json!({ "name": name })),
        });
    }
    Ok(())
}

/// Puts each missing member on every team from the top of the parent's chain down to it.
async fn add_missing_members(
    conn: &mut PgConnection,
    ctx: &CommandContext,
    actor: &Actor,
    workspace_id: Uuid,
    plan: &SubTeamPlan,
) -> Result<(), CommandError> {
    if plan.missing_members.is_empty() {
        return Ok(());
    }
    let parent_id = plan.parent.id;
    authorize(
        actor,
        Action::TeamMembers,
        Resource::team(parent_id),
        CheckOptions::default(),
    )?;
    let tree = team_nodes(conn, workspace_id).await?;
    let mut chain = team_ancestors(&nodes(&tree), parent_id);
    chain.reverse();
    chain.push(parent_id);
    for m in &plan.missing_members {
        for team in &chain {
            insert_team_member(conn, ctx, workspace_id, *team, m.principal_id).await?;
        }
    }
    Ok(())
}

/// Applies the conversion with the person's choices, all or nothing. Whoever manages both teams;
/// adding members also needs the right to manage the parent's members.
pub async fn convert_to_sub_team(
    pool: &PgPool,
    ctx: &CommandContext,
    workspace_id: Uuid,
    team_id: Uuid,
    input: &ConvertInput,
) -> Result<Converted, CommandError> {
    let choice = validate(input)?;
    let mut tx = pool.begin().await?;
    let conn = &mut *tx;
    let actor = load_actor(conn, workspace_id, &ctx.who).await?;
    lock_team_tree(conn, workspace_id).await?;
    sqlx::query("select 1 from team where id = $1 for update")
        .bind(team_id)
        .execute(&mut *conn)
        .await?;
    let plan = build_plan(conn, ctx, &actor, workspace_id, team_id, choice.parent_id).await?;
    if let Some(first) = plan.blockers.first() {
        return Err(CommandError::conflict(first.clone()));
    }
    if !plan.missing_members.is_empty() && !input.add_members {
        return Err(CommandError::conflict(format!(
            "{} member(s) aren't on {}",
            plan.missing_members.len(),
            plan.parent.name
        ))
        .on("addMembers"));
    }
    add_missing_members(conn, ctx, &actor, workspace_id, &plan).await?;
    let mut actions = Vec::new();
    let key: String = sqlx::query_scalar(
        "update team set parent_id = $2, inherit_states = $3, updated_at = now()
          where id = $1 returning key",
    )
    .bind(team_id)
    .bind(choice.parent_id)
    .bind(input.inherit_states)
    .fetch_one(&mut *conn)
    .await?;
    actions.push(PendingAction {
        model: TEAM.name,
        model_id: team_id,
        action: ActionKind::Update,
        groups: team_row_groups(team_id),
        data: Some(json!({ "parentId": choice.parent_id, "inheritStates": input.inherit_states })),
    });
    let issues_remapped = if input.inherit_states {
        remap_states(conn, team_id, &plan, &choice, &mut actions).await?
    } else {
        0
    };
    settle_labels(
        conn,
        workspace_id,
        team_id,
        &key,
        &plan,
        &choice,
        &mut actions,
    )
    .await?;
    let cycles_folded = match &plan.cycles {
        Some(cycles) => {
            let to = cycles.target.as_ref().map(|t| t.id);
            let me = Some(ctx.who.principal_id);
            fold_team_cycles(conn, team_id, to, me, &mut actions, Timestamp::now()).await?
        }
        None => 0,
    };
    let metadata = json!({
        "teamId": team_id,
        "from": { "parentId": null },
        "to": { "parentId": choice.parent_id, "inheritStates": input.inherit_states },
    });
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
    let team: Value = sqlx::query_scalar(&format!(
        "select {} from team t where t.id = $1",
        TEAM.value()
    ))
    .bind(team_id)
    .fetch_one(&mut *conn)
    .await?;
    tx.commit().await?;
    let labels_merged = plan
        .labels
        .iter()
        .filter(|l| choice.merge.get(&l.id).copied().unwrap_or(false))
        .count();
    Ok(Converted {
        team,
        members_added: plan.missing_members.len(),
        issues_remapped,
        labels_merged,
        cycles_folded,
    })
}
