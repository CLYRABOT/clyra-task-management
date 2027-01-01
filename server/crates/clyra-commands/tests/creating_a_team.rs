//! Creating a team (T5, T19, T20): who may, what it starts with, what it copies, and where it
//! sits in the tree. Needs `DATABASE_URL`.

use clyra_commands::{
    Capabilities, CommandContext, CommandError, CreateTeamInput, create_team, groups,
};
use clyra_domain::Role;
use clyra_testing::{FreshDatabase, Person, TeamSetup, World, a_world, outcome};
use serde_json::{Value, json};
use uuid::Uuid;

async fn a_workspace() -> Option<(FreshDatabase, World)> {
    let db = FreshDatabase::migrated().await?;
    let world = a_world(&db.pool(4), "Creating").await;
    Some((db, world))
}

async fn done(db: FreshDatabase, w: World) {
    w.pool.close().await;
    db.drop_now().await;
}

fn team(name: &str, key: &str) -> CreateTeamInput {
    CreateTeamInput {
        name: name.to_owned(),
        key: key.to_owned(),
        ..CreateTeamInput::default()
    }
}

async fn create(w: &World, by: &Person, input: &CreateTeamInput) -> Result<Value, CommandError> {
    create_team(&w.pool, &by.ctx(), w.workspace_id, input).await
}

fn id_of(team: &Value) -> Uuid {
    serde_json::from_value(team["id"].clone()).expect("a team id")
}

fn refusal<T>(result: &Result<T, CommandError>) -> (&str, Option<&str>) {
    match result {
        Err(CommandError::Refused { message, field, .. }) => (message, field.as_deref()),
        _ => panic!("not a refusal"),
    }
}

/// Settings → Features → Team creation (its command isn't ported yet, so it's written here).
async fn limit_team_creation(w: &World, to: &str) {
    sqlx::query("update workspace set features = jsonb_build_object('teamCreation', $2::text) where id = $1")
        .bind(w.workspace_id)
        .bind(to)
        .execute(&w.pool)
        .await
        .expect("features");
}

async fn names(w: &World, sql: &str, team: Uuid) -> Vec<String> {
    sqlx::query_scalar(sql)
        .bind(team)
        .fetch_all(&w.pool)
        .await
        .expect("rows")
}

mod who_may_create_teams {
    use super::*;

    #[tokio::test]
    async fn lets_members_create_teams_by_default() {
        let Some((db, w)) = a_workspace().await else {
            return;
        };
        let member = w.a_person("Member", Role::Member).await;
        assert_eq!(
            outcome(&create(&w, &member, &team("Mobile", "MOB")).await),
            "ok"
        );
        done(db, w).await;
    }

    #[tokio::test]
    async fn never_lets_guests_create_teams() {
        let Some((db, w)) = a_workspace().await else {
            return;
        };
        let guest = w.a_person("Guest", Role::Guest).await;
        let made = create(&w, &guest, &team("Guests", "GST")).await;
        assert_eq!(outcome(&made), "forbidden");
        done(db, w).await;
    }

    #[tokio::test]
    async fn stops_members_creating_teams_once_admins_limit_it_to_themselves() {
        let Some((db, w)) = a_workspace().await else {
            return;
        };
        let member = w.a_person("Member", Role::Member).await;
        limit_team_creation(&w, "admins").await;
        let made = create(&w, &member, &team("Mobile", "MOB")).await;
        assert_eq!(outcome(&made), "forbidden");
        assert_eq!(refusal(&made).0, "Only workspace admins can create teams");
        done(db, w).await;
    }

    #[tokio::test]
    async fn still_lets_admins_create_teams_when_it_is_limited_to_them() {
        let Some((db, w)) = a_workspace().await else {
            return;
        };
        let admin = w.a_person("Admin", Role::Admin).await;
        limit_team_creation(&w, "admins").await;
        assert_eq!(
            outcome(&create(&w, &admin, &team("Ops", "OPS")).await),
            "ok"
        );
        assert_eq!(
            outcome(&create(&w, &w.owner, &team("Sec", "SEC")).await),
            "ok"
        );
        done(db, w).await;
    }
}

mod a_new_team {
    use super::*;

    #[tokio::test]
    async fn starts_with_the_default_workflow_and_its_creator_as_owner() {
        let Some((db, w)) = a_workspace().await else {
            return;
        };
        let ada = w.a_person("Ada", Role::Member).await;
        let made = create(&w, &ada, &team(" Mobile ", "mob"))
            .await
            .expect("made");
        assert_eq!(
            (made["name"].as_str(), made["key"].as_str()),
            (Some("Mobile"), Some("MOB"))
        );
        let id = id_of(&made);
        let states = names(
            &w,
            "select name from workflow_state where team_id = $1 order by position",
            id,
        )
        .await;
        assert_eq!(
            states,
            [
                "Backlog",
                "Todo",
                "In Progress",
                "In Review",
                "Done",
                "Canceled"
            ]
        );
        let members: Vec<(Uuid, String)> =
            sqlx::query_as("select principal_id, role::text from team_member where team_id = $1")
                .bind(id)
                .fetch_all(&w.pool)
                .await
                .expect("members");
        assert_eq!(members, [(ada.id, "owner".to_owned())]);
        done(db, w).await;
    }

