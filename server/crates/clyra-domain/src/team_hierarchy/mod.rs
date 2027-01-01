//! Sub-teams (T20, `team-hierarchy.ts` in `packages/domain`): teams form a forest through
//! `parent_id`. How deep it may go is a capability (Community allows one level, `ee/` raises it).

use std::collections::HashMap;

use uuid::Uuid;

/// A team as the tree sees it.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub struct TeamNode {
    pub id: Uuid,
    pub parent_id: Option<Uuid>,
}

/// The teams above `team_id`, nearest first. Stops at a loop instead of spinning.
pub fn team_ancestors(teams: &[TeamNode], team_id: Uuid) -> Vec<Uuid> {
    let parent_of: HashMap<Uuid, Option<Uuid>> =
        teams.iter().map(|t| (t.id, t.parent_id)).collect();
    let mut out = Vec::new();
    let mut at = parent_of.get(&team_id).copied().flatten();
    while let Some(id) = at {
        if id == team_id || out.contains(&id) {
            break;
        }
        out.push(id);
        at = parent_of.get(&id).copied().flatten();
    }
    out
}

/// A team with whether it runs its own cycles, for working out whose schedule it follows.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub struct CyclingTeam {
    pub id: Uuid,
    pub parent_id: Option<Uuid>,
    pub cycles_enabled: bool,
}

/// Whose cycles a team's issues use (T22): the topmost team above it that runs cycles, since
/// sub-teams follow their parent's schedule; the team itself otherwise.
pub fn cycles_team_id(teams: &[CyclingTeam], team_id: Uuid) -> Uuid {
    let nodes: Vec<TeamNode> = teams
        .iter()
        .map(|t| TeamNode {
            id: t.id,
            parent_id: t.parent_id,
        })
        .collect();
    let mut id = team_id;
    for up in team_ancestors(&nodes, team_id) {
        if teams.iter().any(|t| t.id == up && t.cycles_enabled) {
            id = up;
        }
    }
    id
}

/// A team with whether it takes its parent's workflow states, for working out whose states it
/// uses.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub struct InheritingTeam {
    pub id: Uuid,
    pub parent_id: Option<Uuid>,
    pub inherit_states: bool,
}

/// Whose workflow states a team's issues use (T22): following `inherit_states` up the tree, the
/// nearest team that doesn't inherit; the team itself when it doesn't.
pub fn states_team_id(teams: &[InheritingTeam], team_id: Uuid) -> Uuid {
    let by_id: HashMap<Uuid, &InheritingTeam> = teams.iter().map(|t| (t.id, t)).collect();
    let mut seen = Vec::new();
    let mut at = team_id;
    while let Some(t) = by_id.get(&at) {
        let Some(parent) = t.parent_id.filter(|_| t.inherit_states) else {
            break;
        };
        if seen.contains(&at) || !by_id.contains_key(&parent) {
            break;
        }
        seen.push(at);
        at = parent;
    }
    at
}

/// Every team below `team_id`, at any depth, nearest levels first.
pub fn team_descendants(teams: &[TeamNode], team_id: Uuid) -> Vec<Uuid> {
    let mut out: Vec<Uuid> = Vec::new();
    let mut next = 0;
    let mut at = Some(team_id);
    while let Some(id) = at {
        for t in teams {
            if t.parent_id == Some(id) && t.id != team_id && !out.contains(&t.id) {
                out.push(t.id);
            }
        }
        at = out.get(next).copied();
        next += 1;
    }
    out
}

/// How many levels hang below a team (0 for a team without sub-teams).
fn subtree_height(teams: &[TeamNode], team_id: Uuid, seen: &mut Vec<Uuid>) -> usize {
    seen.push(team_id);
    let mut height = 0;
    for t in teams {
        if t.parent_id == Some(team_id) && !seen.contains(&t.id) {
            height = height.max(1 + subtree_height(teams, t.id, seen));
        }
    }
    height
}

/// Why `team_id` can't sit under `parent_id`, or None when it can. `team_id` may be a team that
/// doesn't exist yet (creating a sub-team).
pub fn team_parent_problem(
    teams: &[TeamNode],
    team_id: Uuid,
    parent_id: Option<Uuid>,
    max_depth: u32,
) -> Option<String> {
    let parent_id = parent_id?;
    if parent_id == team_id {
        return Some("A team can't be its own parent".into());
    }
    if !teams.iter().any(|t| t.id == parent_id) {
        return Some("Parent team not found".into());
    }
    let above = team_ancestors(teams, parent_id);
    if above.contains(&team_id) || team_descendants(teams, team_id).contains(&parent_id) {
        return Some("A team can't sit under one of its own sub-teams".into());
    }
    let depth = above.len() + 1 + subtree_height(teams, team_id, &mut Vec::new());
    if depth > max_depth as usize {
        return Some(if max_depth == 1 {
            "Sub-teams can't have sub-teams of their own".into()
        } else {
            format!("Teams nest at most {max_depth} levels deep")
        });
    }
    None
}
