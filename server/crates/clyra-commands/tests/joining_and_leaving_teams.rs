//! Joining and leaving teams, and putting people on them (T2, T20, T21). Needs `DATABASE_URL`.

use clyra_commands::{
    CommandError, CreateTeamInput, UpdateTeamInput, add_team_member, create_team, groups,
    join_team, remove_team_member, update_team,
};
use clyra_domain::{Role, TeamMemberRole, TeamPermission};
use clyra_testing::{FreshDatabase, Person, TeamSetup, World, a_world, outcome};
use serde_json::json;
use uuid::Uuid;

async fn a_workspace() -> Option<(FreshDatabase, World)> {
    let db = FreshDatabase::migrated().await?;
    let world = a_world(&db.pool(4), "Joining").await;
    Some((db, world))
}

async fn done(db: FreshDatabase, w: World) {
    w.pool.close().await;
    db.drop_now().await;
}

fn message<T>(result: &Result<T, CommandError>) -> &str {
    match result {
        Err(CommandError::Refused { message, .. }) => message,
        _ => panic!("not a refusal"),
    }
}

async fn is_on(w: &World, team: Uuid, who: &Person) -> bool {
    sqlx::query_scalar(
        "select exists (select 1 from team_member where team_id = $1 and principal_id = $2)",
    )
    .bind(team)
    .bind(who.id)
    .fetch_one(&w.pool)
    .await
    .expect("membership")
}

async fn join(w: &World, who: &Person, team: Uuid) -> Result<(), CommandError> {
    join_team(&w.pool, &who.ctx(), w.workspace_id, team).await
}

async fn remove(w: &World, by: &Person, team: Uuid, who: &Person) -> Result<(), CommandError> {
    remove_team_member(&w.pool, &by.ctx(), w.workspace_id, team, who.id).await
}

fn private() -> TeamSetup {
    TeamSetup {
        private: true,
        ..TeamSetup::default()
    }
}

async fn audited(w: &World, kind: &str) -> usize {
    let n: i64 = sqlx::query_scalar(
        "select count(*) from audit_entry where workspace_id = $1 and type = $2",
    )
    .bind(w.workspace_id)
    .bind(kind)
    .fetch_one(&w.pool)
    .await
    .expect("the audit log");
    usize::try_from(n).unwrap_or(0)
}

mod joining {
    use super::*;

    #[tokio::test]
    async fn lets_a_member_join_an_open_public_team_themselves() {
        let Some((db, w)) = a_workspace().await else {
            return;
        };
        let bob = w.a_person("Bob", Role::Member).await;
        let design = w.a_team("Design", "DES").await;
        assert_eq!(outcome(&join(&w, &bob, design).await), "ok");
        assert!(is_on(&w, design, &bob).await);
        done(db, w).await;
    }

    #[tokio::test]
    async fn moves_the_joiner_into_the_team_and_tells_the_team() {
        let Some((db, w)) = a_workspace().await else {
            return;
        };
        let bob = w.a_person("Bob", Role::Member).await;
        let design = w.a_team("Design", "DES").await;
        let head = w.sync_head().await;
        join(&w, &bob, design).await.expect("joined");
        let synced = w.synced_since(head).await;
        assert_eq!(synced.len(), 2);
        assert_eq!(
            (synced[0].model.as_str(), synced[0].action.as_str()),
            ("group", "G")
        );
        assert_eq!(synced[0].groups, [groups::user(bob.id)]);
        assert_eq!(synced[1].model, "team_member");
        assert_eq!(synced[1].groups, [groups::team(design)]);
        let row = synced[1].data.as_ref().expect("the membership");
        assert_eq!(
            (row["principalId"].clone(), row["role"].clone()),
            (json!(bob.id), json!("member"))
        );
        assert_eq!(audited(&w, "team.member_added").await, 1);
        done(db, w).await;
    }

    #[tokio::test]
    async fn treats_joining_twice_as_harmless() {
        let Some((db, w)) = a_workspace().await else {
            return;
        };
        let bob = w.a_person("Bob", Role::Member).await;
        let design = w.a_team("Design", "DES").await;
        join(&w, &bob, design).await.expect("joined");
        let head = w.sync_head().await;
        assert_eq!(outcome(&join(&w, &bob, design).await), "ok");
        assert_eq!(w.synced_since(head).await, vec![]);
        done(db, w).await;
    }

    #[tokio::test]
    async fn never_lets_a_guest_join_on_their_own() {
        let Some((db, w)) = a_workspace().await else {
            return;
        };
        let guest = w.a_person("Guest", Role::Guest).await;
        let design = w.a_team("Design", "DES").await;
        assert_eq!(outcome(&join(&w, &guest, design).await), "not_found");
        done(db, w).await;
    }

