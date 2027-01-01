//! Team owners, plain members and the team's own settings (T2): who may change what, a team
//! always keeps an owner, and a renamed key keeps resolving. Needs `DATABASE_URL`.

use clyra_commands::{
    CommandError, CreateTeamInput, Patch, UpdateTeamInput, add_team_member, create_team, groups,
    join_team, remove_team_member, set_team_member_role, update_team,
};
use clyra_domain::Role;
use clyra_testing::{FreshDatabase, Person, World, a_world, outcome};
use serde_json::{Value, json};
use uuid::Uuid;

async fn a_workspace() -> Option<(FreshDatabase, World, Person, Person)> {
    let db = FreshDatabase::migrated().await?;
    let w = a_world(&db.pool(4), "Teams").await;
    let ada = w.a_person("Ada", Role::Member).await;
    let bob = w.a_person("Bob", Role::Member).await;
    Some((db, w, ada, bob))
}

async fn done(db: FreshDatabase, w: World) {
    w.pool.close().await;
    db.drop_now().await;
}

fn refusal<T>(result: &Result<T, CommandError>) -> (&str, Option<&str>) {
    match result {
        Err(CommandError::Refused { message, field, .. }) => (message, field.as_deref()),
        _ => panic!("not a refusal"),
    }
}

/// A team Ada created (so she owns it) with Bob as a plain member.
async fn adas_team_with_bob(w: &World, ada: &Person, bob: &Person) -> Uuid {
    let team = w.a_team_by("Eng", "ENG", ada).await;
    join_team(&w.pool, &bob.ctx(), w.workspace_id, team)
        .await
        .expect("Bob joined");
    team
}

async fn role_on(w: &World, team: Uuid, who: &Person) -> Option<String> {
    sqlx::query_scalar(
        "select role::text from team_member where team_id = $1 and principal_id = $2",
    )
    .bind(team)
    .bind(who.id)
    .fetch_optional(&w.pool)
    .await
    .expect("a role")
}

async fn set_role(
    w: &World,
    by: &Person,
    team: Uuid,
    who: &Person,
    role: &str,
) -> Result<(), CommandError> {
    set_team_member_role(&w.pool, &by.ctx(), w.workspace_id, team, who.id, role).await
}

async fn update(
    w: &World,
    by: &Person,
    team: Uuid,
    patch: UpdateTeamInput,
) -> Result<Value, CommandError> {
    update_team(&w.pool, &by.ctx(), w.workspace_id, team, &patch).await
}

mod team_roles {
    use super::*;

    #[tokio::test]
    async fn makes_the_creator_of_a_team_its_owner_and_joiners_plain_members() {
        let Some((db, w, ada, bob)) = a_workspace().await else {
            return;
        };
        let team = adas_team_with_bob(&w, &ada, &bob).await;
        assert_eq!(role_on(&w, team, &ada).await.as_deref(), Some("owner"));
        assert_eq!(role_on(&w, team, &bob).await.as_deref(), Some("member"));
        done(db, w).await;
    }

    #[tokio::test]
    async fn lets_a_team_owner_make_a_member_an_owner_and_tells_the_team() {
        let Some((db, w, ada, bob)) = a_workspace().await else {
            return;
        };
        let team = adas_team_with_bob(&w, &ada, &bob).await;
        let head = w.sync_head().await;
        set_role(&w, &ada, team, &bob, "owner")
            .await
            .expect("promoted");
        assert_eq!(role_on(&w, team, &bob).await.as_deref(), Some("owner"));
        let synced = w.synced_since(head).await;
        assert_eq!(synced.len(), 1);
        assert_eq!(synced[0].action, "U");
        assert_eq!(synced[0].groups, [groups::team(team)]);
        assert_eq!(synced[0].data, Some(json!({ "role": "owner" })));
        done(db, w).await;
    }

    #[tokio::test]
    async fn refuses_plain_members_changing_anyones_team_role() {
        let Some((db, w, ada, bob)) = a_workspace().await else {
            return;
        };
        let team = adas_team_with_bob(&w, &ada, &bob).await;
        assert_eq!(
            outcome(&set_role(&w, &bob, team, &bob, "owner").await),
            "forbidden"
        );
        done(db, w).await;
    }

