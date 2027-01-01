//! Who sees a private sub-team besides its members: closed to everyone else, or open to the
//! parent's members (restricted). Needs `DATABASE_URL`.

use clyra_commands::{CommandError, SubAccessInput, join_team, load_actor, set_team_sub_access};
use clyra_domain::{Role, TeamMemberRole};
use clyra_testing::{FreshDatabase, Person, Synced, TeamSetup, World, a_world, outcome};
use serde_json::{Value, json};
use uuid::Uuid;

/// Security (private; Mate is on it) with the Red team created under it, so private and closed.
/// Outsider and Guest are in the workspace but not on Security.
struct Given {
    db: FreshDatabase,
    w: World,
    mate: Person,
    outsider: Person,
    guest: Person,
    security: Uuid,
    red: Uuid,
}

async fn a_private_parent_with_a_sub_team() -> Option<Given> {
    let db = FreshDatabase::migrated().await?;
    let w = a_world(&db.pool(4), "Private tree").await;
    let mate = w.a_person("Mate", Role::Member).await;
    let outsider = w.a_person("Outsider", Role::Member).await;
    let guest = w.a_person("Guest", Role::Guest).await;
    let private = TeamSetup {
        private: true,
        ..TeamSetup::default()
    };
    let security = w.a_team_with("Security", "SEC", &private).await;
    let under = TeamSetup {
        private: true,
        parent_id: Some(security),
        ..TeamSetup::default()
    };
    let red = w.a_team_with("Red team", "RED", &under).await;
    w.add_to_team(security, &mate, TeamMemberRole::Member).await;
    Some(Given {
        db,
        w,
        mate,
        outsider,
        guest,
        security,
        red,
    })
}

async fn done(g: Given) {
    g.w.pool.close().await;
    g.db.drop_now().await;
}

async fn set_access(
    g: &Given,
    by: &Person,
    team: Uuid,
    access: &str,
) -> Result<Value, CommandError> {
    let input = SubAccessInput {
        sub_access: access.to_owned(),
    };
    set_team_sub_access(&g.w.pool, &by.ctx(), g.w.workspace_id, team, &input).await
}

async fn sees(w: &World, who: &Person, team: Uuid) -> bool {
    let mut conn = w.pool.acquire().await.expect("a connection");
    let actor = load_actor(&mut conn, w.workspace_id, &who.who())
        .await
        .expect("an actor");
    actor.sees_team(team)
}

fn refusal<T>(result: &Result<T, CommandError>) -> (&str, Option<&str>) {
    match result {
        Err(CommandError::Refused { message, field, .. }) => (message, field.as_deref()),
        _ => panic!("not a refusal"),
    }
}

mod closed {
    use super::*;

    #[tokio::test]
    async fn is_hidden_from_the_parents_members() {
        let Some(g) = a_private_parent_with_a_sub_team().await else {
            return;
        };
        assert!(!sees(&g.w, &g.mate, g.red).await);
        assert!(sees(&g.w, &g.mate, g.security).await);
        done(g).await;
    }

    #[tokio::test]
    async fn closes_again_after_being_opened() {
        let Some(g) = a_private_parent_with_a_sub_team().await else {
            return;
        };
        let owner = g.w.owner.clone();
        set_access(&g, &owner, g.red, "restricted")
            .await
            .expect("opened");
        let team = set_access(&g, &owner, g.red, "private")
            .await
            .expect("closed");
        assert_eq!(team["subAccess"], json!("private"));
        assert!(!sees(&g.w, &g.mate, g.red).await);
        done(g).await;
    }
}

mod restricted {
    use super::*;

    #[tokio::test]
    async fn opens_it_to_the_parents_members() {
        let Some(g) = a_private_parent_with_a_sub_team().await else {
            return;
        };
        let owner = g.w.owner.clone();
        let team = set_access(&g, &owner, g.red, "restricted")
            .await
            .expect("opened");
        assert_eq!(team["subAccess"], json!("restricted"));
        assert!(sees(&g.w, &g.mate, g.red).await);
        done(g).await;
    }

    #[tokio::test]
    async fn keeps_it_hidden_from_members_who_arent_on_the_parent_and_from_guests() {
        let Some(g) = a_private_parent_with_a_sub_team().await else {
            return;
        };
        let owner = g.w.owner.clone();
        set_access(&g, &owner, g.red, "restricted")
            .await
            .expect("opened");
        assert!(!sees(&g.w, &g.outsider, g.red).await);
        assert!(!sees(&g.w, &g.guest, g.red).await);
        done(g).await;
    }

