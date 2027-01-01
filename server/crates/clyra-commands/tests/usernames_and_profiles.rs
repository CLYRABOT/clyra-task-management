//! A person's own account: usernames, name and picture, time zone and appearance settings, and
//! what teammates see of each change. Needs `DATABASE_URL`.

use clyra_commands::{
    CommandError, Patch, PreferencesPatch, ProfileInput, TimeZoneInput, check_username, groups,
    update_preferences, update_profile, update_time_zone, update_username,
};
use clyra_domain::{Accent, Appearance, Role};
use clyra_testing::{FreshDatabase, Person, Synced, World, a_world, outcome};
use serde_json::{Value, json};
use uuid::Uuid;

async fn a_workspace() -> Option<(FreshDatabase, World)> {
    let db = FreshDatabase::migrated().await?;
    let w = a_world(&db.pool(4), "Profiles").await;
    Some((db, w))
}

async fn done(db: FreshDatabase, w: World) {
    w.pool.close().await;
    db.drop_now().await;
}

fn refusal<T>(result: &Result<T, CommandError>) -> (Option<&str>, &str) {
    match result {
        Err(CommandError::Refused { field, message, .. }) => (field.as_deref(), message),
        _ => panic!("not a refusal"),
    }
}

/// What was synced about `who` since `head`.
async fn synced_about(w: &World, who: &Person, head: i64) -> Vec<Synced> {
    let mut synced = w.synced_since(head).await;
    synced.retain(|s| s.model_id == who.id);
    synced
}

fn grace() -> ProfileInput {
    ProfileInput {
        first_name: " Grace ".to_owned(),
        last_name: "Hopper".to_owned(),
        image: Patch::Set(None),
        product_updates: false,
    }
}

mod choosing_a_username {
    use super::*;

    /// Una picked a handle, typed in capitals.
    async fn una_picked_one(w: &World) -> (Person, String) {
        let una = w.a_person("Una", Role::Member).await;
        // Each test has its own database, so a fixed handle is free.
        let handle = "una.hopper".to_owned();
        update_username(&w.pool, &una.ctx(), &handle.to_uppercase())
            .await
            .expect("a username");
        (una, handle)
    }

    #[tokio::test]
    async fn stores_it_in_lower_case_still_available_to_its_holder() {
        let Some((db, w)) = a_workspace().await else {
            return;
        };
        let (una, handle) = una_picked_one(&w).await;
        let mut conn = w.pool.acquire().await.expect("a connection");
        let check = check_username(&mut conn, &una.ctx(), &handle)
            .await
            .expect("a check");
        drop(conn);
        assert_eq!(
            (check.username.as_str(), check.available),
            (handle.as_str(), true)
        );
        done(db, w).await;
    }

    #[tokio::test]
    async fn shows_it_as_taken_to_everyone_else() {
        let Some((db, w)) = a_workspace().await else {
            return;
        };
        let (_, handle) = una_picked_one(&w).await;
        let ben = w.a_person("Ben", Role::Member).await;
        let mut conn = w.pool.acquire().await.expect("a connection");
        let check = check_username(&mut conn, &ben.ctx(), &handle)
            .await
            .expect("a check");
        drop(conn);
        assert!(!check.available);
        done(db, w).await;
    }

    #[tokio::test]
    async fn refuses_a_username_someone_else_has() {
        let Some((db, w)) = a_workspace().await else {
            return;
        };
        let (_, handle) = una_picked_one(&w).await;
        let ben = w.a_person("Ben", Role::Member).await;
        let taken = update_username(&w.pool, &ben.ctx(), &handle).await;
        assert_eq!(outcome(&taken), "conflict");
        assert_eq!(
            refusal(&taken),
            (Some("username"), "That username is taken")
        );
        done(db, w).await;
    }

    #[tokio::test]
    async fn refuses_a_username_thats_too_short() {
        let Some((db, w)) = a_workspace().await else {
            return;
        };
        let ben = w.a_person("Ben", Role::Member).await;
        let short = update_username(&w.pool, &ben.ctx(), "x").await;
        assert_eq!(refusal(&short), (None, "At least 2 characters"));
        let mut conn = w.pool.acquire().await.expect("a connection");
        let check = check_username(&mut conn, &ben.ctx(), "a b").await;
        drop(conn);
        assert_eq!(outcome(&check), "validation");
        done(db, w).await;
    }

    #[tokio::test]
    async fn syncs_the_new_username_to_the_workspace() {
        let Some((db, w)) = a_workspace().await else {
            return;
        };
        let head = w.sync_head().await;
        let (una, handle) = una_picked_one(&w).await;
        let synced = synced_about(&w, &una, head).await;
        let last = synced.last().expect("a sync action");
        assert_eq!((last.model.as_str(), last.action.as_str()), ("user", "U"));
        assert_eq!(last.groups, [groups::workspace(w.workspace_id)]);
        assert_eq!(last.data, Some(json!({ "username": handle })));
        done(db, w).await;
    }