    #[tokio::test]
    async fn refuses_making_a_guest_a_team_owner() {
        let Some((db, w, ada, bob)) = a_workspace().await else {
            return;
        };
        let guest = w.a_person("Guest", Role::Guest).await;
        let team = adas_team_with_bob(&w, &ada, &bob).await;
        add_team_member(&w.pool, &ada.ctx(), w.workspace_id, team, guest.id)
            .await
            .expect("the guest is on it");
        let promoted = set_role(&w, &ada, team, &guest, "owner").await;
        assert_eq!(
            refusal(&promoted),
            ("Guests can't own a team", Some("role"))
        );
        done(db, w).await;
    }

    #[tokio::test]
    async fn refuses_a_role_teams_do_not_have() {
        let Some((db, w, ada, bob)) = a_workspace().await else {
            return;
        };
        let team = adas_team_with_bob(&w, &ada, &bob).await;
        let promoted = set_role(&w, &ada, team, &bob, "admin").await;
        assert_eq!(
            refusal(&promoted),
            (
                r#"Invalid option: expected one of "owner"|"member""#,
                Some("role")
            )
        );
        done(db, w).await;
    }
}

mod a_team_always_keeps_an_owner {
    use super::*;

    #[tokio::test]
    async fn refuses_demoting_the_last_owner() {
        let Some((db, w, ada, bob)) = a_workspace().await else {
            return;
        };
        let team = adas_team_with_bob(&w, &ada, &bob).await;
        let stepped_down = set_role(&w, &ada, team, &ada, "member").await;
        assert_eq!(outcome(&stepped_down), "conflict");
        assert_eq!(refusal(&stepped_down).0, "A team needs at least one owner");
        done(db, w).await;
    }

    #[tokio::test]
    async fn refuses_removing_the_last_owner() {
        let Some((db, w, ada, bob)) = a_workspace().await else {
            return;
        };
        let team = adas_team_with_bob(&w, &ada, &bob).await;
        let removed = remove_team_member(&w.pool, &ada.ctx(), w.workspace_id, team, ada.id).await;
        assert_eq!(outcome(&removed), "conflict");
        done(db, w).await;
    }

    #[tokio::test]
    async fn lets_the_first_owner_step_down_once_there_is_a_second() {
        let Some((db, w, ada, bob)) = a_workspace().await else {
            return;
        };
        let team = adas_team_with_bob(&w, &ada, &bob).await;
        set_role(&w, &ada, team, &bob, "owner")
            .await
            .expect("a second owner");
        set_role(&w, &bob, team, &ada, "member")
            .await
            .expect("stepped down");
        assert_eq!(role_on(&w, team, &ada).await.as_deref(), Some("member"));
        done(db, w).await;
    }
}

mod who_may_change_team_settings {
    use super::*;

    fn auto_close(on: bool) -> UpdateTeamInput {
        UpdateTeamInput {
            auto_close_parent: Some(on),
            ..UpdateTeamInput::default()
        }
    }

    #[tokio::test]
    async fn lets_plain_members_change_the_workflow_by_default() {
        let Some((db, w, ada, bob)) = a_workspace().await else {
            return;
        };
        let team = adas_team_with_bob(&w, &ada, &bob).await;
        assert_eq!(
            outcome(&update(&w, &bob, team, auto_close(true)).await),
            "ok"
        );
        done(db, w).await;
    }

    #[tokio::test]
    async fn refuses_plain_members_renaming_the_team() {
        let Some((db, w, ada, bob)) = a_workspace().await else {
            return;
        };
        let team = adas_team_with_bob(&w, &ada, &bob).await;
        let rename = UpdateTeamInput {
            name: Some("Renamed".into()),
            ..UpdateTeamInput::default()
        };
        assert_eq!(outcome(&update(&w, &bob, team, rename).await), "forbidden");
        done(db, w).await;
    }