    #[tokio::test]
    async fn refuses_self_joining_an_invite_only_team() {
        let Some((db, w)) = a_workspace().await else {
            return;
        };
        let ada = w.a_person("Ada", Role::Member).await;
        let design = w.a_team("Design", "DES").await;
        let invite_only = UpdateTeamInput {
            join_policy: Some("invite".into()),
            ..UpdateTeamInput::default()
        };
        update_team(
            &w.pool,
            &w.owner.ctx(),
            w.workspace_id,
            design,
            &invite_only,
        )
        .await
        .expect("invite-only");
        let joined = join(&w, &ada, design).await;
        assert_eq!(outcome(&joined), "forbidden");
        assert_eq!(message(&joined), "This team is invite-only");
        done(db, w).await;
    }

    #[tokio::test]
    async fn hides_a_private_team_from_members_who_try_to_join_it() {
        let Some((db, w)) = a_workspace().await else {
            return;
        };
        let ada = w.a_person("Ada", Role::Member).await;
        let secret = w.a_team_with("Secret", "SEC", &private()).await;
        assert_eq!(outcome(&join(&w, &ada, secret).await), "not_found");
        done(db, w).await;
    }

    #[tokio::test]
    async fn refuses_joining_a_deleted_team() {
        let Some((db, w)) = a_workspace().await else {
            return;
        };
        let ada = w.a_person("Ada", Role::Member).await;
        let design = w.a_team("Design", "DES").await;
        w.delete_team(design).await;
        assert_eq!(outcome(&join(&w, &ada, design).await), "not_found");
        done(db, w).await;
    }

    #[tokio::test]
    async fn opens_a_restricted_private_sub_team_to_its_parents_members() {
        let Some((db, w)) = a_workspace().await else {
            return;
        };
        let ada = w.a_person("Ada", Role::Member).await;
        let platform = w.a_team("Platform", "PLT").await;
        let restricted = TeamSetup {
            private: true,
            parent_id: Some(platform),
            restricted_sub_team: true,
            ..TeamSetup::default()
        };
        let infra = w.a_team_with("Infra", "INF", &restricted).await;
        join(&w, &ada, platform).await.expect("on the parent");
        assert_eq!(outcome(&join(&w, &ada, infra).await), "ok");
        done(db, w).await;
    }

    #[tokio::test]
    async fn asks_people_to_join_the_parent_before_a_sub_team() {
        let Some((db, w)) = a_workspace().await else {
            return;
        };
        let ada = w.a_person("Ada", Role::Member).await;
        let platform = w.a_team("Platform", "PLT").await;
        let sub = TeamSetup {
            parent_id: Some(platform),
            ..TeamSetup::default()
        };
        let infra = w.a_team_with("Infra", "INF", &sub).await;
        let joined = join(&w, &ada, infra).await;
        assert_eq!(outcome(&joined), "conflict");
        assert_eq!(
            message(&joined),
            "Join Platform first: sub-team members are on its parent"
        );
        done(db, w).await;
    }

    #[tokio::test]
    async fn lets_an_admin_into_a_private_team_and_records_it() {
        let Some((db, w)) = a_workspace().await else {
            return;
        };
        let ada = w.a_person("Ada", Role::Member).await;
        let secret = CreateTeamInput {
            name: "Secret".into(),
            key: "SEC".into(),
            private: Some(true),
            ..CreateTeamInput::default()
        };
        let secret = create_team(&w.pool, &ada.ctx(), w.workspace_id, &secret)
            .await
            .expect("Ada's secret team");
        let id = serde_json::from_value(secret["id"].clone()).expect("an id");
        assert_eq!(outcome(&join(&w, &w.owner, id).await), "ok");
        assert_eq!(audited(&w, "team.admin_joined").await, 1);
        done(db, w).await;
    }
}

mod putting_people_on_a_team {
    use super::*;

    #[tokio::test]
    async fn lets_a_team_owner_add_a_workspace_member() {
        let Some((db, w)) = a_workspace().await else {
            return;
        };
        let bob = w.a_person("Bob", Role::Member).await;
        let design = w.a_team("Design", "DES").await;
        let added = add_team_member(&w.pool, &w.owner.ctx(), w.workspace_id, design, bob.id).await;
        assert_eq!(outcome(&added), "ok");
        assert!(is_on(&w, design, &bob).await);
        done(db, w).await;
    }

    #[tokio::test]
    async fn refuses_adding_someone_outside_the_workspace() {
        let Some((db, w)) = a_workspace().await else {
            return;
        };
        let stranger = w.an_outsider("Stranger").await;
        let design = w.a_team("Design", "DES").await;
        let added =
            add_team_member(&w.pool, &w.owner.ctx(), w.workspace_id, design, stranger.id).await;
        assert_eq!(outcome(&added), "not_found");
        done(db, w).await;
    }

