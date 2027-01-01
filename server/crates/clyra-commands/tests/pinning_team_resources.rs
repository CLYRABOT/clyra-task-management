//! Pinning links, issues and projects to a team's home page, and unpinning them. Needs
//! `DATABASE_URL`.

use clyra_commands::{CommandError, PinInput, groups, pin_team_resource, unpin_team_resource};
use clyra_domain::Role;
use clyra_testing::{FreshDatabase, Person, World, a_world, outcome};
use serde_json::{Value, json};
use uuid::Uuid;

struct Home {
    db: FreshDatabase,
    w: World,
    team: Uuid,
    other: Uuid,
}

async fn a_team_home() -> Option<Home> {
    let db = FreshDatabase::migrated().await?;
    let w = a_world(&db.pool(4), "Home").await;
    let team = w.a_team("Engineering", "ENG").await;
    let other = w.a_team("Ops", "OPS").await;
    Some(Home { db, w, team, other })
}

async fn done(h: Home) {
    h.w.pool.close().await;
    h.db.drop_now().await;
}

fn refusal<T>(result: &Result<T, CommandError>) -> (Option<&str>, &str) {
    match result {
        Err(CommandError::Refused { field, message, .. }) => (field.as_deref(), message),
        _ => panic!("not a refusal"),
    }
}

fn a_link(url: &str) -> PinInput {
    PinInput {
        kind: Some("link".to_owned()),
        url: Some(url.to_owned()),
        ..PinInput::default()
    }
}

fn a_target(kind: &str, id: Uuid) -> PinInput {
    PinInput {
        kind: Some(kind.to_owned()),
        target_id: Some(id.to_string()),
        ..PinInput::default()
    }
}

async fn pin(h: &Home, by: &Person, input: &PinInput) -> Result<Value, CommandError> {
    pin_team_resource(&h.w.pool, &by.ctx(), h.w.workspace_id, h.team, input).await
}

/// A live project that `team` works on.
async fn a_project_of(w: &World, team: Uuid) -> Uuid {
    let id = Uuid::now_v7();
    sqlx::query("insert into project (id, workspace_id, name) values ($1, $2, 'Launch')")
        .bind(id)
        .bind(w.workspace_id)
        .execute(&w.pool)
        .await
        .expect("a project");
    sqlx::query("insert into project_team (project_id, team_id, workspace_id) values ($1, $2, $3)")
        .bind(id)
        .bind(team)
        .bind(w.workspace_id)
        .execute(&w.pool)
        .await
        .expect("the project's team");
    id
}

mod pinning {
    use super::*;

    #[tokio::test]
    async fn pins_a_link_adding_https_when_its_missing() {
        let Some(h) = a_team_home().await else {
            return;
        };
        let input = PinInput {
            title: Some(" Runbook ".to_owned()),
            ..a_link("docs.example.com/runbook")
        };
        let link = pin(&h, &h.w.owner, &input).await.expect("pinned");
        assert_eq!(link["kind"], json!("link"));
        assert_eq!(link["url"], json!("https://docs.example.com/runbook"));
        assert_eq!(link["title"], json!("Runbook"));
        done(h).await;
    }

    #[tokio::test]
    async fn puts_each_new_pin_after_the_last_one() {
        let Some(h) = a_team_home().await else {
            return;
        };
        let link = pin(&h, &h.w.owner, &a_link("https://first.dev"))
            .await
            .expect("pinned");
        let issue = h.w.an_issue(h.team, "Pin me").await;
        let next = pin(&h, &h.w.owner, &a_target("issue", issue))
            .await
            .expect("pinned");
        assert_eq!(link["sortOrder"], json!(0));
        assert_eq!(next["sortOrder"], json!(1));
        done(h).await;
    }

    #[tokio::test]
    async fn refuses_pinning_the_same_issue_twice() {
        let Some(h) = a_team_home().await else {
            return;
        };
        let issue = h.w.an_issue(h.team, "Pin once").await;
        pin(&h, &h.w.owner, &a_target("issue", issue))
            .await
            .expect("pinned");
        let again = pin(&h, &h.w.owner, &a_target("issue", issue)).await;
        assert_eq!(outcome(&again), "conflict");
        assert_eq!(refusal(&again).1, "That's already pinned");
        done(h).await;
    }

    #[tokio::test]
    async fn pins_one_of_the_teams_projects() {
        let Some(h) = a_team_home().await else {
            return;
        };
        let project = a_project_of(&h.w, h.team).await;
        assert_eq!(
            outcome(&pin(&h, &h.w.owner, &a_target("project", project)).await),
            "ok"
        );
        done(h).await;
    }

