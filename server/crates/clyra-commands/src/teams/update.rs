use clyra_domain::{
    AuditEventType, TeamJoinPolicy, TeamPermission, hex_color, js_len, js_trim, team_key,
    team_name, too_big,
};
use serde::{Deserialize, Deserializer};
use serde_json::{Map, Value, json};
use sqlx::{PgConnection, PgPool, Postgres, QueryBuilder};
use uuid::Uuid;

use crate::models::TEAM;
use crate::{
    Action, ActionKind, CheckOptions, CommandContext, CommandError, PendingAction, Resource,
    append_sync_actions, audit, authorize, load_actor, team_row_groups,
};

/// A change to a team's settings: a field left out keeps its value.
#[derive(Debug, Clone, PartialEq, Eq, Default, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct UpdateTeamInput {
    pub name: Option<String>,
    pub key: Option<String>,
    #[serde(default)]
    pub description: Patch<String>,
    #[serde(default)]
    pub icon: Patch<String>,
    #[serde(default)]
    pub color: Patch<String>,
    pub auto_close_parent: Option<bool>,
    pub auto_close_children: Option<bool>,
    pub join_policy: Option<String>,
    pub member_manage: Option<String>,
    pub settings_manage: Option<String>,
}

/// A nullable setting in a change: left as it is, or set (`Set(None)` clears it, as `null` does).
#[derive(Debug, Clone, PartialEq, Eq, Default)]
pub enum Patch<T> {
    #[default]
    Keep,
    Set(Option<T>),
}

impl<'de, T: Deserialize<'de>> Deserialize<'de> for Patch<T> {
    fn deserialize<D: Deserializer<'de>>(d: D) -> Result<Self, D::Error> {
        Option::<T>::deserialize(d).map(Self::Set)
    }
}

/// One column to set: its synced name, its column, and the value.
struct Set {
    field: &'static str,
    column: &'static str,
    value: Bind,
}

enum Bind {
    Text(Option<String>),
    Bool(bool),
    /// A Postgres enum value and its type.
    Enum(&'static str, &'static str),
}

/// The checked patch, in the schema's field order (the order Zod reports problems in).
fn validate(input: &UpdateTeamInput) -> Result<Vec<Set>, CommandError> {
    let bad = |field: &str, message: &str| CommandError::validation(field, message);
    let mut sets = Vec::new();
    let mut set = |field, column, value| {
        sets.push(Set {
            field,
            column,
            value,
        });
    };
    if let Some(name) = &input.name {
        let name = team_name(name).map_err(|m| bad("name", m))?;
        set("name", "name", Bind::Text(Some(name)));
    }
    if let Some(key) = &input.key {
        let key = team_key(key).map_err(|m| bad("key", m))?;
        set("key", "key", Bind::Text(Some(key)));
    }
    if let Patch::Set(description) = &input.description {
        let description = description.as_deref().map(js_trim);
        if description.is_some_and(|d| js_len(d) > 500) {
            return Err(bad("description", "At most 500 characters"));
        }
        let description = description.filter(|d| !d.is_empty()).map(str::to_owned);
        set("description", "description", Bind::Text(description));
    }
    if let Patch::Set(icon) = &input.icon {
        if icon.as_deref().is_some_and(|i| js_len(i) > 32) {
            return Err(bad("icon", &too_big(32)));
        }
        set("icon", "icon", Bind::Text(icon.clone()));
    }
    if let Patch::Set(color) = &input.color {
        let color = color
            .as_deref()
            .map(hex_color)
            .transpose()
            .map_err(|m| bad("color", m))?;
        set("color", "color", Bind::Text(color));
    }
    if let Some(on) = input.auto_close_parent {
        set("autoCloseParent", "auto_close_parent", Bind::Bool(on));
    }
    if let Some(on) = input.auto_close_children {
        set("autoCloseChildren", "auto_close_children", Bind::Bool(on));
    }
    if let Some(policy) = &input.join_policy {
        let policy = TeamJoinPolicy::parse_input(policy).map_err(|m| bad("joinPolicy", &m))?;
        set(
            "joinPolicy",
            "join_policy",
            Bind::Enum(policy.as_str(), "team_join_policy"),
        );
    }
    for (raw, field, column) in [
        (&input.member_manage, "memberManage", "member_manage"),
        (&input.settings_manage, "settingsManage", "settings_manage"),
    ] {
        if let Some(raw) = raw {
            let who = TeamPermission::parse_input(raw).map_err(|m| bad(field, &m))?;
            set(field, column, Bind::Enum(who.as_str(), "team_permission"));
        }
    }
    Ok(sets)
}

/// Day-to-day workflow rules follow the team's settings permission; the rest is for the team's
/// owners and workspace admins.
const WORKFLOW_FIELDS: [&str; 2] = ["autoCloseParent", "autoCloseChildren"];

