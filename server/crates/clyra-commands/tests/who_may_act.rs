//! Who may act in a workspace, and which teams they see (`activeRole`, `requireRole` and
//! `loadActor` in `packages/commands`): outsiders and suspended members, sign-in restrictions,
//! API keys, private teams, restricted sub-teams, deleted and retired teams. Needs
//! `DATABASE_URL`; skipped without.

use clyra_commands::{Who, active_role, load_actor, require_role, sync_groups_for};
use clyra_domain::{ApiKeyGrant, ApiKeyScope, Role, TeamMemberRole};
use clyra_testing::{FreshDatabase, TeamSetup, World, a_world, outcome};
use uuid::Uuid;

struct Place {
    db: FreshDatabase,
    world: World,
}

impl Place {
    async fn done(self) {
        self.world.pool.close().await;
        self.db.drop_now().await;
    }
}

async fn a_workspace() -> Option<Place> {
    let db = FreshDatabase::migrated().await?;
    let world = a_world(&db.pool(4), "Acme").await;
    Some(Place { db, world })
}

async fn role_of(w: &World, who: &Who) -> &'static str {
    let mut conn = w.pool.acquire().await.expect("a connection");
    let role = active_role(&mut conn, w.workspace_id, who).await;
    match role {
        Ok(Role::Owner) => "owner",
        Ok(Role::Admin) => "admin",
        Ok(Role::Member) => "member",
        Ok(Role::Guest) => "guest",
        Err(_) => outcome(&role),
    }
}

async fn teams_of(w: &World, who: &Who) -> Vec<Uuid> {
    let mut conn = w.pool.acquire().await.expect("a connection");
    let mut teams = load_actor(&mut conn, w.workspace_id, who)
        .await
        .expect("a member")
        .team_ids;
    teams.sort();
    teams
}

fn sorted(mut ids: Vec<Uuid>) -> Vec<Uuid> {
    ids.sort();
    ids
}

fn a_key(w: &World, scope: ApiKeyScope, team_ids: Option<Vec<Uuid>>) -> ApiKeyGrant {
    ApiKeyGrant {
        id: Uuid::now_v7(),
        workspace_id: w.workspace_id,
        scope,
        team_ids,
    }
}

mod membership {
    use super::*;

    #[tokio::test]
    async fn answers_with_the_role_someone_holds() {
        let Some(p) = a_workspace().await else { return };
        let w = &p.world;
        let admin = w.a_person("Ada Admin", Role::Admin).await;
        let guest = w.a_person("Gus Guest", Role::Guest).await;
        assert_eq!(role_of(w, &w.owner.who()).await, "owner");
        assert_eq!(role_of(w, &admin.who()).await, "admin");
        assert_eq!(role_of(w, &guest.who()).await, "guest");
        p.done().await;
    }

    #[tokio::test]
    async fn treats_someone_outside_the_workspace_as_if_it_did_not_exist() {
        let Some(p) = a_workspace().await else { return };
        let w = &p.world;
        let outsider = w.an_outsider("Olga Outsider").await;
        assert_eq!(role_of(w, &outsider.who()).await, "not_found");
        p.done().await;
    }

    #[tokio::test]
    async fn treats_a_suspended_member_exactly_like_an_outsider() {
        let Some(p) = a_workspace().await else { return };
        let w = &p.world;
        let member = w.a_person("Mia Member", Role::Member).await;
        w.suspend(&member).await;
        assert_eq!(role_of(w, &member.who()).await, "not_found");
        p.done().await;
    }

    #[tokio::test]
    async fn refuses_a_role_that_is_not_among_the_allowed_ones_as_forbidden() {
        let Some(p) = a_workspace().await else { return };
        let w = &p.world;
        let member = w.a_person("Mia Member", Role::Member).await;
        let mut conn = w.pool.acquire().await.expect("a connection");
        let admins = [Role::Owner, Role::Admin];
        let refused = require_role(&mut conn, w.workspace_id, &member.who(), &admins).await;
        assert_eq!(outcome(&refused), "forbidden");
        let allowed = require_role(&mut conn, w.workspace_id, &w.owner.who(), &admins).await;
        assert_eq!(outcome(&allowed), "ok");
        drop(conn);
        p.done().await;
    }
}

mod sign_in_restrictions {
    use super::*;

