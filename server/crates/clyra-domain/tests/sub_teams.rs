//! Sub-teams (T20): where a team may sit in the tree, and how deep the tree may go.

use clyra_domain::{
    InheritingTeam, TeamNode, TeamSubAccess, states_team_id, team_ancestors, team_descendants,
    team_parent_problem,
};
use uuid::Uuid;

/// Community edition: one level of sub-teams.
const ONE_LEVEL: u32 = 1;

fn id(n: u128) -> Uuid {
    Uuid::from_u128(n)
}

// a → b → c, and d on its own.
const A: u128 = 1;
const B: u128 = 2;
const C: u128 = 3;
const D: u128 = 4;
const NEW: u128 = 99;

fn teams() -> Vec<TeamNode> {
    let node = |n, parent: Option<u128>| TeamNode {
        id: id(n),
        parent_id: parent.map(id),
    };
    vec![
        node(A, None),
        node(B, Some(A)),
        node(C, Some(B)),
        node(D, None),
    ]
}

fn problem(team: u128, parent: u128, max_depth: u32) -> Option<String> {
    team_parent_problem(&teams(), id(team), Some(id(parent)), max_depth)
}

#[test]
fn lists_a_sub_teams_parents_nearest_first() {
    assert_eq!(team_ancestors(&teams(), id(C)), vec![id(B), id(A)]);
}

#[test]
fn lists_every_team_below_a_team() {
    assert_eq!(team_descendants(&teams(), id(A)), vec![id(B), id(C)]);
}

#[test]
fn lists_nothing_below_a_team_without_sub_teams() {
    assert_eq!(team_descendants(&teams(), id(D)), Vec::<Uuid>::new());
}

#[test]
fn stops_at_a_loop_instead_of_spinning() {
    let looped = [
        TeamNode {
            id: id(A),
            parent_id: Some(id(B)),
        },
        TeamNode {
            id: id(B),
            parent_id: Some(id(A)),
        },
    ];
    assert_eq!(team_ancestors(&looped, id(A)), vec![id(B)]);
    assert_eq!(team_descendants(&looped, id(A)), vec![id(B)]);
}

#[test]
fn refuses_making_a_team_its_own_parent() {
    assert_eq!(
        problem(A, A, 5).as_deref(),
        Some("A team can't be its own parent")
    );
}

#[test]
fn refuses_putting_a_team_under_one_of_its_own_sub_teams() {
    assert_eq!(
        problem(A, C, 5).as_deref(),
        Some("A team can't sit under one of its own sub-teams")
    );
}

#[test]
fn refuses_a_parent_team_that_does_not_exist() {
    assert_eq!(problem(A, 77, 5).as_deref(), Some("Parent team not found"));
}

#[test]
fn always_allows_a_team_to_have_no_parent() {
    assert_eq!(team_parent_problem(&teams(), id(A), None, ONE_LEVEL), None);
}

#[test]
fn allows_a_new_sub_team_under_a_top_level_team() {
    assert_eq!(problem(NEW, D, ONE_LEVEL), None);
}

#[test]
fn allows_moving_a_sub_team_without_children_under_another_top_level_team() {
    assert_eq!(problem(C, D, ONE_LEVEL), None);
}

#[test]
fn refuses_a_sub_team_under_a_sub_team_in_community() {
    assert_eq!(
        problem(NEW, B, ONE_LEVEL).as_deref(),
        Some("Sub-teams can't have sub-teams of their own")
    );
}

#[test]
fn refuses_putting_a_team_that_has_sub_teams_under_another_team_in_community() {
    assert_eq!(
        problem(B, D, ONE_LEVEL).as_deref(),
        Some("Sub-teams can't have sub-teams of their own")
    );
}

#[test]
fn allows_moving_a_two_level_tree_under_a_team_when_three_levels_are_allowed() {
    assert_eq!(problem(A, D, 3), None);
}

#[test]
fn refuses_it_when_only_two_levels_are_allowed_naming_the_limit() {
    assert_eq!(
        problem(A, D, 2).as_deref(),
        Some("Teams nest at most 2 levels deep")
    );
}

/// a → b → c, each taking its parent's states when `inherits` says so.
fn inheriting(b_inherits: bool, c_inherits: bool) -> Vec<InheritingTeam> {
    let team = |n, parent: Option<u128>, inherit_states| InheritingTeam {
        id: id(n),
        parent_id: parent.map(id),
        inherit_states,
    };
    vec![
        team(A, None, false),
        team(B, Some(A), b_inherits),
        team(C, Some(B), c_inherits),
    ]
}

#[test]
fn a_sub_team_uses_its_own_statuses_until_it_inherits() {
    assert_eq!(states_team_id(&inheriting(false, false), id(B)), id(B));
}

#[test]
fn an_inheriting_sub_team_uses_its_parents_statuses() {
    assert_eq!(states_team_id(&inheriting(true, false), id(B)), id(A));
}

#[test]
fn inheriting_follows_the_chain_up_to_the_first_team_with_its_own_statuses() {
    assert_eq!(states_team_id(&inheriting(true, true), id(C)), id(A));
    assert_eq!(states_team_id(&inheriting(false, true), id(C)), id(B));
}

#[test]
fn a_top_level_team_uses_its_own_statuses_even_if_marked_as_inheriting() {
    let teams = [InheritingTeam {
        id: id(A),
        parent_id: None,
        inherit_states: true,
    }];
    assert_eq!(states_team_id(&teams, id(A)), id(A));
}

#[test]
fn a_loop_in_the_tree_doesnt_hang_the_lookup() {
    let teams = [
        InheritingTeam {
            id: id(A),
            parent_id: Some(id(B)),
            inherit_states: true,
        },
        InheritingTeam {
            id: id(B),
            parent_id: Some(id(A)),
            inherit_states: true,
        },
    ];
    let found = states_team_id(&teams, id(A));
    assert!(found == id(A) || found == id(B));
}

#[test]
fn sub_team_access_is_restricted_or_private_and_names_both_otherwise() {
    assert_eq!(
        TeamSubAccess::parse_input("restricted"),
        Ok(TeamSubAccess::Restricted)
    );
    assert_eq!(
        TeamSubAccess::parse_input("private"),
        Ok(TeamSubAccess::Private)
    );
    assert_eq!(
        TeamSubAccess::parse_input("open"),
        Err("Invalid option: expected one of \"restricted\"|\"private\"".to_owned())
    );
}
