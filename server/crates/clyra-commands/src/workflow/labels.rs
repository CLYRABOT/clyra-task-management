//! Labels (`labels.ts` in `packages/commands`): workspace labels every team may use and a team's
//! own, label groups one level deep, archiving, merging, turning a label into a group, and how
//! much each is used. Putting labels on issues belongs to the issue commands (R3.3).

use std::collections::HashSet;

use clyra_domain::{MAX_LABEL_MERGE, hex_color, label_description, label_name, too_many_items};
use serde::{Deserialize, Serialize};
use serde_json::{Map, Value, json};
use sqlx::{PgConnection, PgPool};
use uuid::Uuid;

use super::states::uuid_at;
use crate::models::{ISSUE_LABEL, LABEL, iso};
use crate::teams::Patch;
use crate::{
    Action, ActionKind, Actor, CheckOptions, CommandContext, CommandError, ErrorCode,
    PendingAction, Resource, append_sync_actions, authorize, groups, is_unique_violation_of,
    load_actor,
};

/// Where a label's changes sync: its team, or the whole workspace for a workspace label.
fn label_groups(workspace_id: Uuid, team_id: Option<Uuid>) -> Vec<String> {
    vec![team_id.map_or_else(|| groups::workspace(workspace_id), groups::team)]
}

fn manage(actor: &Actor, team_id: Option<Uuid>) -> Result<(), CommandError> {
    let resource = team_id.map_or_else(Resource::workspace, Resource::team);
    authorize(
        actor,
        Action::LabelManage,
        resource,
        CheckOptions::default(),
    )
}

/// Two labels of one scope (a team, or the workspace) can't share a name, case aside.
fn name_taken(e: CommandError) -> CommandError {
    if is_unique_violation_of(&e, None) {
        CommandError::conflict("A label with this name exists").on("name")
    } else {
        e
    }
}

async fn label_value(conn: &mut PgConnection, label_id: Uuid) -> Result<Value, CommandError> {
    Ok(sqlx::query_scalar(&format!(
        "select {} from label t where t.id = $1",
        LABEL.value()
    ))
    .bind(label_id)
    .fetch_one(&mut *conn)
    .await?)
}

/// A label as the rules about it need it, locked for the rest of the transaction.
#[derive(Debug, Clone, sqlx::FromRow)]
struct Locked {
    id: Uuid,
    team_id: Option<Uuid>,
    name: String,
    parent_id: Option<Uuid>,
    is_group: bool,
    archived: bool,
}

const LOCKED: &str = "id, team_id, name, parent_id, is_group, archived_at is not null as archived";

async fn lock_label(
    conn: &mut PgConnection,
    workspace_id: Uuid,
    label_id: Uuid,
) -> Result<Locked, CommandError> {
    sqlx::query_as(&format!(
        "select {LOCKED} from label where id = $1 and workspace_id = $2 for update"
    ))
    .bind(label_id)
    .bind(workspace_id)
    .fetch_optional(&mut *conn)
    .await?
    .ok_or_else(|| CommandError::not_found("Label not found"))
}

/// A label may join a group only if the group is a group of the same scope (team or workspace)
/// and not archived, and the label isn't a group itself: groups are one level deep.
async fn check_parent(
    conn: &mut PgConnection,
    workspace_id: Uuid,
    label: (Option<Uuid>, Option<Uuid>, bool),
    parent_id: Option<Uuid>,
) -> Result<(), CommandError> {
    let Some(parent_id) = parent_id else {
        return Ok(());
    };
    let (id, team_id, is_group) = label;
    let bad = |m: &str| CommandError::validation("parentId", m);
    if is_group {
        return Err(bad("A label group can't go inside another group"));
    }
    if id == Some(parent_id) {
        return Err(bad("A label can't be its own group"));
    }
    let parent: Option<(bool, Option<Uuid>, bool)> = sqlx::query_as(
        "select is_group, team_id, archived_at is not null from label
          where id = $1 and workspace_id = $2",
    )
    .bind(parent_id)
    .bind(workspace_id)
    .fetch_optional(&mut *conn)
    .await?;
    match parent {
        Some((true, _, true)) => Err(bad("This group is archived: restore it first")),
        Some((true, parent_team, false)) if parent_team != team_id => {
            Err(bad("The group must belong to the same team as the label"))
        }
        Some((true, _, false)) => Ok(()),
        _ => Err(bad("Pick a label group")),
    }
}