    #[tokio::test]
    async fn syncs_nothing_when_the_username_stays_the_same() {
        let Some((db, w)) = a_workspace().await else {
            return;
        };
        let (una, handle) = una_picked_one(&w).await;
        let head = w.sync_head().await;
        update_username(&w.pool, &una.ctx(), &handle)
            .await
            .expect("kept");
        assert_eq!(synced_about(&w, &una, head).await, Vec::<Synced>::new());
        done(db, w).await;
    }
}

mod a_profile_change {
    use super::*;

    #[tokio::test]
    async fn reaches_teammates_through_the_workspace_sync_stream() {
        let Some((db, w)) = a_workspace().await else {
            return;
        };
        let someone = w.a_person("Profile", Role::Member).await;
        let head = w.sync_head().await;
        update_profile(&w.pool, &someone.ctx(), &grace())
            .await
            .expect("saved");
        let synced = synced_about(&w, &someone, head).await;
        let last = synced.last().expect("a sync action");
        assert_eq!((last.model.as_str(), last.action.as_str()), ("user", "U"));
        assert_eq!(last.groups, [groups::workspace(w.workspace_id)]);
        let data = last.data.clone().expect("the user");
        assert_eq!(data["id"], json!(someone.id));
        assert_eq!(data["name"], json!("Grace Hopper"));
        assert_eq!(data["displayName"], json!("Grace"));
        assert_eq!(data["role"], json!("member"));
        done(db, w).await;
    }

    #[tokio::test]
    async fn reaches_every_workspace_the_person_is_in() {
        // Given someone in two workspaces
        let Some((db, w)) = a_workspace().await else {
            return;
        };
        let other = a_world(&w.pool, "Elsewhere").await;
        let someone = w.a_person("Profile", Role::Member).await;
        sqlx::query(
            "insert into member (id, workspace_id, principal_id, role) values ($1, $2, $3, 'guest')",
        )
        .bind(Uuid::now_v7())
        .bind(other.workspace_id)
        .bind(someone.id)
        .execute(&w.pool)
        .await
        .expect("a guest elsewhere");
        let (here, there) = (w.sync_head().await, other.sync_head().await);
        // When they change their name
        update_profile(&w.pool, &someone.ctx(), &grace())
            .await
            .expect("saved");
        // Then each workspace hears it, with the role they have there
        let elsewhere = synced_about(&other, &someone, there).await;
        assert_eq!(synced_about(&w, &someone, here).await.len(), 1);
        assert_eq!(elsewhere.len(), 1);
        assert_eq!(elsewhere[0].groups, [groups::workspace(other.workspace_id)]);
        assert_eq!(
            elsewhere[0].data.as_ref().map(|d| d["role"].clone()),
            Some(json!("guest"))
        );
        done(db, w).await;
    }

    #[tokio::test]
    async fn completes_the_profile_step_of_onboarding() {
        let Some((db, w)) = a_workspace().await else {
            return;
        };
        let someone = w.a_person("Profile", Role::Member).await;
        let input = ProfileInput {
            image: Patch::Set(Some("https://example.com/grace.png".to_owned())),
            product_updates: true,
            ..grace()
        };
        let user = update_profile(&w.pool, &someone.ctx(), &input)
            .await
            .expect("saved");
        assert_eq!(user.name, "Grace Hopper");
        assert_eq!(user.image.as_deref(), Some("https://example.com/grace.png"));
        assert!(user.product_updates);
        assert!(user.profile_completed_at.is_some());
        done(db, w).await;
    }

    #[tokio::test]
    async fn refuses_a_blank_first_name() {
        let Some((db, w)) = a_workspace().await else {
            return;
        };
        let input = ProfileInput {
            first_name: "  ".to_owned(),
            ..grace()
        };
        let saved = update_profile(&w.pool, &w.owner.ctx(), &input).await;
        assert_eq!(refusal(&saved), (Some("firstName"), "Required"));
        done(db, w).await;
    }

    #[tokio::test]
    async fn refuses_a_picture_address_over_500_characters() {
        let Some((db, w)) = a_workspace().await else {
            return;
        };
        let input = ProfileInput {
            image: Patch::Set(Some("x".repeat(501))),
            ..grace()
        };
        let saved = update_profile(&w.pool, &w.owner.ctx(), &input).await;
        assert_eq!(
            refusal(&saved),
            (
                Some("image"),
                "Too big: expected string to have <=500 characters"
            )
        );
        done(db, w).await;
    }

    #[tokio::test]
    async fn needs_the_picture_even_when_it_is_none() {
        let Some((db, w)) = a_workspace().await else {
            return;
        };
        let input = ProfileInput {
            image: Patch::Keep,
            ..grace()
        };
        let saved = update_profile(&w.pool, &w.owner.ctx(), &input).await;
        assert_eq!(outcome(&saved), "validation");
        done(db, w).await;
    }
}

mod a_time_zone {
    use super::*;

    fn zone(z: &str) -> TimeZoneInput {
        TimeZoneInput {
            time_zone: z.to_owned(),
        }
    }

