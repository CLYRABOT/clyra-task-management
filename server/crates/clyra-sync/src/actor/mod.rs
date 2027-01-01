//! Who a request acts as inside a workspace (`loadActor`, `activeRole` and `syncGroupsFor` in
//! `packages/commands`): the role, the teams they can see, and the sync groups that follow.

use std::collections::HashSet;

use clyra_domain::{LoginMethod, Role, WorkspaceSecurity, login_method_allowed};
use sqlx::PgConnection;
use uuid::Uuid;

use crate::SyncError;

/// How the person got here, for the workspace's sign-in restriction (W2).
#[derive(Debug, Clone, PartialEq, Eq)]
pub enum SignIn {
    /// A signed-in session, with the method Better Auth recorded (None: unknown).
    Session(Option<String>),
    /// Checked elsewhere, or not a person (jobs).
    Unchecked,
}

#[derive(Debug, Clone, PartialEq, Eq)]
pub struct Actor {
    pub principal_id: Uuid,
    pub workspace_id: Uuid,
    pub role: Role,
    /// Teams whose data this actor can see, in the order the database listed them.
    pub team_ids: Vec<Uuid>,
}

impl Actor {
    pub fn sees_team(&self, team: Uuid) -> bool {
        self.team_ids.contains(&team)
    }
}

/// Loads role and team access. Outsiders and suspended members get `not_found`, so a workspace's
/// existence stays private; a session signed in a way the workspace refuses gets
/// `login_method_not_allowed`.
pub async fn load_actor(
    conn: &mut PgConnection,
    workspace_id: Uuid,
    principal_id: Uuid,
    sign_in: &SignIn,
) -> Result<Actor, SyncError> {
    let member: Option<(String, Option<serde_json::Value>)> = sqlx::query_as(
        "select m.role::text, w.security from member m
           join workspace w on w.id = m.workspace_id
          where m.workspace_id = $1 and m.principal_id = $2 and m.status = 'active'",
    )
    .bind(workspace_id)
    .bind(principal_id)
    .fetch_optional(&mut *conn)
    .await?;
    let Some((role, security)) = member else {
        return Err(SyncError::not_found("Workspace not found"));
    };
    let role = Role::parse(&role).ok_or_else(|| SyncError::not_found("Workspace not found"))?;
    if let SignIn::Session(method) = sign_in {
        let security = WorkspaceSecurity::read(security.as_ref());
        let method = method.as_deref().and_then(LoginMethod::parse);
        if !login_method_allowed(&security, role, method) {
            return Err(SyncError::login_method_not_allowed());
        }
    }

    // A deleted team (T10) is gone for everyone until it's restored.
    let teams: Vec<(Uuid, bool, Option<Uuid>, String)> = sqlx::query_as(
        "select id, private, parent_id, sub_access::text from team
          where workspace_id = $1 and deleted_at is null",
    )
    .bind(workspace_id)
    .fetch_all(&mut *conn)
    .await?;
    let member_of: HashSet<Uuid> = sqlx::query_scalar(
        "select team_id from team_member where workspace_id = $1 and principal_id = $2",
    )
    .bind(workspace_id)
    .bind(principal_id)
    .fetch_all(&mut *conn)
    .await?
    .into_iter()
    .collect();

    // Members see every public team; private teams and guests need a team membership, except a
    // restricted sub-team (T21), which its parent's members see too.
    let team_ids = teams
        .into_iter()
        .filter(|(id, private, parent, sub_access)| {
            let restricted_for_me = *private
                && sub_access == "restricted"
                && parent.is_some_and(|p| member_of.contains(&p));
            member_of.contains(id) || (role != Role::Guest && (!private || restricted_for_me))
        })
        .map(|(id, ..)| id)
        .collect();
    Ok(Actor {
        principal_id,
        workspace_id,
        role,
        team_ids,
    })
}

/// The sync groups a connection for this actor subscribes to (design §5.2).
pub fn sync_groups(actor: &Actor) -> Vec<String> {
    let mut groups = vec![format!("ws:{}", actor.workspace_id)];
    if actor.role != Role::Guest {
        groups.push(format!("wsm:{}", actor.workspace_id));
    }
    groups.push(format!("user:{}", actor.principal_id));
    groups.extend(actor.team_ids.iter().map(|t| format!("team:{t}")));
    groups
}