fn optional_uuid(raw: Option<&str>, field: &str) -> Result<Option<Uuid>, CommandError> {
    raw.map(|s| uuid_at(s, field)).transpose()
}

/// A new label, with the id the client chose.
#[derive(Debug, Clone, Default, PartialEq, Eq, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct LabelInput {
    pub id: String,
    /// `null` for a workspace label, available to every team. The key is required.
    #[serde(default)]
    pub team_id: Patch<String>,
    pub name: String,
    pub color: String,
    pub description: Option<String>,
    /// The label group it goes in.
    pub parent_id: Option<String>,
    /// A group holds labels and isn't applied to issues itself.
    pub is_group: Option<bool>,
}

struct NewLabel {
    id: Uuid,
    team_id: Option<Uuid>,
    name: String,
    color: String,
    description: Option<String>,
    parent_id: Option<Uuid>,
    is_group: bool,
}

fn validate_new(input: &LabelInput) -> Result<NewLabel, CommandError> {
    let id = uuid_at(&input.id, "id")?;
    let team_id = match &input.team_id {
        Patch::Keep => {
            return Err(CommandError::validation(
                "teamId",
                "Invalid input: expected string, received undefined",
            ));
        }
        Patch::Set(raw) => optional_uuid(raw.as_deref(), "teamId")?,
    };
    let name = label_name(&input.name).map_err(|m| CommandError::validation("name", m))?;
    let color = hex_color(&input.color).map_err(|m| CommandError::validation("color", m))?;
    let description = label_description(input.description.as_deref())
        .map_err(|m| CommandError::validation("description", m))?;
    let parent_id = optional_uuid(input.parent_id.as_deref(), "parentId")?;
    Ok(NewLabel {
        id,
        team_id,
        name,
        color: color.to_lowercase(),
        description,
        parent_id,
        is_group: input.is_group.unwrap_or(false),
    })
}

/// Adds a label. A workspace label is for admins; a team label for whoever manages the team's
/// workflow. Returns the label as it syncs.
pub async fn create_label(
    pool: &PgPool,
    ctx: &CommandContext,
    workspace_id: Uuid,
    input: &LabelInput,
) -> Result<Value, CommandError> {
    let label = validate_new(input)?;
    create(pool, ctx, workspace_id, &label)
        .await
        .map_err(name_taken)
}

async fn create(
    pool: &PgPool,
    ctx: &CommandContext,
    workspace_id: Uuid,
    label: &NewLabel,
) -> Result<Value, CommandError> {
    let mut tx = pool.begin().await?;
    let conn = &mut *tx;
    let actor = load_actor(conn, workspace_id, &ctx.who).await?;
    manage(&actor, label.team_id)?;
    let scope = (None, label.team_id, label.is_group);
    check_parent(conn, workspace_id, scope, label.parent_id).await?;
    sqlx::query(
        "insert into label
           (id, workspace_id, team_id, name, color, description, parent_id, is_group)
         values ($1, $2, $3, $4, $5, $6, $7, $8)",
    )
    .bind(label.id)
    .bind(workspace_id)
    .bind(label.team_id)
    .bind(&label.name)
    .bind(&label.color)
    .bind(&label.description)
    .bind(label.parent_id)
    .bind(label.is_group)
    .execute(&mut *conn)
    .await?;
    let value = label_value(conn, label.id).await?;
    let action = PendingAction {
        model: LABEL.name,
        model_id: label.id,
        action: ActionKind::Insert,
        groups: label_groups(workspace_id, label.team_id),
        data: Some(value.clone()),
    };
    let me = Some(ctx.who.principal_id);
    append_sync_actions(conn, workspace_id, me, &[action], ctx.client_tx_id).await?;
    tx.commit().await?;
    Ok(value)
}