    #[tokio::test]
    async fn lets_the_parents_members_join() {
        let Some(g) = a_private_parent_with_a_sub_team().await else {
            return;
        };
        let before = join_team(&g.w.pool, &g.mate.ctx(), g.w.workspace_id, g.red).await;
        assert_eq!(outcome(&before), "not_found");
        let owner = g.w.owner.clone();
        set_access(&g, &owner, g.red, "restricted")
            .await
            .expect("opened");
        let after = join_team(&g.w.pool, &g.mate.ctx(), g.w.workspace_id, g.red).await;
        assert_eq!(outcome(&after), "ok");
        done(g).await;
    }

    #[tokio::test]
    async fn tells_everyones_apps_to_recheck_access_and_syncs_the_setting() {
        let Some(g) = a_private_parent_with_a_sub_team().await else {
            return;
        };
        let head = g.w.sync_head().await;
        let owner = g.w.owner.clone();
        set_access(&g, &owner, g.red, "restricted")
            .await
            .expect("opened");
        let synced = g.w.synced_since(head).await;
        let team: Vec<&Synced> = synced.iter().filter(|s| s.model == "team").collect();
        assert_eq!(team.len(), 1);
        assert_eq!(team[0].data, Some(json!({ "subAccess": "restricted" })));
        assert_eq!(team[0].groups, [format!("team:{}", g.red)]);
        let regrouped: Vec<&Vec<String>> = synced
            .iter()
            .filter(|s| s.action == "G" && s.model_id == g.red)
            .map(|s| &s.groups)
            .collect();
        for p in [&g.mate, &g.outsider, &g.guest, &g.w.owner] {
            assert!(regrouped.contains(&&vec![format!("user:{}", p.id)]));
        }
        done(g).await;
    }

    #[tokio::test]
    async fn is_audited_with_what_changed() {
        let Some(g) = a_private_parent_with_a_sub_team().await else {
            return;
        };
        let owner = g.w.owner.clone();
        set_access(&g, &owner, g.red, "restricted")
            .await
            .expect("opened");
        let audited: Value = sqlx::query_scalar(
            "select metadata from audit_entry
              where workspace_id = $1 and type = 'team.updated' order by created_at desc limit 1",
        )
        .bind(g.w.workspace_id)
        .fetch_one(&g.w.pool)
        .await
        .expect("the audit entry");
        assert_eq!(
            audited,
            json!({
                "teamId": g.red,
                "from": { "subAccess": "private" },
                "to": { "subAccess": "restricted" },
            })
        );
        done(g).await;
    }
}

mod the_setting {
    use super::*;

    #[tokio::test]
    async fn is_only_for_private_sub_teams() {
        let Some(g) = a_private_parent_with_a_sub_team().await else {
            return;
        };
        let owner = g.w.owner.clone();
        let top_level = set_access(&g, &owner, g.security, "private").await;
        assert_eq!(
            refusal(&top_level),
            (
                "Only private sub-teams have this setting",
                Some("subAccess")
            )
        );
        let web = g.w.a_team("Web", "WEB").await;
        let public = TeamSetup {
            parent_id: Some(web),
            ..TeamSetup::default()
        };
        let ui = g.w.a_team_with("UI", "UI", &public).await;
        let public_sub = set_access(&g, &owner, ui, "restricted").await;
        assert_eq!(
            refusal(&public_sub).0,
            "Only private sub-teams have this setting"
        );
        done(g).await;
    }

    #[tokio::test]
    async fn is_restricted_or_private() {
        let Some(g) = a_private_parent_with_a_sub_team().await else {
            return;
        };
        let owner = g.w.owner.clone();
        let open = set_access(&g, &owner, g.red, "open").await;
        assert_eq!(
            refusal(&open),
            (
                "Invalid option: expected one of \"restricted\"|\"private\"",
                Some("subAccess")
            )
        );
        done(g).await;
    }

    #[tokio::test]
    async fn is_for_the_teams_owners_and_hidden_from_those_who_cant_see_it() {
        let Some(g) = a_private_parent_with_a_sub_team().await else {
            return;
        };
        let mate = g.mate.clone();
        let outsider = set_access(&g, &mate, g.red, "restricted").await;
        assert_eq!(outcome(&outsider), "not_found");
        g.w.add_to_team(g.red, &g.mate, TeamMemberRole::Member)
            .await;
        let member = set_access(&g, &mate, g.red, "restricted").await;
        assert_eq!(outcome(&member), "forbidden");
        done(g).await;
    }

    #[tokio::test]
    async fn changes_nothing_when_it_already_is_what_was_asked() {
        let Some(g) = a_private_parent_with_a_sub_team().await else {
            return;
        };
        let head = g.w.sync_head().await;
        let owner = g.w.owner.clone();
        set_access(&g, &owner, g.red, "private")
            .await
            .expect("unchanged");
        assert_eq!(g.w.synced_since(head).await, Vec::<Synced>::new());
        done(g).await;
    }
}
