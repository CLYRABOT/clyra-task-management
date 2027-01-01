//! The team tree in the database (`team-hierarchy.ts` in `packages/commands`): locking it,
//! reading it, and the checks every command that places a team or a member runs.

mod placing;
mod sharing;

use clyra_domain::{TeamNode, team_ancestors, team_parent_problem};
use sqlx::PgConnection;
use uuid::Uuid;

use crate::{CommandError, ErrorCode};

pub use placing::{SetParentInput, set_team_parent};
pub use sharing::{
    InheritanceInput, SubAccessInput, effective_states_team, label_team_ids, set_team_inheritance,
    set_team_sub_access,
};

/// A live team of the workspace, as tree checks need it.
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct TreeTeam {
    pub id: Uuid,
    pub parent_id: Option<Uuid>,
    pub name: String,
    pub retired: bool,
}

impl TreeTeam {
    fn node(&self) -> TeamNode {
        TeamNode {
            id: self.id,
            parent_id: self.parent_id,
        }
    }
}

/// Nodes of the tree, for the pure rules in `clyra-domain`.
pub fn nodes(teams: &[TreeTeam]) -> Vec<TeamNode> {
    teams.iter().map(TreeTeam::node).collect()
}

/// Serializes tree changes in a workspace, so two moves can't build a loop between them. Held
/// until the transaction ends.
pub async fn lock_team_tree(
    conn: &mut PgConnection,
    workspace_id: Uuid,
) -> Result<(), CommandError> {
    sqlx::query("select pg_advisory_xact_lock(hashtextextended($1, 0))")
        .bind(format!("team-tree:{workspace_id}"))
        .execute(&mut *conn)
        .await?;
    Ok(())
}

/// The live (not deleted) teams of a workspace.
pub async fn team_nodes(
    conn: &mut PgConnection,
    workspace_id: Uuid,
) -> Result<Vec<TreeTeam>, CommandError> {
    let rows: Vec<(Uuid, Option<Uuid>, String, bool)> = sqlx::query_as(
        "select id, parent_id, name, retired_at is not null
           from team where workspace_id = $1 and deleted_at is null",
    )
    .bind(workspace_id)
    .fetch_all(&mut *conn)
    .await?;
    Ok(rows
        .into_iter()
        .map(|(id, parent_id, name, retired)| TreeTeam {
            id,
            parent_id,
            name,
            retired,
        })
        .collect())
}

/// Refuses a parent that's missing, retired, or would break the depth cap or make a loop.
/// `team_id` may be a team that doesn't exist yet (creating a sub-team).
pub async fn require_team_parent(
    conn: &mut PgConnection,
    workspace_id: Uuid,
    team_id: Uuid,
    parent_id: Uuid,
    max_depth: u32,
) -> Result<Vec<TreeTeam>, CommandError> {
    let teams = team_nodes(conn, workspace_id).await?;
    let parent = teams
        .iter()
        .find(|t| t.id == parent_id)
        .ok_or_else(|| CommandError::not_found("Parent team not found").on("parentId"))?;
    if parent.retired {
        return Err(CommandError::validation(
            "parentId",
            "A retired team can't take sub-teams",
        ));
    }
    if let Some(problem) = team_parent_problem(&nodes(&teams), team_id, Some(parent_id), max_depth)
    {
        return Err(CommandError::validation("parentId", problem));
    }
    Ok(teams)
}

/// Refuses putting someone on a sub-team unless they are on every team above it. Guests are
/// exempt: they see only what they are added to.
pub async fn require_parent_membership(
    conn: &mut PgConnection,
    workspace_id: Uuid,
    team_id: Uuid,
    principal_id: Uuid,
) -> Result<(), CommandError> {
    let teams = team_nodes(conn, workspace_id).await?;
    let above = team_ancestors(&nodes(&teams), team_id);
    if above.is_empty() {
        return Ok(());
    }
    let role: Option<String> = sqlx::query_scalar(
        "select role::text from member where workspace_id = $1 and principal_id = $2",
    )
    .bind(workspace_id)
    .bind(principal_id)
    .fetch_optional(&mut *conn)
    .await?;
    if role.as_deref() == Some("guest") {
        return Ok(());
    }
    let on: Vec<Uuid> = sqlx::query_scalar(
        "select team_id from team_member where principal_id = $1 and team_id = any($2)",
    )
    .bind(principal_id)
    .bind(&above)
    .fetch_all(&mut *conn)
    .await?;
    if let Some(missing) = above.iter().find(|id| !on.contains(id)) {
        let name = teams
            .iter()
            .find(|t| t.id == *missing)
            .map_or("the parent team", |t| t.name.as_str());
        return Err(CommandError::refused(
            ErrorCode::Conflict,
            format!("Join {name} first: sub-team members are on its parent"),
        ));
    }
    Ok(())
}

/// Restricted private sub-teams right under a team (T21): joining or leaving the team changes
/// who sees them.
pub async fn restricted_sub_team_ids(
    conn: &mut PgConnection,
    team_id: Uuid,
) -> Result<Vec<Uuid>, CommandError> {
    Ok(sqlx::query_scalar(
        "select id from team
          where parent_id = $1 and private and sub_access = 'restricted' and deleted_at is null
          order by id",
    )
    .bind(team_id)
    .fetch_all(&mut *conn)
    .await?)
}