/// A change to a label: a field left out keeps its value.
#[derive(Debug, Clone, Default, PartialEq, Eq, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct LabelPatch {
    pub name: Option<String>,
    pub color: Option<String>,
    #[serde(default)]
    pub description: Patch<String>,
    /// `null` takes the label out of its group.
    #[serde(default)]
    pub parent_id: Patch<String>,
}

/// Renames, recolors, describes or regroups a label. Returns the label as it syncs.
pub async fn update_label(
    pool: &PgPool,
    ctx: &CommandContext,
    workspace_id: Uuid,
    label_id: Uuid,
    patch: &LabelPatch,
) -> Result<Value, CommandError> {
    let mut set = Map::new();
    if let Some(name) = &patch.name {
        let name = label_name(name).map_err(|m| CommandError::validation("name", m))?;
        set.insert("name".into(), json!(name));
    }
    if let Some(color) = &patch.color {
        let color = hex_color(color).map_err(|m| CommandError::validation("color", m))?;
        set.insert("color".into(), json!(color.to_lowercase()));
    }
    if let Patch::Set(description) = &patch.description {
        let description = label_description(description.as_deref())
            .map_err(|m| CommandError::validation("description", m))?;
        set.insert("description".into(), json!(description));
    }
    let parent = match &patch.parent_id {
        Patch::Keep => Patch::Keep,
        Patch::Set(raw) => Patch::Set(optional_uuid(raw.as_deref(), "parentId")?),
    };
    if let Patch::Set(parent) = parent {
        set.insert("parentId".into(), json!(parent));
    }
    update(pool, ctx, workspace_id, label_id, parent, set)
        .await
        .map_err(name_taken)
}

async fn update(
    pool: &PgPool,
    ctx: &CommandContext,
    workspace_id: Uuid,
    label_id: Uuid,
    parent: Patch<Uuid>,
    set: Map<String, Value>,
) -> Result<Value, CommandError> {
    let mut tx = pool.begin().await?;
    let conn = &mut *tx;
    let actor = load_actor(conn, workspace_id, &ctx.who).await?;
    let label = lock_label(conn, workspace_id, label_id).await?;
    manage(&actor, label.team_id)?;
    if let Patch::Set(parent) = parent {
        let scope = (Some(label.id), label.team_id, label.is_group);
        check_parent(conn, workspace_id, scope, parent).await?;
    }
    if set.is_empty() {
        return label_value(conn, label_id).await;
    }
    let text = |k: &str| set.get(k).and_then(Value::as_str).map(str::to_owned);
    sqlx::query(
        "update label set name = coalesce($2, name), color = coalesce($3, color),
                description = case when $4 then $5 else description end,
                parent_id = case when $6 then $7 else parent_id end
          where id = $1",
    )
    .bind(label_id)
    .bind(text("name"))
    .bind(text("color"))
    .bind(set.contains_key("description"))
    .bind(text("description"))
    .bind(matches!(parent, Patch::Set(_)))
    .bind(match parent {
        Patch::Set(p) => p,
        Patch::Keep => None,
    })
    .execute(&mut *conn)
    .await?;
    let action = PendingAction {
        model: LABEL.name,
        model_id: label_id,
        action: ActionKind::Update,
        groups: label_groups(workspace_id, label.team_id),
        data: Some(Value::Object(set)),
    };
    let me = Some(ctx.who.principal_id);
    append_sync_actions(conn, workspace_id, me, &[action], ctx.client_tx_id).await?;
    let value = label_value(conn, label_id).await?;
    tx.commit().await?;
    Ok(value)
}

/// The delete actions for labels taken off issues, each to the issue's team.
fn unlinked(links: Vec<(Uuid, Uuid)>) -> impl Iterator<Item = PendingAction> {
    links.into_iter().map(|(id, team_id)| PendingAction {
        model: ISSUE_LABEL.name,
        model_id: id,
        action: ActionKind::Delete,
        groups: vec![groups::team(team_id)],
        data: None,
    })
}