/// Changes a team's settings. A new key keeps the old one resolving (old links, mentions), and
/// reserved from other teams. Returns the team as it syncs.
pub async fn update_team(
    pool: &PgPool,
    ctx: &CommandContext,
    workspace_id: Uuid,
    team_id: Uuid,
    input: &UpdateTeamInput,
) -> Result<Value, CommandError> {
    let mut sets = validate(input)?;
    let fields: Vec<&str> = sets.iter().map(|s| s.field).collect();
    let mut tx = pool.begin().await?;
    let conn = &mut *tx;
    let actor = load_actor(conn, workspace_id, &ctx.who).await?;
    let only_workflow = sets.iter().all(|s| WORKFLOW_FIELDS.contains(&s.field));
    let action = if only_workflow {
        Action::WorkflowManage
    } else {
        Action::TeamManage
    };
    authorize(
        &actor,
        action,
        Resource::team(team_id),
        CheckOptions::default(),
    )?;
    let prev: Option<(Value, bool, String, Vec<String>)> = sqlx::query_as(&format!(
        "select {}, t.private, t.key, t.previous_keys from team t
          where t.id = $1 and t.workspace_id = $2 for update",
        TEAM.value()
    ))
    .bind(team_id)
    .bind(workspace_id)
    .fetch_optional(&mut *conn)
    .await?;
    let (prev, private, prev_key, prev_keys) =
        prev.ok_or_else(|| CommandError::not_found("Team not found"))?;
    let opens = sets
        .iter()
        .any(|s| matches!(s.value, Bind::Enum("open", "team_join_policy")));
    if opens && private {
        return Err(CommandError::validation(
            "joinPolicy",
            "Private teams are invite-only",
        ));
    }
    let new_key = sets.iter().find_map(|s| match (&s.field, &s.value) {
        (&"key", Bind::Text(Some(k))) if *k != prev_key => Some(k.clone()),
        _ => None,
    });
    let mut previous_keys = None;
    if let Some(key) = &new_key {
        refuse_taken_key(conn, workspace_id, key, Some(team_id)).await?;
        // Taking a key back drops it from the list.
        let mut keys = Vec::new();
        for k in prev_keys.into_iter().chain([prev_key]) {
            if !keys.contains(&k) && k != *key {
                keys.push(k);
            }
        }
        previous_keys = Some(keys);
    } else {
        sets.retain(|s| s.field != "key");
    }
    let team = write(conn, team_id, &sets, previous_keys.as_deref()).await?;
    let changed: Vec<&str> = fields
        .into_iter()
        .filter(|f| prev.get(f) != team.get(f))
        .collect();
    if !changed.is_empty() {
        let pick = |row: &Value| -> Map<String, Value> {
            changed
                .iter()
                .map(|f| ((*f).to_owned(), row.get(f).cloned().unwrap_or(Value::Null)))
                .collect()
        };
        let metadata = json!({ "teamId": team_id, "from": pick(&prev), "to": pick(&team) });
        audit(
            conn,
            ctx,
            workspace_id,
            AuditEventType::TeamUpdated,
            metadata,
        )
        .await?;
        let mut data = pick(&team);
        if previous_keys.is_some() {
            let keys = team.get("previousKeys").cloned().unwrap_or(Value::Null);
            data.insert("previousKeys".into(), keys);
        }
        let update = PendingAction {
            model: TEAM.name,
            model_id: team_id,
            action: ActionKind::Update,
            groups: team_row_groups(team_id),
            data: Some(Value::Object(data)),
        };
        let me = Some(ctx.who.principal_id);
        append_sync_actions(conn, workspace_id, me, &[update], ctx.client_tx_id).await?;
    }
    tx.commit().await?;
    Ok(team)
}

/// Writes the patch and returns the team as it syncs.
async fn write(
    conn: &mut PgConnection,
    team_id: Uuid,
    sets: &[Set],
    previous_keys: Option<&[String]>,
) -> Result<Value, CommandError> {
    let mut q = QueryBuilder::<Postgres>::new("update team t set updated_at = now()");
    for s in sets {
        q.push(", ").push(s.column).push(" = ");
        match &s.value {
            Bind::Text(v) => q.push_bind(v.clone()),
            Bind::Bool(v) => q.push_bind(*v),
            Bind::Enum(v, ty) => q.push_bind(*v).push("::").push(*ty),
        };
    }
    if let Some(keys) = previous_keys {
        q.push(", previous_keys = ").push_bind(keys.to_vec());
    }
    q.push(" where t.id = ")
        .push_bind(team_id)
        .push(" returning ")
        .push(TEAM.value());
    Ok(q.build_query_scalar().fetch_one(&mut *conn).await?)
}

/// Refuses a key any other team of the workspace uses now or used before.
pub async fn refuse_taken_key(
    conn: &mut PgConnection,
    workspace_id: Uuid,
    key: &str,
    except_team: Option<Uuid>,
) -> Result<(), CommandError> {
    let holders: Vec<Uuid> = sqlx::query_scalar(
        "select id from team where workspace_id = $1 and (key = $2 or $2 = any(previous_keys))",
    )
    .bind(workspace_id)
    .bind(key)
    .fetch_all(&mut *conn)
    .await?;
    if holders.iter().any(|id| Some(*id) != except_team) {
        return Err(CommandError::conflict("Another team uses or used this key").on("key"));
    }
    Ok(())
}
