//! Workspace settings (`security.ts` in `packages/commands`): who may sign in, and the feature
//! switches. Owners and admins only; every change is audited with what it was and what it became.

use clyra_domain::{
    AuditEventType, GitBranchFormat, LoginMethod, Role, TeamCreation, WorkspaceFeatures,
    WorkspaceSecurity, login_method_allowed, ordered_login_methods,
};
use serde::Deserialize;
use serde_json::{Map, Value, json};
use sqlx::{PgConnection, PgPool};
use uuid::Uuid;

use crate::{
    ActionKind, CommandContext, CommandError, Patch, PendingAction, SignIn, append_sync_actions,
    audit, groups, require_role,
};

const MANAGERS: &[Role] = &[Role::Owner, Role::Admin];

/// A change to the security settings. A field left out keeps its stored value.
#[derive(Debug, Clone, Default, PartialEq, Eq, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct SecurityPatch {
    /// `null` allows every method again.
    #[serde(default)]
    pub allowed_login_methods: Patch<Vec<String>>,
    pub admins_bypass_login_restriction: Option<bool>,
}

/// A change to the feature switches. A field left out keeps its stored value.
#[derive(Debug, Clone, Default, PartialEq, Eq, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct FeaturesPatch {
    pub initiatives: Option<bool>,
    pub team_creation: Option<String>,
    pub git_branch_format: Option<String>,
}

/// The workspace's security settings (Settings → Administration → Security).
pub async fn security_settings(
    conn: &mut PgConnection,
    ctx: &CommandContext,
    workspace_id: Uuid,
) -> Result<WorkspaceSecurity, CommandError> {
    require_role(conn, workspace_id, &ctx.who, MANAGERS).await?;
    let stored: Option<Value> = sqlx::query_scalar("select security from workspace where id = $1")
        .bind(workspace_id)
        .fetch_optional(&mut *conn)
        .await?;
    Ok(WorkspaceSecurity::read(stored.as_ref()))
}

/// The methods in a change, as Zod would check them: at least one, each a method we know.
fn allowed_methods(list: &[String]) -> Result<Vec<LoginMethod>, CommandError> {
    if list.is_empty() {
        return Err(CommandError::validation(
            "allowedLoginMethods",
            "Allow at least one sign-in method",
        ));
    }
    list.iter()
        .enumerate()
        .map(|(i, m)| {
            LoginMethod::parse_input(m)
                .map_err(|msg| CommandError::validation(format!("allowedLoginMethods.{i}"), msg))
        })
        .collect()
}

/// The keys whose values differ, as `{ from, to }` for the audit entry, or None when nothing did.
fn changes(before: &Value, after: &Value) -> Option<Value> {
    let (Value::Object(before), Value::Object(after)) = (before, after) else {
        return None;
    };
    let (mut from, mut to) = (Map::new(), Map::new());
    for (key, now) in after {
        let was = before.get(key).unwrap_or(&Value::Null);
        if was != now {
            from.insert(key.clone(), was.clone());
            to.insert(key.clone(), now.clone());
        }
    }
    (!to.is_empty()).then(|| json!({ "from": from, "to": to }))
}

