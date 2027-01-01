//! Membership and role checks (`activeRole`, `requireRole` in `packages/commands`).

use clyra_domain::{ApiKeyScope, LoginMethod, Role, WorkspaceSecurity, login_method_allowed};
use sqlx::PgConnection;
use uuid::Uuid;

use crate::{CommandError, SignIn, Who};

/// The role of an active member. Suspended members and outsiders get `not_found`, so a
/// workspace's existence isn't revealed; a session signed in a way the workspace doesn't allow
/// gets `login_method_not_allowed`. Through an API key below admin scope, owners and admins act
/// as members.
pub async fn active_role(
    conn: &mut PgConnection,
    workspace_id: Uuid,
    who: &Who,
) -> Result<Role, CommandError> {
    let member: Option<(String, Option<serde_json::Value>)> = sqlx::query_as(
        "select m.role::text, w.security from member m
           join workspace w on w.id = m.workspace_id
          where m.workspace_id = $1 and m.principal_id = $2 and m.status = 'active'",
    )
    .bind(workspace_id)
    .bind(who.principal_id)
    .fetch_optional(&mut *conn)
    .await?;
    let hidden = || CommandError::not_found("Workspace not found");
    let (role, security) = member.ok_or_else(hidden)?;
    let role = Role::parse(&role).ok_or_else(hidden)?;
    if let Some(key) = &who.api_key {
        if key.workspace_id != workspace_id {
            return Err(hidden());
        }
        // The key was made from a session that passed the sign-in rules, so they aren't
        // re-applied.
        if key.scope != ApiKeyScope::Admin && role.is_admin() {
            return Ok(Role::Member);
        }
        return Ok(role);
    }
    if let SignIn::Session(method) = &who.sign_in {
        let security = WorkspaceSecurity::read(security.as_ref());
        let method = method.as_deref().and_then(LoginMethod::parse);
        if !login_method_allowed(&security, role, method) {
            return Err(CommandError::login_method_not_allowed());
        }
    }
    Ok(role)
}

/// [`active_role`], refused with `forbidden` unless the role is one of `allowed`.
pub async fn require_role(
    conn: &mut PgConnection,
    workspace_id: Uuid,
    who: &Who,
    allowed: &[Role],
) -> Result<Role, CommandError> {
    let role = active_role(conn, workspace_id, who).await?;
    if allowed.contains(&role) {
        Ok(role)
    } else {
        Err(CommandError::forbidden())
    }
}

/// Whether the error is a unique violation, optionally of the one named constraint.
pub fn is_unique_violation(err: &sqlx::Error, constraint: Option<&str>) -> bool {
    err.as_database_error().is_some_and(|db| {
        db.code().as_deref() == Some("23505")
            && constraint.is_none_or(|name| db.constraint() == Some(name))
    })
}

/// [`is_unique_violation`] for a command's error.
pub fn is_unique_violation_of(err: &CommandError, constraint: Option<&str>) -> bool {
    matches!(err, CommandError::Database(db) if is_unique_violation(db, constraint))
}