    #[tokio::test]
    async fn is_shown_to_teammates_so_they_see_the_persons_local_time() {
        let Some((db, w)) = a_workspace().await else {
            return;
        };
        let someone = w.a_person("Traveller", Role::Member).await;
        let head = w.sync_head().await;
        let saved = update_time_zone(&w.pool, &someone.ctx(), &zone("Asia/Tashkent"))
            .await
            .expect("saved");
        assert_eq!(saved.time_zone, "Asia/Tashkent");
        let synced = synced_about(&w, &someone, head).await;
        assert_eq!(synced.len(), 1);
        assert_eq!(synced[0].data, Some(json!({ "timeZone": "Asia/Tashkent" })));
        done(db, w).await;
    }

    #[tokio::test]
    async fn that_didnt_change_isnt_synced_again() {
        let Some((db, w)) = a_workspace().await else {
            return;
        };
        let someone = w.a_person("Traveller", Role::Member).await;
        update_time_zone(&w.pool, &someone.ctx(), &zone("Europe/Berlin"))
            .await
            .expect("saved");
        let head = w.sync_head().await;
        update_time_zone(&w.pool, &someone.ctx(), &zone("Europe/Berlin"))
            .await
            .expect("kept");
        assert_eq!(synced_about(&w, &someone, head).await, Vec::<Synced>::new());
        done(db, w).await;
    }

    #[tokio::test]
    async fn must_be_one_the_server_knows() {
        let Some((db, w)) = a_workspace().await else {
            return;
        };
        let saved = update_time_zone(&w.pool, &w.owner.ctx(), &zone("Mars/Base")).await;
        assert_eq!(refusal(&saved), (Some("timeZone"), "Unknown time zone"));
        done(db, w).await;
    }
}

mod appearance_settings {
    use super::*;

    async fn stored(w: &World, who: &Person) -> Value {
        sqlx::query_scalar(r#"select preferences from "user" where id = $1"#)
            .bind(who.id)
            .fetch_one(&w.pool)
            .await
            .expect("the settings")
    }

    #[tokio::test]
    async fn merge_a_change_into_what_was_saved() {
        let Some((db, w)) = a_workspace().await else {
            return;
        };
        let dark = PreferencesPatch {
            appearance: Some("dark".to_owned()),
            ..PreferencesPatch::default()
        };
        let violet = PreferencesPatch {
            accent: Some("violet".to_owned()),
            ..PreferencesPatch::default()
        };
        update_preferences(&w.pool, &w.owner.ctx(), &dark)
            .await
            .expect("dark");
        let prefs = update_preferences(&w.pool, &w.owner.ctx(), &violet)
            .await
            .expect("violet");
        assert_eq!(prefs.appearance, Appearance::Dark);
        assert_eq!(prefs.accent, Accent::Violet);
        let saved = stored(&w, &w.owner).await;
        assert_eq!(
            (saved["appearance"].clone(), saved["accent"].clone()),
            (json!("dark"), json!("violet"))
        );
        done(db, w).await;
    }

    #[tokio::test]
    async fn are_private_so_nothing_syncs() {
        let Some((db, w)) = a_workspace().await else {
            return;
        };
        let head = w.sync_head().await;
        let compact = PreferencesPatch {
            density: Some("compact".to_owned()),
            ..PreferencesPatch::default()
        };
        update_preferences(&w.pool, &w.owner.ctx(), &compact)
            .await
            .expect("saved");
        assert_eq!(w.synced_since(head).await, Vec::<Synced>::new());
        done(db, w).await;
    }

    #[tokio::test]
    async fn refuse_an_accent_that_doesnt_exist() {
        let Some((db, w)) = a_workspace().await else {
            return;
        };
        let mauve = PreferencesPatch {
            accent: Some("mauve".to_owned()),
            ..PreferencesPatch::default()
        };
        let saved = update_preferences(&w.pool, &w.owner.ctx(), &mauve).await;
        assert_eq!(
            refusal(&saved),
            (
                Some("accent"),
                "Invalid option: expected one of \"neutral\"|\"blue\"|\"violet\"|\"rose\"|\"orange\"|\"green\"|\"teal\""
            )
        );
        done(db, w).await;
    }

    #[tokio::test]
    async fn keep_a_team_order_and_refuse_one_with_an_id_that_isnt_one() {
        let Some((db, w)) = a_workspace().await else {
            return;
        };
        let team = Uuid::now_v7().to_string();
        let order = |ids: &[&str]| PreferencesPatch {
            team_order: Some(ids.iter().map(|s| (*s).to_owned()).collect()),
            ..PreferencesPatch::default()
        };
        let kept = update_preferences(&w.pool, &w.owner.ctx(), &order(&[&team]))
            .await
            .expect("kept");
        assert_eq!(kept.team_order, vec![team.clone()]);
        let bad = update_preferences(&w.pool, &w.owner.ctx(), &order(&[&team, "nope"])).await;
        assert_eq!(refusal(&bad), (Some("teamOrder.1"), "Invalid UUID"));
        assert_eq!(stored(&w, &w.owner).await["teamOrder"], json!([team]));
        done(db, w).await;
    }
}