/// Deletes a label and takes it off every issue. A deleted group leaves its labels in place,
/// ungrouped.
pub async fn delete_label(
    pool: &PgPool,
    ctx: &CommandContext,
    workspace_id: Uuid,
    label_id: Uuid,
) -> Result<(), CommandError> {
    let mut tx = pool.begin().await?;
    let conn = &mut *tx;
    let actor = load_actor(conn, workspace_id, &ctx.who).await?;
    let label = lock_label(conn, workspace_id, label_id).await?;
    manage(&actor, label.team_id)?;
    let links: Vec<(Uuid, Uuid)> = sqlx::query_as(
        "with gone as (delete from issue_label where label_id = $1 returning id, issue_id)
         select gone.id, i.team_id from gone join issue i on i.id = gone.issue_id order by gone.id",
    )
    .bind(label_id)
    .fetch_all(&mut *conn)
    .await?;
    let children: Vec<(Uuid, Option<Uuid>)> = if label.is_group {
        sqlx::query_as("select id, team_id from label where parent_id = $1 order by id")
            .bind(label_id)
            .fetch_all(&mut *conn)
            .await?
    } else {
        Vec::new()
    };
    sqlx::query("delete from label where id = $1")
        .bind(label_id)
        .execute(&mut *conn)
        .await?;
    let mut actions: Vec<PendingAction> = children
        .into_iter()
        .map(|(id, team_id)| PendingAction {
            model: LABEL.name,
            model_id: id,
            action: ActionKind::Update,
            groups: label_groups(workspace_id, team_id),
            data: Some(json!({ "parentId": null })),
        })
        .collect();
    actions.extend(unlinked(links));
    actions.push(PendingAction {
        model: LABEL.name,
        model_id: label_id,
        action: ActionKind::Delete,
        groups: label_groups(workspace_id, label.team_id),
        data: None,
    });
    let me = Some(ctx.who.principal_id);
    append_sync_actions(conn, workspace_id, me, &actions, ctx.client_tx_id).await?;
    tx.commit().await?;
    Ok(())
}

/// Archive (`true`) or bring back (`false`).
#[derive(Debug, Clone, Default, PartialEq, Eq, Deserialize)]
pub struct LabelArchiveInput {
    pub archived: bool,
}

/// Archives a label or brings it back. An archived label stays on the issues that have it but
/// isn't offered for new ones. A group takes its labels along both ways, and bringing back a
/// label of an archived group brings the group back too, so a visible label never sits under a
/// hidden group.
pub async fn archive_label(
    pool: &PgPool,
    ctx: &CommandContext,
    workspace_id: Uuid,
    label_id: Uuid,
    input: &LabelArchiveInput,
) -> Result<(), CommandError> {
    let mut tx = pool.begin().await?;
    let conn = &mut *tx;
    let actor = load_actor(conn, workspace_id, &ctx.who).await?;
    let label = lock_label(conn, workspace_id, label_id).await?;
    manage(&actor, label.team_id)?;
    let mut ids = vec![label.id];
    if label.is_group {
        let children: Vec<Uuid> = sqlx::query_scalar("select id from label where parent_id = $1")
            .bind(label.id)
            .fetch_all(&mut *conn)
            .await?;
        ids.extend(children);
    } else if let Some(parent) = label.parent_id.filter(|_| !input.archived) {
        ids.push(parent);
    }
    let changed: Vec<(Uuid, Option<Uuid>, Option<String>)> = sqlx::query_as(&format!(
        "update label set archived_at = case when $2 then now() end
          where id = any($1) and (archived_at is null) = $2
          returning id, team_id, {}",
        iso("archived_at")
    ))
    .bind(&ids)
    .bind(input.archived)
    .fetch_all(&mut *conn)
    .await?;
    if changed.is_empty() {
        return Ok(());
    }
    let actions: Vec<PendingAction> = changed
        .into_iter()
        .map(|(id, team_id, archived_at)| PendingAction {
            model: LABEL.name,
            model_id: id,
            action: ActionKind::Update,
            groups: label_groups(workspace_id, team_id),
            data: Some(json!({ "archivedAt": archived_at })),
        })
        .collect();
    let me = Some(ctx.who.principal_id);
    append_sync_actions(conn, workspace_id, me, &actions, ctx.client_tx_id).await?;
    tx.commit().await?;
    Ok(())
}