    #[tokio::test]
    async fn takes_the_workflow_away_from_plain_members_when_settings_are_for_owners() {
        let Some((db, w, ada, bob)) = a_workspace().await else {
            return;
        };
        let team = adas_team_with_bob(&w, &ada, &bob).await;
        let owners_only = UpdateTeamInput {
            settings_manage: Some("owners".into()),
            ..UpdateTeamInput::default()
        };
        update(&w, &ada, team, owners_only)
            .await
            .expect("owners only");
        assert_eq!(
            outcome(&update(&w, &bob, team, auto_close(false)).await),
            "forbidden"
        );
        done(db, w).await;
    }

    #[tokio::test]
    async fn stops_plain_members_removing_others_when_member_management_is_for_owners() {
        let Some((db, w, ada, bob)) = a_workspace().await else {
            return;
        };
        let carol = w.a_person("Carol", Role::Member).await;
        let team = adas_team_with_bob(&w, &ada, &bob).await;
        join_team(&w.pool, &carol.ctx(), w.workspace_id, team)
            .await
            .expect("Carol joined");
        let owners_only = UpdateTeamInput {
            member_manage: Some("owners".into()),
            ..UpdateTeamInput::default()
        };
        update(&w, &ada, team, owners_only)
            .await
            .expect("owners only");
        let removed = remove_team_member(&w.pool, &bob.ctx(), w.workspace_id, team, carol.id).await;
        assert_eq!(outcome(&removed), "forbidden");
        done(db, w).await;
    }

    #[tokio::test]
    async fn refuses_opening_a_private_team_to_self_joining() {
        let Some((db, w, ada, _)) = a_workspace().await else {
            return;
        };
        let quiet = CreateTeamInput {
            name: "Quiet".into(),
            key: "QUI".into(),
            private: Some(true),
            ..CreateTeamInput::default()
        };
        let quiet = create_team(&w.pool, &ada.ctx(), w.workspace_id, &quiet)
            .await
            .expect("a private team");
        let id = serde_json::from_value(quiet["id"].clone()).expect("an id");
        let open = UpdateTeamInput {
            join_policy: Some("open".into()),
            ..UpdateTeamInput::default()
        };
        let opened = update(&w, &ada, id, open).await;
        assert_eq!(
            refusal(&opened),
            ("Private teams are invite-only", Some("joinPolicy"))
        );
        done(db, w).await;
    }
}

mod changing_settings {
    use super::*;

    #[tokio::test]
    async fn syncs_only_what_changed_and_records_before_and_after() {
        let Some((db, w, ada, bob)) = a_workspace().await else {
            return;
        };
        let team = adas_team_with_bob(&w, &ada, &bob).await;
        let head = w.sync_head().await;
        let patch = UpdateTeamInput {
            name: Some(" Platform ".into()),
            description: Patch::Set(Some("  Keeps the lights on ".into())),
            auto_close_parent: Some(false),
            ..UpdateTeamInput::default()
        };
        let team_now = update(&w, &ada, team, patch).await.expect("changed");
        assert_eq!(team_now["name"], "Platform");
        let synced = w.synced_since(head).await;
        assert_eq!(synced.len(), 1);
        assert_eq!(synced[0].groups, [groups::team(team)]);
        assert_eq!(
            synced[0].data,
            Some(json!({ "name": "Platform", "description": "Keeps the lights on" }))
        );
        let metadata: Value = sqlx::query_scalar(
            "select metadata from audit_entry where workspace_id = $1 and type = 'team.updated'",
        )
        .bind(w.workspace_id)
        .fetch_one(&w.pool)
        .await
        .expect("an entry");
        assert_eq!(
            metadata,
            json!({
                "teamId": team,
                "from": { "name": "Eng", "description": null },
                "to": { "name": "Platform", "description": "Keeps the lights on" },
            })
        );
        done(db, w).await;
    }

    #[tokio::test]
    async fn syncs_nothing_when_nothing_changed() {
        let Some((db, w, ada, bob)) = a_workspace().await else {
            return;
        };
        let team = adas_team_with_bob(&w, &ada, &bob).await;
        let head = w.sync_head().await;
        let same = UpdateTeamInput {
            name: Some("Eng".into()),
            ..UpdateTeamInput::default()
        };
        update(&w, &ada, team, same).await.expect("unchanged");
        assert_eq!(w.synced_since(head).await, vec![]);
        done(db, w).await;
    }

