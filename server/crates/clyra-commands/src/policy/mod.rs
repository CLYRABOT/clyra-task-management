//! The policy engine (design §7.2, `policy.ts` in `packages/commands`): one [`can`] for every
//! surface. Sync groups come from the same data, so the sync stream and the API can never
//! disagree about visibility.

use std::collections::{HashMap, HashSet};
use std::hash::BuildHasher;

use clyra_domain::{Role, TeamPermission};
use sqlx::PgConnection;
use uuid::Uuid;

use crate::{CommandError, Who, access::active_role, groups};

/// What a team hands to its plain members (T2).
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub struct TeamRules {
    pub member_manage: TeamPermission,
    pub settings_manage: TeamPermission,
}

/// Someone in a workspace, with the teams they may see and what they are on each.
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct Actor {
    pub principal_id: Uuid,
    pub workspace_id: Uuid,
    pub role: Role,
    /// Teams whose data this actor can see and edit, in the order the database listed them.
    pub team_ids: Vec<Uuid>,
    /// Teams the actor explicitly belongs to (`team_member` rows).
    pub member_of: HashSet<Uuid>,
    /// Teams the actor owns (`team_member.role = owner`).
    pub owner_of: HashSet<Uuid>,
    /// Per-team permission settings, for every team of the workspace.
    pub team_rules: HashMap<Uuid, TeamRules>,
    /// Every team in this workspace, visible or not. Ids from other workspaces are never in it.
    pub workspace_team_ids: HashSet<Uuid>,
    /// Retired teams (T11): readable, but nothing in them may change.
    pub retired_team_ids: HashSet<Uuid>,
}

impl Actor {
    pub fn sees_team(&self, team: Uuid) -> bool {
        self.team_ids.contains(&team)
    }
}

/// What may be done. Each is checked against a [`Resource`].
#[derive(Debug, Clone, Copy, PartialEq, Eq, Hash)]
pub enum Action {
    WorkspaceManage,
    TeamManage,
    TeamMembers,
    WorkflowManage,
    LabelManage,
    IssueRead,
    IssueWrite,
    ProjectCreate,
    ProjectRead,
    ProjectWrite,
    InitiativeRead,
    InitiativeWrite,
}

impl Action {
    /// Actions that change a team or its work. Membership isn't one: people may still leave a
    /// retired team, and admins tidy its roster.
    fn is_team_write(self) -> bool {
        matches!(
            self,
            Self::TeamManage
                | Self::WorkflowManage
                | Self::LabelManage
                | Self::IssueWrite
                | Self::ProjectWrite
                | Self::ProjectCreate
        )
    }
}

/// What an action is checked against: a team, the teams a project belongs to, or the workspace.
#[derive(Debug, Clone, Copy, Default, PartialEq, Eq)]
pub struct Resource<'a> {
    pub team_id: Option<Uuid>,
    pub team_ids: &'a [Uuid],
}

impl<'a> Resource<'a> {
    /// The workspace itself, or something in it that belongs to no team (workspace labels).
    pub fn workspace() -> Self {
        Self::default()
    }

    pub fn team(team_id: Uuid) -> Self {
        Self {
            team_id: Some(team_id),
            team_ids: &[],
        }
    }

    /// A project, through the teams it is shared with.
    pub fn teams(team_ids: &'a [Uuid]) -> Self {
        Self {
            team_id: None,
            team_ids,
        }
    }
}

/// Options for a check: `allow_retired` for the few commands that act on a retired team itself.
#[derive(Debug, Clone, Copy, Default, PartialEq, Eq)]
pub struct CheckOptions {
    pub allow_retired: bool,
}

/// A private sub-team open to its parent's members (T21).
pub fn restricted_for<S: BuildHasher>(
    private: bool,
    parent_id: Option<Uuid>,
    sub_access: &str,
    member_of: &HashSet<Uuid, S>,
) -> bool {
    private && sub_access == "restricted" && parent_id.is_some_and(|p| member_of.contains(&p))
}

type TeamRow = (Uuid, bool, Option<Uuid>, String, bool, String, String);