/// The labels to merge into the target.
#[derive(Debug, Clone, Default, PartialEq, Eq, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct LabelMergeInput {
    pub source_ids: Vec<String>,
}

/// What a merge did.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct LabelsMerged {
    pub merged: usize,
    pub issues_relabelled: usize,
}

fn validate_sources(input: &LabelMergeInput, target: Uuid) -> Result<Vec<Uuid>, CommandError> {
    let ids = input
        .source_ids
        .iter()
        .enumerate()
        .map(|(i, raw)| uuid_at(raw, &format!("sourceIds.{i}")))
        .collect::<Result<Vec<_>, _>>()?;
    if ids.is_empty() {
        return Err(CommandError::validation(
            "sourceIds",
            "Pick labels to merge",
        ));
    }
    if ids.len() > MAX_LABEL_MERGE {
        return Err(CommandError::validation(
            "sourceIds",
            too_many_items(MAX_LABEL_MERGE),
        ));
    }
    let mut seen = HashSet::new();
    let sources: Vec<Uuid> = ids
        .into_iter()
        .filter(|id| *id != target && seen.insert(*id))
        .collect();
    if sources.is_empty() {
        return Err(CommandError::validation(
            "sourceIds",
            "Pick at least one other label to merge",
        ));
    }
    Ok(sources)
}

/// Refuses merging groups, into an archived label, or team labels into another team's label:
/// no issue may end up with a label its team can't use.
fn check_merge(target: &Locked, sources: &[Locked]) -> Result<(), CommandError> {
    if target.is_group || sources.iter().any(|s| s.is_group) {
        return Err(CommandError::validation(
            "sourceIds",
            "Label groups can't be merged",
        ));
    }
    if target.archived {
        return Err(CommandError::refused(
            ErrorCode::Validation,
            format!("Unarchive \"{}\" before merging into it", target.name),
        ));
    }
    if target.team_id.is_some() && sources.iter().any(|s| s.team_id != target.team_id) {
        return Err(CommandError::validation(
            "sourceIds",
            "Merge into a workspace label or a label of the same team",
        ));
    }
    Ok(())
}

/// Swaps the source labels' links for the target, once per issue: issues that already have it
/// keep theirs.
async fn relabel(
    conn: &mut PgConnection,
    workspace_id: Uuid,
    target_id: Uuid,
    links: &[(Uuid, Uuid, Uuid)],
    issues: &[(Uuid, Uuid)],
) -> Result<Vec<PendingAction>, CommandError> {
    let issue_ids: Vec<Uuid> = issues.iter().map(|(i, _)| *i).collect();
    let has_target: Vec<Uuid> = sqlx::query_scalar(
        "select issue_id from issue_label where label_id = $1 and issue_id = any($2)",
    )
    .bind(target_id)
    .bind(&issue_ids)
    .fetch_all(&mut *conn)
    .await?;
    let link_ids: Vec<Uuid> = links.iter().map(|(id, ..)| *id).collect();
    sqlx::query("delete from issue_label where id = any($1)")
        .bind(&link_ids)
        .execute(&mut *conn)
        .await?;
    let mut actions: Vec<PendingAction> =
        unlinked(links.iter().map(|(id, _, team)| (*id, *team)).collect()).collect();
    for (issue_id, team_id) in issues.iter().filter(|(i, _)| !has_target.contains(i)) {
        let id = Uuid::now_v7();
        sqlx::query(
            "insert into issue_label (id, workspace_id, issue_id, label_id) values ($1, $2, $3, $4)",
        )
        .bind(id)
        .bind(workspace_id)
        .bind(issue_id)
        .bind(target_id)
        .execute(&mut *conn)
        .await?;
        actions.push(PendingAction {
            model: ISSUE_LABEL.name,
            model_id: id,
            action: ActionKind::Insert,
            groups: vec![groups::team(*team_id)],
            data: Some(json!({
                "id": id,
                "workspaceId": workspace_id,
                "issueId": issue_id,
                "labelId": target_id,
            })),
        });
    }
    Ok(actions)
}