/// Changes who may sign in. An admin can't pick settings that would refuse their own session,
/// and every open sync connection of the workspace re-checks its access when anything changed.
pub async fn update_security_settings(
    pool: &PgPool,
    ctx: &CommandContext,
    workspace_id: Uuid,
    patch: &SecurityPatch,
) -> Result<WorkspaceSecurity, CommandError> {
    let methods = match &patch.allowed_login_methods {
        Patch::Keep => None,
        Patch::Set(None) => Some(None),
        Patch::Set(Some(list)) => Some(Some(ordered_login_methods(&allowed_methods(list)?))),
    };
    let mut tx = pool.begin().await?;
    let conn = &mut *tx;
    let role = require_role(conn, workspace_id, &ctx.who, MANAGERS).await?;
    let stored: Option<Value> =
        sqlx::query_scalar("select security from workspace where id = $1 for update")
            .bind(workspace_id)
            .fetch_optional(&mut *conn)
            .await?;
    let before = WorkspaceSecurity::read(stored.as_ref());
    let after = WorkspaceSecurity {
        allowed_login_methods: methods.unwrap_or_else(|| before.allowed_login_methods.clone()),
        admins_bypass_login_restriction: patch
            .admins_bypass_login_restriction
            .unwrap_or(before.admins_bypass_login_restriction),
    };
    // Owners always pass, so only an admin could lock themselves out. Jobs and API keys have no
    // session to lose.
    if let SignIn::Session(method) = &ctx.who.sign_in {
        let mine = method.as_deref().and_then(LoginMethod::parse);
        if !login_method_allowed(&after, role, mine) {
            return Err(CommandError::validation(
                "allowedLoginMethods",
                "These settings would sign you out. Allow the method you signed in with first.",
            ));
        }
    }
    sqlx::query("update workspace set security = $2, updated_at = now() where id = $1")
        .bind(workspace_id)
        .bind(after.to_json())
        .execute(&mut *conn)
        .await?;
    if let Some(change) = changes(&before.to_json(), &after.to_json()) {
        audit(
            conn,
            ctx,
            workspace_id,
            AuditEventType::SecuritySettingsChanged,
            change,
        )
        .await?;
        let recheck = PendingAction {
            model: "group",
            model_id: workspace_id,
            action: ActionKind::Groups,
            groups: vec![groups::workspace(workspace_id)],
            data: Some(json!({ "reason": "security" })),
        };
        let me = Some(ctx.who.principal_id);
        append_sync_actions(conn, workspace_id, me, &[recheck], ctx.client_tx_id).await?;
    }
    tx.commit().await?;
    Ok(after)
}

/// Turns workspace features on or off (Settings → Features). Members pick the change up with
/// their next `/me`, which the navigation reads.
pub async fn update_workspace_features(
    pool: &PgPool,
    ctx: &CommandContext,
    workspace_id: Uuid,
    patch: &FeaturesPatch,
) -> Result<WorkspaceFeatures, CommandError> {
    let team_creation = patch
        .team_creation
        .as_deref()
        .map(|v| {
            TeamCreation::parse_input(v).map_err(|m| CommandError::validation("teamCreation", m))
        })
        .transpose()?;
    let git_branch_format = patch
        .git_branch_format
        .as_deref()
        .map(|v| {
            GitBranchFormat::parse_input(v)
                .map_err(|m| CommandError::validation("gitBranchFormat", m))
        })
        .transpose()?;
    let mut tx = pool.begin().await?;
    let conn = &mut *tx;
    require_role(conn, workspace_id, &ctx.who, MANAGERS).await?;
    let stored: Option<Value> =
        sqlx::query_scalar("select features from workspace where id = $1 for update")
            .bind(workspace_id)
            .fetch_optional(&mut *conn)
            .await?;
    let before = WorkspaceFeatures::read(stored.as_ref());
    let after = WorkspaceFeatures {
        initiatives: patch.initiatives.unwrap_or(before.initiatives),
        team_creation: team_creation.unwrap_or(before.team_creation),
        git_branch_format: git_branch_format.unwrap_or(before.git_branch_format),
        ..before
    };
    let Some(change) = changes(&before.to_json(), &after.to_json()) else {
        return Ok(after);
    };
    sqlx::query("update workspace set features = $2, updated_at = now() where id = $1")
        .bind(workspace_id)
        .bind(after.to_json())
        .execute(&mut *conn)
        .await?;
    audit(
        conn,
        ctx,
        workspace_id,
        AuditEventType::WorkspaceFeaturesChanged,
        change,
    )
    .await?;
    tx.commit().await?;
    Ok(after)
}
