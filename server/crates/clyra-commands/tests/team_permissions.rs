//! What the policy allows on a team and its work (`team-permissions.test.ts`, and the rules of
//! `can` and `authorize` in `policy.ts`): workspace role × team role × team settings, guests,
//! retired teams, projects and initiatives. No database: the actor is stated directly.

use std::collections::{HashMap, HashSet};

use clyra_commands::{Action, Actor, CheckOptions, ErrorCode, Resource, TeamRules, authorize, can};
use clyra_domain::{Role, TeamPermission};
use uuid::Uuid;

const TEAM: Uuid = Uuid::from_u128(1);
const OTHER_TEAM: Uuid = Uuid::from_u128(2);
const OTHER_WORKSPACES_TEAM: Uuid = Uuid::from_u128(999);

#[derive(Debug, Clone, Copy, PartialEq, Eq)]
enum OnTeam {
    No,
    Member,
    Owner,
}

const ON_TEAM: [OnTeam; 3] = [OnTeam::No, OnTeam::Member, OnTeam::Owner];
const MANAGING: [Action; 4] = [
    Action::TeamManage,
    Action::TeamMembers,
    Action::WorkflowManage,
    Action::LabelManage,
];
const OPEN: TeamRules = rules(TeamPermission::Members, TeamPermission::Members);

const fn rules(member_manage: TeamPermission, settings_manage: TeamPermission) -> TeamRules {
    TeamRules {
        member_manage,
        settings_manage,
    }
}

/// Every combination of the two team settings.
fn every_setting() -> Vec<TeamRules> {
    use TeamPermission::{Members, Owners};
    vec![
        rules(Members, Members),
        rules(Members, Owners),
        rules(Owners, Members),
        rules(Owners, Owners),
    ]
}

/// Someone with a workspace role and a role on `TEAM`, a public team with `team_rules`. `OTHER_TEAM`
/// is a second public team of the workspace they aren't on.
fn a_person(role: Role, on_team: OnTeam, team_rules: TeamRules) -> Actor {
    let on = on_team != OnTeam::No;
    // A public team: everyone but guests sees it; guests see it only as members.
    let mut team_ids = Vec::new();
    if role != Role::Guest || on {
        team_ids.push(TEAM);
    }
    if role != Role::Guest {
        team_ids.push(OTHER_TEAM);
    }
    Actor {
        principal_id: Uuid::from_u128(100),
        workspace_id: Uuid::from_u128(200),
        role,
        team_ids,
        member_of: if on {
            HashSet::from([TEAM])
        } else {
            HashSet::new()
        },
        owner_of: if on_team == OnTeam::Owner {
            HashSet::from([TEAM])
        } else {
            HashSet::new()
        },
        team_rules: HashMap::from([(TEAM, team_rules), (OTHER_TEAM, OPEN)]),
        workspace_team_ids: HashSet::from([TEAM, OTHER_TEAM]),
        retired_team_ids: HashSet::new(),
    }
}

fn may(actor: &Actor, action: Action, resource: Resource<'_>) -> bool {
    can(actor, action, resource, CheckOptions::default())
}