    #[tokio::test]
    async fn syncs_a_pin_to_the_team_only() {
        let Some(h) = a_team_home().await else {
            return;
        };
        let head = h.w.sync_head().await;
        let link = pin(&h, &h.w.owner, &a_link("https://synced.dev"))
            .await
            .expect("pinned");
        let synced = h.w.synced_since(head).await;
        assert_eq!(synced.len(), 1);
        assert_eq!(synced[0].groups, [groups::team(h.team)]);
        assert_eq!(synced[0].data.as_ref(), Some(&link));
        done(h).await;
    }

    #[tokio::test]
    async fn refuses_another_teams_issue() {
        let Some(h) = a_team_home().await else {
            return;
        };
        let foreign = h.w.an_issue(h.other, "Not ours").await;
        let pinned = pin(&h, &h.w.owner, &a_target("issue", foreign)).await;
        assert_eq!(
            refusal(&pinned),
            (Some("targetId"), "Pin an issue of this team")
        );
        done(h).await;
    }

    #[tokio::test]
    async fn refuses_another_teams_project() {
        let Some(h) = a_team_home().await else {
            return;
        };
        let elsewhere = a_project_of(&h.w, h.other).await;
        let pinned = pin(&h, &h.w.owner, &a_target("project", elsewhere)).await;
        assert_eq!(
            refusal(&pinned),
            (Some("targetId"), "Pin a project this team works on")
        );
        done(h).await;
    }

    #[tokio::test]
    async fn refuses_a_link_that_isnt_http() {
        let Some(h) = a_team_home().await else {
            return;
        };
        let pinned = pin(&h, &h.w.owner, &a_link("javascript:alert(1)")).await;
        assert_eq!(
            refusal(&pinned),
            (Some("url"), "Enter a web address, like https://example.com")
        );
        done(h).await;
    }

    #[tokio::test]
    async fn refuses_a_kind_it_doesnt_know() {
        let Some(h) = a_team_home().await else {
            return;
        };
        let input = PinInput {
            kind: Some("doc".to_owned()),
            ..PinInput::default()
        };
        let pinned = pin(&h, &h.w.owner, &input).await;
        assert_eq!(
            refusal(&pinned),
            (
                Some("kind"),
                "Invalid discriminator value. Expected 'link' | 'issue' | 'project'"
            )
        );
        done(h).await;
    }

    #[tokio::test]
    async fn refuses_guests() {
        let Some(h) = a_team_home().await else {
            return;
        };
        let guest = h.w.a_person("Guest", Role::Guest).await;
        let pinned = pin(&h, &guest, &a_link("https://x.dev")).await;
        assert_ne!(outcome(&pinned), "ok");
        done(h).await;
    }

    #[tokio::test]
    async fn stops_at_fifty_pins() {
        let Some(h) = a_team_home().await else {
            return;
        };
        for n in 0..50 {
            pin(&h, &h.w.owner, &a_link(&format!("https://p{n}.dev")))
                .await
                .expect("pinned");
        }
        let one_more = pin(&h, &h.w.owner, &a_link("https://p50.dev")).await;
        assert_eq!(
            refusal(&one_more),
            (None, "A team can pin up to 50 resources")
        );
        done(h).await;
    }
}

mod unpinning {
    use super::*;

    #[tokio::test]
    async fn refuses_a_team_that_doesnt_hold_the_pin() {
        let Some(h) = a_team_home().await else {
            return;
        };
        let link = pin(&h, &h.w.owner, &a_link("https://a.dev"))
            .await
            .expect("pinned");
        let id: Uuid = serde_json::from_value(link["id"].clone()).expect("an id");
        let unpin =
            unpin_team_resource(&h.w.pool, &h.w.owner.ctx(), h.w.workspace_id, h.other, id).await;
        assert_eq!(outcome(&unpin), "not_found");
        done(h).await;
    }

    #[tokio::test]
    async fn removes_the_pin_for_everyone_on_the_team() {
        let Some(h) = a_team_home().await else {
            return;
        };
        let link = pin(&h, &h.w.owner, &a_link("https://b.dev"))
            .await
            .expect("pinned");
        let id: Uuid = serde_json::from_value(link["id"].clone()).expect("an id");
        let head = h.w.sync_head().await;
        unpin_team_resource(&h.w.pool, &h.w.owner.ctx(), h.w.workspace_id, h.team, id)
            .await
            .expect("unpinned");
        let left: i64 = sqlx::query_scalar("select count(*) from team_resource where id = $1")
            .bind(id)
            .fetch_one(&h.w.pool)
            .await
            .expect("the pins");
        assert_eq!(left, 0);
        let synced = h.w.synced_since(head).await;
        assert_eq!(
            (synced[0].action.as_str(), synced[0].groups.clone()),
            ("D", vec![groups::team(h.team)])
        );
        done(h).await;
    }
}