    #[tokio::test]
    async fn tells_everyone_about_a_public_team_then_syncs_it_to_the_team() {
        let Some((db, w)) = a_workspace().await else {
            return;
        };
        let head = w.sync_head().await;
        let id = id_of(
            &create(&w, &w.owner, &team("Mobile", "MOB"))
                .await
                .expect("made"),
        );
        let synced = w.synced_since(head).await;
        let models: Vec<&str> = synced.iter().map(|s| s.model.as_str()).collect();
        assert_eq!(
            models,
            [
                "group",
                "team",
                "team_member",
                "workflow_state",
                "workflow_state",
                "workflow_state",
                "workflow_state",
                "workflow_state",
                "workflow_state"
            ]
        );
        assert_eq!(synced[0].groups, [groups::workspace(w.workspace_id)]);
        assert_eq!(synced[0].data, Some(json!({ "teamId": id })));
        assert!(synced[1..].iter().all(|s| s.groups == [groups::team(id)]));
        assert_eq!(
            synced[3].data.as_ref().map(|d| d["name"].clone()),
            Some(json!("Backlog"))
        );
        done(db, w).await;
    }

    #[tokio::test]
    async fn creates_a_private_team_as_invite_only_and_tells_only_its_creator() {
        let Some((db, w)) = a_workspace().await else {
            return;
        };
        let ada = w.a_person("Ada", Role::Member).await;
        let head = w.sync_head().await;
        let input = CreateTeamInput {
            private: Some(true),
            ..team("Quiet", "QUI")
        };
        let made = create(&w, &ada, &input).await.expect("made");
        assert_eq!(
            (made["private"].clone(), made["joinPolicy"].clone()),
            (json!(true), json!("invite"))
        );
        assert_eq!(w.synced_since(head).await[0].groups, [groups::user(ada.id)]);
        done(db, w).await;
    }

    #[tokio::test]
    async fn keeps_its_icon_color_and_time_zone() {
        let Some((db, w)) = a_workspace().await else {
            return;
        };
        let input = CreateTeamInput {
            icon: Some(" 🚀 ".into()),
            color: Some("#4F46E5".into()),
            time_zone: Some("Asia/Tashkent".into()),
            ..team("Rockets", "RKT")
        };
        let made = create(&w, &w.owner, &input).await.expect("made");
        assert_eq!(made["icon"], "🚀");
        assert_eq!(made["color"], "#4f46e5");
        assert_eq!(made["timeZone"], "Asia/Tashkent");
        done(db, w).await;
    }

    #[tokio::test]
    async fn refuses_a_time_zone_nobody_has_heard_of() {
        let Some((db, w)) = a_workspace().await else {
            return;
        };
        let input = CreateTeamInput {
            time_zone: Some("Mars/Base".into()),
            ..team("Mars", "MRS")
        };
        let made = create(&w, &w.owner, &input).await;
        assert_eq!(refusal(&made), ("Unknown time zone", Some("timeZone")));
        done(db, w).await;
    }

    #[tokio::test]
    async fn refuses_a_key_that_does_not_look_like_one() {
        let Some((db, w)) = a_workspace().await else {
            return;
        };
        let made = create(&w, &w.owner, &team("Numbers", "1AB")).await;
        assert_eq!(
            refusal(&made),
            ("2–5 letters or digits, starting with a letter", Some("key"))
        );
        done(db, w).await;
    }

    #[tokio::test]
    async fn refuses_a_key_another_team_has() {
        let Some((db, w)) = a_workspace().await else {
            return;
        };
        w.a_team("Engineering", "ENG").await;
        let made = create(&w, &w.owner, &team("Engines", "eng")).await;
        assert_eq!(outcome(&made), "conflict");
        assert_eq!(
            refusal(&made),
            ("Another team uses or used this key", Some("key"))
        );
        done(db, w).await;
    }

    #[tokio::test]
    async fn records_who_created_it_in_the_audit_log() {
        let Some((db, w)) = a_workspace().await else {
            return;
        };
        let id = id_of(
            &create(&w, &w.owner, &team("Mobile", "MOB"))
                .await
                .expect("made"),
        );
        let (kind, metadata): (String, Value) = sqlx::query_as(
            "select type, metadata from audit_entry where workspace_id = $1 and actor_id = $2",
        )
        .bind(w.workspace_id)
        .bind(w.owner.id)
        .fetch_one(&w.pool)
        .await
        .expect("an entry");
        assert_eq!(kind, "team.created");
        assert_eq!(
            metadata,
            json!({ "teamId": id, "key": "MOB", "private": false, "parentId": null })
        );
        done(db, w).await;
    }
}