fn refusal(actor: &Actor, action: Action, resource: Resource<'_>) -> Option<&'static str> {
    authorize(actor, action, resource, CheckOptions::default())
        .err()
        .and_then(|e| e.code())
        .map(ErrorCode::as_str)
}

mod managing_a_team {
    use super::*;

    #[test]
    fn workspace_owners_and_admins_may_do_anything_on_a_team() {
        for role in [Role::Owner, Role::Admin] {
            for on_team in ON_TEAM {
                for action in MANAGING {
                    for team_rules in every_setting() {
                        let person = a_person(role, on_team, team_rules);
                        assert!(
                            may(&person, action, Resource::team(TEAM)),
                            "{action:?} as {role:?} ({on_team:?}), {team_rules:?}"
                        );
                    }
                }
            }
        }
    }

    #[test]
    fn guests_may_never_manage_a_team_even_one_they_own() {
        for on_team in ON_TEAM {
            for action in MANAGING {
                for team_rules in every_setting() {
                    let guest = a_person(Role::Guest, on_team, team_rules);
                    assert!(
                        !may(&guest, action, Resource::team(TEAM)),
                        "{action:?} as guest ({on_team:?}), {team_rules:?}"
                    );
                }
            }
        }
    }

    #[test]
    fn members_who_own_the_team_may_do_anything_on_it_whatever_its_settings() {
        for action in MANAGING {
            for team_rules in every_setting() {
                let owner = a_person(Role::Member, OnTeam::Owner, team_rules);
                assert!(
                    may(&owner, action, Resource::team(TEAM)),
                    "{action:?}, {team_rules:?}"
                );
            }
        }
    }

    #[test]
    fn members_who_are_not_on_the_team_may_do_nothing_on_it() {
        for action in MANAGING {
            for team_rules in every_setting() {
                let outsider = a_person(Role::Member, OnTeam::No, team_rules);
                assert!(
                    !may(&outsider, action, Resource::team(TEAM)),
                    "{action:?}, {team_rules:?}"
                );
            }
        }
    }

    #[test]
    fn plain_team_members_never_change_the_team_itself() {
        for team_rules in every_setting() {
            let member = a_person(Role::Member, OnTeam::Member, team_rules);
            assert!(
                !may(&member, Action::TeamManage, Resource::team(TEAM)),
                "{team_rules:?}"
            );
        }
    }

    #[test]
    fn plain_team_members_manage_its_members_only_while_that_is_open_to_members() {
        use TeamPermission::{Members, Owners};
        for (team_rules, allowed) in [
            (rules(Members, Members), true),
            (rules(Members, Owners), true),
            (rules(Owners, Members), false),
            (rules(Owners, Owners), false),
        ] {
            let member = a_person(Role::Member, OnTeam::Member, team_rules);
            assert_eq!(
                may(&member, Action::TeamMembers, Resource::team(TEAM)),
                allowed,
                "{team_rules:?}"
            );
        }
    }

    #[test]
    fn plain_team_members_change_the_workflow_and_team_labels_only_while_settings_are_open() {
        use TeamPermission::{Members, Owners};
        for action in [Action::WorkflowManage, Action::LabelManage] {
            for (team_rules, allowed) in [
                (rules(Members, Members), true),
                (rules(Owners, Members), true),
                (rules(Members, Owners), false),
                (rules(Owners, Owners), false),
            ] {
                let member = a_person(Role::Member, OnTeam::Member, team_rules);
                assert_eq!(
                    may(&member, action, Resource::team(TEAM)),
                    allowed,
                    "{action:?}, {team_rules:?}"
                );
            }
        }
    }

    #[test]
    fn never_allows_anything_on_a_team_of_another_workspace_even_for_its_owner() {
        let owner = a_person(Role::Owner, OnTeam::Owner, OPEN);
        for action in MANAGING {
            assert!(
                !may(&owner, action, Resource::team(OTHER_WORKSPACES_TEAM)),
                "{action:?}"
            );
        }
    }

    #[test]
    fn refuses_workspace_labels_to_members_even_team_owners() {
        let owner = a_person(Role::Member, OnTeam::Owner, OPEN);
        assert!(!may(&owner, Action::LabelManage, Resource::workspace()));
    }

    #[test]
    fn lets_admins_manage_workspace_labels() {
        let admin = a_person(Role::Admin, OnTeam::No, OPEN);
        assert!(may(&admin, Action::LabelManage, Resource::workspace()));
    }

    #[test]
    fn leaves_the_workspace_settings_to_owners_and_admins() {
        for (role, allowed) in [
            (Role::Owner, true),
            (Role::Admin, true),
            (Role::Member, false),
            (Role::Guest, false),
        ] {
            let person = a_person(role, OnTeam::Owner, OPEN);
            assert_eq!(
                may(&person, Action::WorkspaceManage, Resource::workspace()),
                allowed
            );
        }
    }
}

mod issues_projects_and_initiatives {
    use super::*;

    #[test]
    fn lets_anyone_who_sees_a_team_read_and_write_its_issues() {
        let member = a_person(Role::Member, OnTeam::No, OPEN);
        assert!(may(&member, Action::IssueRead, Resource::team(TEAM)));
        assert!(may(&member, Action::IssueWrite, Resource::team(TEAM)));
        let guest_on_team = a_person(Role::Guest, OnTeam::Member, OPEN);
        assert!(may(
            &guest_on_team,
            Action::IssueWrite,
            Resource::team(TEAM)
        ));
    }

    #[test]
    fn keeps_a_guest_out_of_the_issues_of_a_team_they_are_not_on() {
        let guest = a_person(Role::Guest, OnTeam::No, OPEN);
        assert!(!may(&guest, Action::IssueRead, Resource::team(TEAM)));
    }

    #[test]
    fn shows_a_project_through_any_of_its_teams_and_lets_guests_only_read_it() {
        let guest = a_person(Role::Guest, OnTeam::Member, OPEN);
        let teams = [TEAM, OTHER_WORKSPACES_TEAM];
        assert!(may(&guest, Action::ProjectRead, Resource::teams(&teams)));
        assert!(!may(&guest, Action::ProjectWrite, Resource::teams(&teams)));
        let member = a_person(Role::Member, OnTeam::No, OPEN);
        assert!(may(&member, Action::ProjectWrite, Resource::teams(&teams)));
    }

    #[test]
    fn creates_a_project_only_in_teams_the_creator_can_all_see() {
        let member = a_person(Role::Member, OnTeam::Member, OPEN);
        assert!(may(
            &member,
            Action::ProjectCreate,
            Resource::teams(&[TEAM, OTHER_TEAM])
        ));
        assert!(!may(
            &member,
            Action::ProjectCreate,
            Resource::teams(&[TEAM, OTHER_WORKSPACES_TEAM])
        ));
        assert!(!may(&member, Action::ProjectCreate, Resource::teams(&[])));
        let guest = a_person(Role::Guest, OnTeam::Member, OPEN);
        assert!(!may(
            &guest,
            Action::ProjectCreate,
            Resource::teams(&[TEAM])
        ));
    }

    #[test]
    fn opens_initiatives_to_every_member_but_guests() {
        let member = a_person(Role::Member, OnTeam::No, OPEN);
        assert!(may(&member, Action::InitiativeRead, Resource::workspace()));
        assert!(may(&member, Action::InitiativeWrite, Resource::workspace()));
        let guest = a_person(Role::Guest, OnTeam::Member, OPEN);
        assert!(!may(&guest, Action::InitiativeRead, Resource::workspace()));
    }
}

mod retired_teams {
    use super::*;

    fn with_retired(mut actor: Actor, teams: &[Uuid]) -> Actor {
        actor.retired_team_ids = teams.iter().copied().collect();
        actor
    }

    #[test]
    fn freezes_a_retired_teams_issues_settings_and_labels_even_for_admins() {
        let admin = with_retired(a_person(Role::Admin, OnTeam::Owner, OPEN), &[TEAM]);
        for action in [
            Action::IssueWrite,
            Action::TeamManage,
            Action::WorkflowManage,
            Action::LabelManage,
        ] {
            assert!(!may(&admin, action, Resource::team(TEAM)), "{action:?}");
            assert_eq!(
                refusal(&admin, action, Resource::team(TEAM)),
                Some("conflict")
            );
        }
    }

    #[test]
    fn still_lets_people_read_a_retired_team_and_admins_tidy_its_roster() {
        let admin = with_retired(a_person(Role::Admin, OnTeam::No, OPEN), &[TEAM]);
        assert!(may(&admin, Action::IssueRead, Resource::team(TEAM)));
        assert!(may(&admin, Action::TeamMembers, Resource::team(TEAM)));
    }

    #[test]
    fn lets_the_commands_that_act_on_a_retired_team_itself_through() {
        let admin = with_retired(a_person(Role::Admin, OnTeam::No, OPEN), &[TEAM]);
        let unretire = CheckOptions {
            allow_retired: true,
        };
        assert!(can(
            &admin,
            Action::TeamManage,
            Resource::team(TEAM),
            unretire
        ));
    }

    #[test]
    fn freezes_a_project_once_every_one_of_its_teams_is_retired() {
        let member = with_retired(a_person(Role::Member, OnTeam::Member, OPEN), &[TEAM]);
        let both = [TEAM, OTHER_TEAM];
        assert!(may(&member, Action::ProjectWrite, Resource::teams(&both)));
        assert!(!may(
            &member,
            Action::ProjectWrite,
            Resource::teams(&[TEAM])
        ));
    }

    #[test]
    fn never_puts_a_new_project_into_a_retired_team() {
        let member = with_retired(a_person(Role::Member, OnTeam::Member, OPEN), &[TEAM]);
        assert!(!may(
            &member,
            Action::ProjectCreate,
            Resource::teams(&[TEAM, OTHER_TEAM])
        ));
    }
}

mod refusals {
    use super::*;

    #[test]
    fn hides_a_team_the_person_cannot_see_behind_not_found() {
        let guest = a_person(Role::Guest, OnTeam::No, OPEN);
        assert_eq!(
            refusal(&guest, Action::IssueWrite, Resource::team(TEAM)),
            Some("not_found")
        );
    }

    #[test]
    fn says_forbidden_when_the_team_is_visible_but_the_action_is_not_theirs() {
        let member = a_person(Role::Member, OnTeam::Member, OPEN);
        assert_eq!(
            refusal(&member, Action::TeamManage, Resource::team(TEAM)),
            Some("forbidden")
        );
        assert_eq!(
            refusal(&member, Action::WorkspaceManage, Resource::workspace()),
            Some("forbidden")
        );
    }

    #[test]
    fn lets_an_allowed_action_through() {
        let owner = a_person(Role::Owner, OnTeam::Owner, OPEN);
        assert_eq!(
            refusal(&owner, Action::TeamManage, Resource::team(TEAM)),
            None
        );
    }
}