/// Merges labels into one: every issue with a source label gets the target instead (once), then
/// the sources are deleted. Refused when an issue would end up with two labels of the target's
/// group.
pub async fn merge_labels(
    pool: &PgPool,
    ctx: &CommandContext,
    workspace_id: Uuid,
    target_id: Uuid,
    input: &LabelMergeInput,
) -> Result<LabelsMerged, CommandError> {
    let source_ids = validate_sources(input, target_id)?;
    let mut tx = pool.begin().await?;
    let conn = &mut *tx;
    let actor = load_actor(conn, workspace_id, &ctx.who).await?;
    let mut all = source_ids.clone();
    all.push(target_id);
    let rows: Vec<Locked> = sqlx::query_as(&format!(
        "select {LOCKED} from label where workspace_id = $1 and id = any($2) order by id for update"
    ))
    .bind(workspace_id)
    .bind(&all)
    .fetch_all(&mut *conn)
    .await?;
    let (targets, sources): (Vec<Locked>, Vec<Locked>) =
        rows.into_iter().partition(|r| r.id == target_id);
    let Some(target) = targets
        .into_iter()
        .next()
        .filter(|_| sources.len() == source_ids.len())
    else {
        return Err(CommandError::not_found("Label not found"));
    };
    manage(&actor, target.team_id)?;
    for s in &sources {
        manage(&actor, s.team_id)?;
    }
    check_merge(&target, &sources)?;
    let links: Vec<(Uuid, Uuid, Uuid)> = sqlx::query_as(
        "select il.id, il.issue_id, i.team_id from issue_label il join issue i on i.id = il.issue_id
          where il.label_id = any($1) order by il.id",
    )
    .bind(&source_ids)
    .fetch_all(&mut *conn)
    .await?;
    let mut seen = HashSet::new();
    let issues: Vec<(Uuid, Uuid)> = links
        .iter()
        .filter(|(_, issue, _)| seen.insert(*issue))
        .map(|(_, issue, team)| (*issue, *team))
        .collect();
    let issue_ids: Vec<Uuid> = issues.iter().map(|(i, _)| *i).collect();
    if let Some(group) = target.parent_id.filter(|_| !issue_ids.is_empty()) {
        let clash: bool = sqlx::query_scalar(
            "select exists (select 1 from issue_label il join label l on l.id = il.label_id
              where il.issue_id = any($1) and l.parent_id = $2 and l.id <> all($3))",
        )
        .bind(&issue_ids)
        .bind(group)
        .bind(&all)
        .fetch_one(&mut *conn)
        .await?;
        if clash {
            return Err(CommandError::conflict(format!(
                "Some issues already have another label from \"{}\"'s group",
                target.name
            )));
        }
    }
    let mut actions = relabel(conn, workspace_id, target_id, &links, &issues).await?;
    sqlx::query("delete from label where id = any($1)")
        .bind(&source_ids)
        .execute(&mut *conn)
        .await?;
    actions.extend(sources.iter().map(|s| PendingAction {
        model: LABEL.name,
        model_id: s.id,
        action: ActionKind::Delete,
        groups: label_groups(workspace_id, s.team_id),
        data: None,
    }));
    let me = Some(ctx.who.principal_id);
    append_sync_actions(conn, workspace_id, me, &actions, ctx.client_tx_id).await?;
    tx.commit().await?;
    Ok(LabelsMerged {
        merged: sources.len(),
        issues_relabelled: issue_ids.len(),
    })
}