    #[tokio::test]
    async fn clears_a_description_set_to_blank_text() {
        let Some((db, w, ada, bob)) = a_workspace().await else {
            return;
        };
        let team = adas_team_with_bob(&w, &ada, &bob).await;
        let describe = |text: &str| UpdateTeamInput {
            description: Patch::Set(Some(text.into())),
            ..UpdateTeamInput::default()
        };
        update(&w, &ada, team, describe("Core"))
            .await
            .expect("described");
        let cleared = update(&w, &ada, team, describe("   "))
            .await
            .expect("cleared");
        assert_eq!(cleared["description"], Value::Null);
        done(db, w).await;
    }

    #[tokio::test]
    async fn refuses_a_color_that_is_not_hex() {
        let Some((db, w, ada, bob)) = a_workspace().await else {
            return;
        };
        let team = adas_team_with_bob(&w, &ada, &bob).await;
        let red = UpdateTeamInput {
            color: Patch::Set(Some("red".into())),
            ..UpdateTeamInput::default()
        };
        let painted = update(&w, &ada, team, red).await;
        assert_eq!(
            refusal(&painted),
            ("Use a hex color like #4f46e5", Some("color"))
        );
        done(db, w).await;
    }
}

mod changing_a_teams_key {
    use super::*;

    fn rekey(key: &str) -> UpdateTeamInput {
        UpdateTeamInput {
            key: Some(key.into()),
            ..UpdateTeamInput::default()
        }
    }

    #[tokio::test]
    async fn is_refused_for_plain_members() {
        let Some((db, w, ada, bob)) = a_workspace().await else {
            return;
        };
        let team = adas_team_with_bob(&w, &ada, &bob).await;
        assert_eq!(
            outcome(&update(&w, &bob, team, rekey("BOB")).await),
            "forbidden"
        );
        done(db, w).await;
    }

    #[tokio::test]
    async fn remembers_the_previous_key() {
        let Some((db, w, ada, bob)) = a_workspace().await else {
            return;
        };
        let team = adas_team_with_bob(&w, &ada, &bob).await;
        let renamed = update(&w, &ada, team, rekey("plat"))
            .await
            .expect("renamed");
        assert_eq!(renamed["key"], "PLAT");
        assert_eq!(renamed["previousKeys"], json!(["ENG"]));
        done(db, w).await;
    }

    #[tokio::test]
    async fn reserves_the_old_key_from_other_teams() {
        let Some((db, w, ada, bob)) = a_workspace().await else {
            return;
        };
        let team = adas_team_with_bob(&w, &ada, &bob).await;
        update(&w, &ada, team, rekey("PLAT"))
            .await
            .expect("renamed");
        let squat = CreateTeamInput {
            name: "Squatter".into(),
            key: "ENG".into(),
            ..CreateTeamInput::default()
        };
        let squatted = create_team(&w.pool, &w.owner.ctx(), w.workspace_id, &squat).await;
        assert_eq!(outcome(&squatted), "conflict");
        done(db, w).await;
    }

    #[tokio::test]
    async fn lets_the_team_take_its_old_key_back() {
        let Some((db, w, ada, bob)) = a_workspace().await else {
            return;
        };
        let team = adas_team_with_bob(&w, &ada, &bob).await;
        update(&w, &ada, team, rekey("PLAT"))
            .await
            .expect("renamed");
        let back = update(&w, &ada, team, rekey("ENG")).await.expect("back");
        assert_eq!(back["key"], "ENG");
        assert_eq!(back["previousKeys"], json!(["PLAT"]));
        done(db, w).await;
    }

    #[tokio::test]
    async fn refuses_a_key_another_team_uses() {
        let Some((db, w, ada, bob)) = a_workspace().await else {
            return;
        };
        let team = adas_team_with_bob(&w, &ada, &bob).await;
        w.a_team("Design", "DES").await;
        let taken = update(&w, &ada, team, rekey("DES")).await;
        assert_eq!(
            refusal(&taken),
            ("Another team uses or used this key", Some("key"))
        );
        done(db, w).await;
    }
}