/// Loads role and team access. Outsiders and suspended members get `not_found`, so a workspace's
/// existence stays private; a session signed in a way the workspace refuses gets
/// `login_method_not_allowed`.
pub async fn load_actor(
    conn: &mut PgConnection,
    workspace_id: Uuid,
    who: &Who,
) -> Result<Actor, CommandError> {
    let role = active_role(conn, workspace_id, who).await?;
    // A deleted team (T10) is gone for everyone until it's restored.
    let teams: Vec<TeamRow> = sqlx::query_as(
        "select id, private, parent_id, sub_access::text, retired_at is not null,
                member_manage::text, settings_manage::text
           from team
          where workspace_id = $1 and deleted_at is null",
    )
    .bind(workspace_id)
    .fetch_all(&mut *conn)
    .await?;
    let mine: Vec<(Uuid, String)> = sqlx::query_as(
        "select team_id, role::text from team_member where workspace_id = $1 and principal_id = $2",
    )
    .bind(workspace_id)
    .bind(who.principal_id)
    .fetch_all(&mut *conn)
    .await?;
    let member_of: HashSet<Uuid> = mine.iter().map(|(t, _)| *t).collect();
    let owner_of: HashSet<Uuid> = mine
        .iter()
        .filter(|(_, r)| r == "owner")
        .map(|(t, _)| *t)
        .collect();
    // A key limited to some teams sees only those, and only while its owner still can.
    let key_teams = who.api_key.as_ref().and_then(|k| k.team_ids.as_deref());
    // Members see every public team; private teams and guests need a team membership, except a
    // restricted sub-team (T21), which its parent's members see too.
    let team_ids = teams
        .iter()
        .filter(|(id, private, parent, sub_access, ..)| {
            member_of.contains(id)
                || (role != Role::Guest
                    && (!private || restricted_for(*private, *parent, sub_access, &member_of)))
        })
        .filter(|(id, ..)| key_teams.is_none_or(|k| k.contains(id)))
        .map(|(id, ..)| *id)
        .collect();
    // A setting this build doesn't know hands nothing to members.
    let permission = |s: &str| TeamPermission::parse(s).unwrap_or(TeamPermission::Owners);
    Ok(Actor {
        principal_id: who.principal_id,
        workspace_id,
        role,
        team_ids,
        member_of,
        owner_of,
        team_rules: teams
            .iter()
            .map(|(id, _, _, _, _, members, settings)| {
                let rules = TeamRules {
                    member_manage: permission(members),
                    settings_manage: permission(settings),
                };
                (*id, rules)
            })
            .collect(),
        workspace_team_ids: teams.iter().map(|(id, ..)| *id).collect(),
        retired_team_ids: teams
            .iter()
            .filter(|(.., retired, _, _)| *retired)
            .map(|(id, ..)| *id)
            .collect(),
    })
}

/// Whether a write is refused because its team is retired (projects: all their teams).
fn retired_write(actor: &Actor, action: Action, resource: Resource<'_>) -> bool {
    let retired = &actor.retired_team_ids;
    if retired.is_empty() || !action.is_team_write() {
        return false;
    }
    if let Some(team) = resource.team_id {
        return retired.contains(&team);
    }
    let ids = resource.team_ids;
    if ids.is_empty() {
        return false;
    }
    // A new project can't go into a retired team; an existing one is frozen once all its teams
    // are.
    if action == Action::ProjectCreate {
        ids.iter().any(|t| retired.contains(t))
    } else {
        ids.iter().all(|t| retired.contains(t))
    }
}

/// For writes checked without [`authorize`] (comments, reactions): a retired team is read-only.
pub fn refuse_retired(actor: &Actor, team_id: Uuid) -> Result<(), CommandError> {
    if actor.retired_team_ids.contains(&team_id) {
        return Err(CommandError::conflict("Team is retired"));
    }
    Ok(())
}

/// An archived issue (T16) is read-only: it changes only by being restored.
pub fn refuse_archived(archived: bool) -> Result<(), CommandError> {
    if archived {
        return Err(CommandError::conflict("Issue is archived"));
    }
    Ok(())
}