mod copying_another_teams_setup {
    use super::*;

    /// A Source team with 3-week cycles, auto-close, an Icebox status and an Area label group,
    /// and Bob on it; then Ada creates Copy from it, in her own time zone.
    async fn a_copy() -> Option<(FreshDatabase, World, Person, Value)> {
        let (db, w) = a_workspace().await?;
        let ada = w.a_person("Ada", Role::Member).await;
        let bob = w.a_person("Bob", Role::Member).await;
        let source = w.a_team("Source", "SRC").await;
        w.add_to_team(source, &bob, clyra_domain::TeamMemberRole::Member)
            .await;
        sqlx::query(
            "update team set cycles_enabled = true, cycle_duration_weeks = 3,
                             auto_close_parent = true, time_zone = 'Europe/Berlin'
              where id = $1",
        )
        .bind(source)
        .execute(&w.pool)
        .await
        .expect("source rules");
        sqlx::query(
            "insert into workflow_state (id, workspace_id, team_id, name, type, color, position)
             values ($1, $2, $3, 'Icebox', 'backlog', '#888888', 99)",
        )
        .bind(Uuid::now_v7())
        .bind(w.workspace_id)
        .bind(source)
        .execute(&w.pool)
        .await
        .expect("a status");
        let group = Uuid::now_v7();
        sqlx::query(
            "insert into label (id, workspace_id, team_id, name, color, is_group, parent_id)
             values ($1, $3, $4, 'Area', '#111111', true, null),
                    ($2, $3, $4, 'API', '#222222', false, $1)",
        )
        .bind(group)
        .bind(Uuid::now_v7())
        .bind(w.workspace_id)
        .bind(source)
        .execute(&w.pool)
        .await
        .expect("labels");
        let input = CreateTeamInput {
            time_zone: Some("Asia/Tashkent".into()),
            copy_from_team_id: Some(source),
            ..team("Copy", "CPY")
        };
        let copy = create(&w, &ada, &input).await.expect("copied");
        Some((db, w, ada, copy))
    }

    #[tokio::test]
    async fn copies_the_cycle_and_workflow_rules_but_keeps_its_own_time_zone() {
        let Some((db, w, _, copy)) = a_copy().await else {
            return;
        };
        assert_eq!(copy["cyclesEnabled"], true);
        assert_eq!(copy["cycleDurationWeeks"], 3);
        assert_eq!(copy["autoCloseParent"], true);
        assert_eq!(copy["timeZone"], "Asia/Tashkent");
        done(db, w).await;
    }

    #[tokio::test]
    async fn copies_the_statuses_in_their_order() {
        let Some((db, w, _, copy)) = a_copy().await else {
            return;
        };
        let states = names(
            &w,
            "select name from workflow_state where team_id = $1 order by position",
            id_of(&copy),
        )
        .await;
        assert_eq!(
            states,
            [
                "Backlog",
                "Todo",
                "In Progress",
                "In Review",
                "Done",
                "Canceled",
                "Icebox"
            ]
        );
        done(db, w).await;
    }

    #[tokio::test]
    async fn copies_label_groups_with_their_labels() {
        let Some((db, w, _, copy)) = a_copy().await else {
            return;
        };
        let labels: Vec<(String, bool, Option<String>)> = sqlx::query_as(
            "select l.name, l.is_group, p.name from label l left join label p on p.id = l.parent_id
              where l.team_id = $1 order by l.name",
        )
        .bind(id_of(&copy))
        .fetch_all(&w.pool)
        .await
        .expect("labels");
        assert_eq!(
            labels,
            [
                ("API".to_owned(), false, Some("Area".to_owned())),
                ("Area".to_owned(), true, None),
            ]
        );
        done(db, w).await;
    }

    #[tokio::test]
    async fn never_copies_members_only_the_creator_is_on_the_new_team() {
        let Some((db, w, ada, copy)) = a_copy().await else {
            return;
        };
        let members: Vec<Uuid> =
            sqlx::query_scalar("select principal_id from team_member where team_id = $1")
                .bind(id_of(&copy))
                .fetch_all(&w.pool)
                .await
                .expect("members");
        assert_eq!(members, [ada.id]);
        done(db, w).await;
    }