    #[tokio::test]
    async fn lets_guests_onto_a_sub_team_without_its_parent() {
        let Some((db, w)) = a_workspace().await else {
            return;
        };
        let guest = w.a_person("Guest", Role::Guest).await;
        let platform = w.a_team("Platform", "PLT").await;
        let sub = TeamSetup {
            parent_id: Some(platform),
            ..TeamSetup::default()
        };
        let infra = w.a_team_with("Infra", "INF", &sub).await;
        let added = add_team_member(&w.pool, &w.owner.ctx(), w.workspace_id, infra, guest.id).await;
        assert_eq!(outcome(&added), "ok");
        done(db, w).await;
    }

    #[tokio::test]
    async fn refuses_plain_members_adding_people_when_member_management_is_for_owners() {
        let Some((db, w)) = a_workspace().await else {
            return;
        };
        let ada = w.a_person("Ada", Role::Member).await;
        let bob = w.a_person("Bob", Role::Member).await;
        let owners_only = TeamSetup {
            member_manage: TeamPermission::Owners,
            ..TeamSetup::default()
        };
        let design = w.a_team_with("Design", "DES", &owners_only).await;
        w.add_to_team(design, &ada, TeamMemberRole::Member).await;
        let added = add_team_member(&w.pool, &ada.ctx(), w.workspace_id, design, bob.id).await;
        assert_eq!(outcome(&added), "forbidden");
        done(db, w).await;
    }
}

mod leaving {
    use super::*;

    #[tokio::test]
    async fn lets_anyone_leave_a_team() {
        let Some((db, w)) = a_workspace().await else {
            return;
        };
        let bob = w.a_person("Bob", Role::Member).await;
        let design = w.a_team("Design", "DES").await;
        join(&w, &bob, design).await.expect("joined");
        assert_eq!(outcome(&remove(&w, &bob, design, &bob).await), "ok");
        assert!(!is_on(&w, design, &bob).await);
        done(db, w).await;
    }

    #[tokio::test]
    async fn refuses_the_last_owner_leaving() {
        let Some((db, w)) = a_workspace().await else {
            return;
        };
        let design = w.a_team("Design", "DES").await;
        let left = remove(&w, &w.owner, design, &w.owner).await;
        assert_eq!(outcome(&left), "conflict");
        assert_eq!(message(&left), "Make someone else an owner before leaving");
        done(db, w).await;
    }

    #[tokio::test]
    async fn says_so_when_someone_is_not_on_the_team() {
        let Some((db, w)) = a_workspace().await else {
            return;
        };
        let bob = w.a_person("Bob", Role::Member).await;
        let design = w.a_team("Design", "DES").await;
        let removed = remove(&w, &w.owner, design, &bob).await;
        assert_eq!(outcome(&removed), "not_found");
        assert_eq!(message(&removed), "Not a member of this team");
        done(db, w).await;
    }

    #[tokio::test]
    async fn leaves_the_sub_teams_too_and_tells_each_team() {
        let Some((db, w)) = a_workspace().await else {
            return;
        };
        let bob = w.a_person("Bob", Role::Member).await;
        let platform = w.a_team("Platform", "PLT").await;
        let sub = TeamSetup {
            parent_id: Some(platform),
            ..TeamSetup::default()
        };
        let infra = w.a_team_with("Infra", "INF", &sub).await;
        join(&w, &bob, platform).await.expect("on the parent");
        join(&w, &bob, infra).await.expect("on the sub-team");
        let head = w.sync_head().await;
        remove(&w, &bob, platform, &bob).await.expect("left");
        assert!(!is_on(&w, infra, &bob).await);
        let deletes: Vec<Vec<String>> = w
            .synced_since(head)
            .await
            .into_iter()
            .filter(|s| s.action == "D")
            .map(|s| s.groups)
            .collect();
        assert_eq!(deletes, [[groups::team(platform)], [groups::team(infra)]]);
        done(db, w).await;
    }

    #[tokio::test]
    async fn refuses_leaving_while_the_last_owner_of_a_sub_team() {
        let Some((db, w)) = a_workspace().await else {
            return;
        };
        let bob = w.a_person("Bob", Role::Member).await;
        let platform = w.a_team("Platform", "PLT").await;
        w.add_to_team(platform, &bob, TeamMemberRole::Owner).await;
        let sub = TeamSetup {
            parent_id: Some(platform),
            ..TeamSetup::default()
        };
        // The owner created Infra, so owns it alone.
        w.a_team_with("Infra", "INF", &sub).await;
        let left = remove(&w, &w.owner, platform, &w.owner).await;
        assert_eq!(outcome(&left), "conflict");
        assert_eq!(message(&left), "Make someone else an owner of Infra first");
        done(db, w).await;
    }
}