    #[tokio::test]
    async fn refuses_a_members_session_signed_in_a_way_the_workspace_does_not_allow() {
        let Some(p) = a_workspace().await else { return };
        let w = &p.world;
        w.allow_only(&["google"], true).await;
        let member = w.a_person("Mia Member", Role::Member).await;
        assert_eq!(
            role_of(w, &member.signed_in_with("email")).await,
            "login_method_not_allowed"
        );
        assert_eq!(role_of(w, &member.signed_in_with("google")).await, "member");
        p.done().await;
    }

    #[tokio::test]
    async fn lets_the_owner_in_however_they_signed_in_so_nobody_locks_the_workspace() {
        let Some(p) = a_workspace().await else { return };
        let w = &p.world;
        w.allow_only(&["google"], false).await;
        assert_eq!(role_of(w, &w.owner.signed_in_with("email")).await, "owner");
        p.done().await;
    }

    #[tokio::test]
    async fn lets_admins_in_any_way_only_while_the_workspace_says_they_may() {
        let Some(p) = a_workspace().await else { return };
        let w = &p.world;
        let admin = w.a_person("Ada Admin", Role::Admin).await;
        w.allow_only(&["google"], true).await;
        assert_eq!(role_of(w, &admin.signed_in_with("email")).await, "admin");
        w.allow_only(&["google"], false).await;
        assert_eq!(
            role_of(w, &admin.signed_in_with("email")).await,
            "login_method_not_allowed"
        );
        p.done().await;
    }

    #[tokio::test]
    async fn does_not_apply_to_jobs_and_internal_calls_which_have_no_session() {
        let Some(p) = a_workspace().await else { return };
        let w = &p.world;
        w.allow_only(&["google"], false).await;
        let member = w.a_person("Mia Member", Role::Member).await;
        assert_eq!(role_of(w, &member.who()).await, "member");
        p.done().await;
    }
}

mod api_keys {
    use super::*;

    #[tokio::test]
    async fn works_only_in_the_workspace_the_key_was_made_for() {
        let Some(p) = a_workspace().await else { return };
        let w = &p.world;
        let mut key = a_key(w, ApiKeyScope::Admin, None);
        key.workspace_id = Uuid::now_v7();
        assert_eq!(
            role_of(w, &Who::api_key(w.owner.id, key)).await,
            "not_found"
        );
        p.done().await;
    }

    #[tokio::test]
    async fn never_acts_with_more_than_member_rights_below_admin_scope() {
        let Some(p) = a_workspace().await else { return };
        let w = &p.world;
        for scope in [ApiKeyScope::Read, ApiKeyScope::Write] {
            let who = Who::api_key(w.owner.id, a_key(w, scope, None));
            assert_eq!(role_of(w, &who).await, "member", "{scope}");
        }
        let admin_key = Who::api_key(w.owner.id, a_key(w, ApiKeyScope::Admin, None));
        assert_eq!(role_of(w, &admin_key).await, "owner");
        p.done().await;
    }

    #[tokio::test]
    async fn is_not_held_to_sign_in_restrictions_its_session_already_passed() {
        let Some(p) = a_workspace().await else { return };
        let w = &p.world;
        w.allow_only(&["google"], false).await;
        let member = w.a_person("Mia Member", Role::Member).await;
        let who = Who::api_key(member.id, a_key(w, ApiKeyScope::Write, None));
        assert_eq!(role_of(w, &who).await, "member");
        p.done().await;
    }

    #[tokio::test]
    async fn sees_only_the_teams_it_is_limited_to_and_only_while_its_owner_can() {
        let Some(p) = a_workspace().await else { return };
        let w = &p.world;
        let eng = w.a_team("Engineering", "ENG").await;
        let design = w.a_team("Design", "DES").await;
        let private = TeamSetup {
            private: true,
            ..TeamSetup::default()
        };
        let secret = w.a_team_with("Secret", "SEC", &private).await;
        let member = w.a_person("Mia Member", Role::Member).await;
        let limited = a_key(w, ApiKeyScope::Write, Some(vec![eng, secret]));
        // The key names a private team its owner isn't on: it still can't reach it.
        assert_eq!(
            teams_of(w, &Who::api_key(member.id, limited)).await,
            vec![eng]
        );
        let open = a_key(w, ApiKeyScope::Write, None);
        assert_eq!(
            teams_of(w, &Who::api_key(member.id, open)).await,
            sorted(vec![eng, design])
        );
        p.done().await;
    }
}

mod team_visibility {
    use super::*;