/// Whether `actor` may do `action` on `resource`.
pub fn can(actor: &Actor, action: Action, resource: Resource<'_>, opts: CheckOptions) -> bool {
    if !opts.allow_retired && retired_write(actor, action, resource) {
        return false;
    }
    let sees = resource.team_id.is_some_and(|t| actor.sees_team(t));
    let sees_any = || resource.team_ids.iter().any(|t| actor.sees_team(*t));
    match action {
        Action::WorkspaceManage => actor.role.is_admin(),
        Action::TeamManage | Action::TeamMembers | Action::WorkflowManage => {
            // Admins may manage any team of *this* workspace (private ones too); a team id from
            // another workspace must never pass, or a command would write into that workspace.
            let Some(team) = resource
                .team_id
                .filter(|t| actor.workspace_team_ids.contains(t))
            else {
                return false;
            };
            if actor.role.is_admin() {
                return true;
            }
            // Guests never manage a team: they could widen their own access.
            if !sees || actor.role == Role::Guest {
                return false;
            }
            if actor.owner_of.contains(&team) {
                return true;
            }
            if action == Action::TeamManage || !actor.member_of.contains(&team) {
                return false;
            }
            // Plain members get what the team's settings hand to members.
            let rules = actor.team_rules.get(&team);
            let setting = if action == Action::TeamMembers {
                rules.map(|r| r.member_manage)
            } else {
                rules.map(|r| r.settings_manage)
            };
            setting == Some(TeamPermission::Members)
        }
        // Workspace labels: admins. Team labels follow the team's settings permission.
        Action::LabelManage => match resource.team_id {
            None => actor.role.is_admin(),
            Some(_) => can(actor, Action::WorkflowManage, resource, opts),
        },
        Action::IssueRead | Action::IssueWrite => sees,
        // Projects span teams: visible through any of them; guests only read.
        Action::ProjectRead => sees_any(),
        Action::ProjectWrite => actor.role != Role::Guest && sees_any(),
        // Creating one needs every team it's shared with to be visible, so nobody puts work
        // into a team they can't see.
        Action::ProjectCreate => {
            actor.role != Role::Guest
                && !resource.team_ids.is_empty()
                && resource.team_ids.iter().all(|t| actor.sees_team(*t))
        }
        // Initiatives are workspace-wide: every member but guests sees and edits them.
        Action::InitiativeRead | Action::InitiativeWrite => actor.role != Role::Guest,
    }
}

/// [`can`], or the refusal to give: `conflict` for a retired team the actor could otherwise
/// change, `not_found` for a team they can't see (don't leak it), else `forbidden`.
pub fn authorize(
    actor: &Actor,
    action: Action,
    resource: Resource<'_>,
    opts: CheckOptions,
) -> Result<(), CommandError> {
    if can(actor, action, resource, opts) {
        return Ok(());
    }
    let unretired = CheckOptions {
        allow_retired: true,
    };
    if !opts.allow_retired
        && retired_write(actor, action, resource)
        && can(actor, action, resource, unretired)
    {
        return Err(CommandError::conflict("Team is retired"));
    }
    if resource.team_id.is_some_and(|t| !actor.sees_team(t)) {
        return Err(CommandError::not_found("Team not found"));
    }
    Err(CommandError::forbidden())
}

/// The sync groups a connection for this actor subscribes to (design §5.2).
pub fn sync_groups_for(actor: &Actor) -> Vec<String> {
    let mut out = vec![groups::workspace(actor.workspace_id)];
    if actor.role != Role::Guest {
        out.push(groups::members(actor.workspace_id));
    }
    out.push(groups::user(actor.principal_id));
    out.extend(actor.team_ids.iter().map(|t| groups::team(*t)));
    out
}

/// A team row goes to the team's own group. Everyone who may see the team holds it: members of
/// the workspace for public teams, guests and private-team members only through `team_member`.
/// `ws:` would also reach guests, whom bootstrap never shows public teams.
pub fn team_row_groups(team_id: Uuid) -> Vec<String> {
    vec![groups::team(team_id)]
}
