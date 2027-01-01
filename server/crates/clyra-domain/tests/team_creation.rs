//! Who may create teams (T5): a workspace switch between every member and admins only.

use clyra_domain::{Role, TeamCreation, can_create_team, read_team_creation};
use serde_json::json;

#[test]
fn lets_members_create_teams_by_default() {
    let switch = read_team_creation(None);
    assert!(can_create_team(Role::Member, switch));
}

#[test]
fn keeps_team_creation_to_admins_once_they_limit_it() {
    let switch = read_team_creation(Some(&json!({ "teamCreation": "admins" })));
    assert_eq!(switch, TeamCreation::Admins);
    assert!(!can_create_team(Role::Member, switch));
    assert!(can_create_team(Role::Admin, switch));
    assert!(can_create_team(Role::Owner, switch));
}

#[test]
fn never_lets_guests_create_teams() {
    assert!(!can_create_team(Role::Guest, TeamCreation::Members));
}

#[test]
fn falls_back_to_members_for_a_value_it_does_not_know() {
    let switch = read_team_creation(Some(&json!({ "teamCreation": "everyone" })));
    assert_eq!(switch, TeamCreation::Members);
}

#[test]
fn names_the_allowed_values_when_a_setting_is_unknown() {
    assert_eq!(
        clyra_domain::TeamJoinPolicy::parse_input("anyone"),
        Err(r#"Invalid option: expected one of "open"|"invite""#.to_owned())
    );
}