    #[tokio::test]
    async fn refuses_copying_a_team_the_creator_cannot_see() {
        let Some((db, w)) = a_workspace().await else {
            return;
        };
        let bob = w.a_person("Bob", Role::Member).await;
        let hidden = w
            .a_team_with(
                "Hidden",
                "HID",
                &TeamSetup {
                    private: true,
                    ..TeamSetup::default()
                },
            )
            .await;
        let input = CreateTeamInput {
            copy_from_team_id: Some(hidden),
            ..team("Peek", "PEK")
        };
        let peek = create(&w, &bob, &input).await;
        assert_eq!(outcome(&peek), "not_found");
        assert_eq!(refusal(&peek), ("Team not found", Some("copyFromTeamId")));
        done(db, w).await;
    }
}

mod creating_a_sub_team {
    use super::*;

    fn under(parent: Uuid, name: &str, key: &str) -> CreateTeamInput {
        CreateTeamInput {
            parent_id: Some(parent),
            ..team(name, key)
        }
    }

    #[tokio::test]
    async fn puts_a_new_team_under_a_team_its_creator_is_on() {
        let Some((db, w)) = a_workspace().await else {
            return;
        };
        let platform = w.a_team("Platform", "PLT").await;
        let infra = create(&w, &w.owner, &under(platform, "Infra", "INF"))
            .await
            .expect("made");
        assert_eq!(infra["parentId"], json!(platform));
        done(db, w).await;
    }

    #[tokio::test]
    async fn asks_its_creator_to_join_the_parent_team_first() {
        let Some((db, w)) = a_workspace().await else {
            return;
        };
        let ada = w.a_person("Ada", Role::Member).await;
        let platform = w.a_team("Platform", "PLT").await;
        let made = create(&w, &ada, &under(platform, "Infra", "INF")).await;
        assert_eq!(
            refusal(&made),
            ("Join the parent team first", Some("parentId"))
        );
        done(db, w).await;
    }

    #[tokio::test]
    async fn hides_a_private_parent_from_those_who_cannot_see_it() {
        let Some((db, w)) = a_workspace().await else {
            return;
        };
        let ada = w.a_person("Ada", Role::Member).await;
        let secret = w
            .a_team_with(
                "Secret",
                "SEC",
                &TeamSetup {
                    private: true,
                    ..TeamSetup::default()
                },
            )
            .await;
        let made = create(&w, &ada, &under(secret, "Inner", "INN")).await;
        assert_eq!(outcome(&made), "not_found");
        assert_eq!(refusal(&made), ("Parent team not found", Some("parentId")));
        done(db, w).await;
    }

    #[tokio::test]
    async fn refuses_a_sub_team_of_a_sub_team_in_the_community_edition() {
        let Some((db, w)) = a_workspace().await else {
            return;
        };
        let platform = w.a_team("Platform", "PLT").await;
        let infra = id_of(
            &create(&w, &w.owner, &under(platform, "Infra", "INF"))
                .await
                .expect("made"),
        );
        let made = create(&w, &w.owner, &under(infra, "Network", "NET")).await;
        assert_eq!(
            refusal(&made),
            (
                "Sub-teams can't have sub-teams of their own",
                Some("parentId")
            )
        );
        done(db, w).await;
    }

    #[tokio::test]
    async fn nests_deeper_where_the_edition_allows_it() {
        let Some((db, w)) = a_workspace().await else {
            return;
        };
        let platform = w.a_team("Platform", "PLT").await;
        let infra = id_of(
            &create(&w, &w.owner, &under(platform, "Infra", "INF"))
                .await
                .expect("made"),
        );
        let mut ctx = CommandContext::new(w.owner.who());
        ctx.capabilities = Capabilities::default().with_max_team_depth(2);
        let network = create_team(
            &w.pool,
            &ctx,
            w.workspace_id,
            &under(infra, "Network", "NET"),
        )
        .await;
        assert_eq!(outcome(&network), "ok");
        done(db, w).await;
    }

    #[tokio::test]
    async fn refuses_a_retired_parent() {
        let Some((db, w)) = a_workspace().await else {
            return;
        };
        let old = w.a_team("Legacy", "LEG").await;
        w.retire(old).await;
        let made = create(&w, &w.owner, &under(old, "Infra", "INF")).await;
        assert_eq!(
            refusal(&made),
            ("A retired team can't take sub-teams", Some("parentId"))
        );
        done(db, w).await;
    }

    #[tokio::test]
    async fn makes_a_sub_team_of_a_private_team_private_too() {
        let Some((db, w)) = a_workspace().await else {
            return;
        };
        let secret = w
            .a_team_with(
                "Secret",
                "SEC",
                &TeamSetup {
                    private: true,
                    ..TeamSetup::default()
                },
            )
            .await;
        let inner = create(&w, &w.owner, &under(secret, "Inner", "INN"))
            .await
            .expect("made");
        assert_eq!(
            (inner["private"].clone(), inner["joinPolicy"].clone()),
            (json!(true), json!("invite"))
        );
        done(db, w).await;
    }
}