/// Turns a label into a label group. A group is never applied to issues, so a label on issues
/// is merged or taken off them first; a label inside a group can't become one, since groups are
/// one level deep. Returns the label as it syncs.
pub async fn convert_label_to_group(
    pool: &PgPool,
    ctx: &CommandContext,
    workspace_id: Uuid,
    label_id: Uuid,
) -> Result<Value, CommandError> {
    let mut tx = pool.begin().await?;
    let conn = &mut *tx;
    let actor = load_actor(conn, workspace_id, &ctx.who).await?;
    let label = lock_label(conn, workspace_id, label_id).await?;
    manage(&actor, label.team_id)?;
    if label.is_group {
        return label_value(conn, label_id).await;
    }
    if label.parent_id.is_some() {
        return Err(CommandError::refused(
            ErrorCode::Validation,
            "Move the label out of its group first",
        ));
    }
    if label.archived {
        return Err(CommandError::refused(
            ErrorCode::Validation,
            "Unarchive the label first",
        ));
    }
    let used: i64 = sqlx::query_scalar("select count(*) from issue_label where label_id = $1")
        .bind(label_id)
        .fetch_one(&mut *conn)
        .await?;
    if used > 0 {
        let issues = if used == 1 { "issue" } else { "issues" };
        return Err(CommandError::conflict(format!(
            "\"{}\" is on {used} {issues}. Merge it into another label first, or remove it from them.",
            label.name
        )));
    }
    sqlx::query("update label set is_group = true where id = $1")
        .bind(label_id)
        .execute(&mut *conn)
        .await?;
    let action = PendingAction {
        model: LABEL.name,
        model_id: label_id,
        action: ActionKind::Update,
        groups: label_groups(workspace_id, label.team_id),
        data: Some(json!({ "isGroup": true })),
    };
    let me = Some(ctx.who.principal_id);
    append_sync_actions(conn, workspace_id, me, &[action], ctx.client_tx_id).await?;
    let value = label_value(conn, label_id).await?;
    tx.commit().await?;
    Ok(value)
}

/// How much one label is used.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, sqlx::FromRow)]
#[serde(rename_all = "camelCase")]
pub struct LabelUsage {
    pub label_id: Uuid,
    pub count: i64,
    pub last_applied_at: Option<String>,
}

/// Usage of issue labels and project labels, for the labels pages.
#[derive(Debug, Clone, PartialEq, Eq, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct LabelUsages {
    pub issue_labels: Vec<LabelUsage>,
    pub project_labels: Vec<LabelUsage>,
}

/// How much each label is used, for any member: the issues (in teams they can see, not deleted)
/// per issue label, the live projects (shared with a team they can see) per project label, and
/// when each was last applied. Counted in SQL so the client never scans issues for it.
pub async fn label_usage(
    pool: &PgPool,
    ctx: &CommandContext,
    workspace_id: Uuid,
) -> Result<LabelUsages, CommandError> {
    let mut conn = pool.acquire().await?;
    let actor = load_actor(&mut conn, workspace_id, &ctx.who).await?;
    let issue_labels: Vec<LabelUsage> = sqlx::query_as(&format!(
        "select il.label_id, count(*) as count, {} as last_applied_at
           from issue_label il join issue i on i.id = il.issue_id
          where il.workspace_id = $1 and i.team_id = any($2) and i.deleted_at is null
          group by il.label_id order by il.label_id",
        iso("max(il.created_at)")
    ))
    .bind(workspace_id)
    .bind(&actor.team_ids)
    .fetch_all(&mut *conn)
    .await?;
    let project_labels: Vec<LabelUsage> = sqlx::query_as(&format!(
        "select pl.label_id, count(*) as count, {} as last_applied_at
           from project_label_link pl join project p on p.id = pl.project_id
          where pl.workspace_id = $1 and p.deleted_at is null
            and pl.project_id in (select project_id from project_team where team_id = any($2))
          group by pl.label_id order by pl.label_id",
        iso("max(pl.created_at)")
    ))
    .bind(workspace_id)
    .bind(&actor.team_ids)
    .fetch_all(&mut *conn)
    .await?;
    Ok(LabelUsages {
        issue_labels,
        project_labels,
    })
}