    #[tokio::test]
    async fn shows_members_every_public_team_and_a_private_one_only_to_its_members() {
        let Some(p) = a_workspace().await else { return };
        let w = &p.world;
        let eng = w.a_team("Engineering", "ENG").await;
        let private = TeamSetup {
            private: true,
            ..TeamSetup::default()
        };
        let secret = w.a_team_with("Secret", "SEC", &private).await;
        let member = w.a_person("Mia Member", Role::Member).await;
        assert_eq!(teams_of(w, &member.who()).await, vec![eng]);
        assert_eq!(teams_of(w, &w.owner.who()).await, sorted(vec![eng, secret]));
        w.add_to_team(secret, &member, TeamMemberRole::Member).await;
        assert_eq!(teams_of(w, &member.who()).await, sorted(vec![eng, secret]));
        p.done().await;
    }

    #[tokio::test]
    async fn shows_a_guest_no_team_until_they_are_added_to_one() {
        let Some(p) = a_workspace().await else { return };
        let w = &p.world;
        let eng = w.a_team("Engineering", "ENG").await;
        w.a_team("Design", "DES").await;
        let guest = w.a_person("Gus Guest", Role::Guest).await;
        assert_eq!(teams_of(w, &guest.who()).await, Vec::<Uuid>::new());
        w.add_to_team(eng, &guest, TeamMemberRole::Member).await;
        assert_eq!(teams_of(w, &guest.who()).await, vec![eng]);
        p.done().await;
    }

    #[tokio::test]
    async fn opens_a_restricted_private_sub_team_to_its_parents_members() {
        let Some(p) = a_workspace().await else { return };
        let w = &p.world;
        let parent = w.a_team("Platform", "PLT").await;
        let sub = |restricted| TeamSetup {
            private: true,
            parent_id: Some(parent),
            restricted_sub_team: restricted,
            ..TeamSetup::default()
        };
        let restricted = w.a_team_with("Infra", "INF", &sub(true)).await;
        let closed = w.a_team_with("Security", "SCU", &sub(false)).await;
        let member = w.a_person("Mia Member", Role::Member).await;
        assert_eq!(teams_of(w, &member.who()).await, vec![parent]);
        w.add_to_team(parent, &member, TeamMemberRole::Member).await;
        let seen = teams_of(w, &member.who()).await;
        assert!(seen.contains(&restricted));
        assert!(!seen.contains(&closed));
        p.done().await;
    }

    #[tokio::test]
    async fn hides_a_deleted_team_from_everyone_until_it_is_restored() {
        let Some(p) = a_workspace().await else { return };
        let w = &p.world;
        let eng = w.a_team("Engineering", "ENG").await;
        w.delete_team(eng).await;
        assert_eq!(teams_of(w, &w.owner.who()).await, Vec::<Uuid>::new());
        p.done().await;
    }

    #[tokio::test]
    async fn keeps_a_retired_team_visible_and_marks_it_retired() {
        let Some(p) = a_workspace().await else { return };
        let w = &p.world;
        let eng = w.a_team("Engineering", "ENG").await;
        w.retire(eng).await;
        let mut conn = w.pool.acquire().await.expect("a connection");
        let actor = load_actor(&mut conn, w.workspace_id, &w.owner.who())
            .await
            .expect("the owner");
        drop(conn);
        assert_eq!(actor.team_ids, vec![eng]);
        assert!(actor.retired_team_ids.contains(&eng));
        p.done().await;
    }

    #[tokio::test]
    async fn subscribes_a_connection_to_the_workspace_its_teams_and_its_own_group() {
        let Some(p) = a_workspace().await else { return };
        let w = &p.world;
        let eng = w.a_team("Engineering", "ENG").await;
        let guest = w.a_person("Gus Guest", Role::Guest).await;
        w.add_to_team(eng, &guest, TeamMemberRole::Member).await;
        let mut conn = w.pool.acquire().await.expect("a connection");
        let member_actor = load_actor(&mut conn, w.workspace_id, &w.owner.who())
            .await
            .expect("the owner");
        let guest_actor = load_actor(&mut conn, w.workspace_id, &guest.who())
            .await
            .expect("the guest");
        drop(conn);
        let ws = w.workspace_id;
        assert_eq!(
            sync_groups_for(&member_actor),
            [
                format!("ws:{ws}"),
                format!("wsm:{ws}"),
                format!("user:{}", w.owner.id),
                format!("team:{eng}"),
            ]
        );
        // Guests never get the members-only group (initiatives).
        assert_eq!(
            sync_groups_for(&guest_actor),
            [
                format!("ws:{ws}"),
                format!("user:{}", guest.id),
                format!("team:{eng}"),
            ]
        );
        p.done().await;
    }
}
