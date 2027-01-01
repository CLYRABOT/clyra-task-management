//! A team's workflow statuses: adding, renaming and ordering them, and deleting one in favor of
//! another. Needs `DATABASE_URL`.

use clyra_commands::{
    CommandError, CreateStateInput, DeleteStateInput, StatePatch, create_workflow_state,
    delete_workflow_state, update_workflow_state,
};
use clyra_domain::{Role, TeamMemberRole, TeamPermission};
use clyra_testing::{FreshDatabase, Person, Synced, TeamSetup, World, a_world, outcome};
use serde_json::{Value, json};
use uuid::Uuid;

/// A team with the default workflow: Backlog, Todo, In Progress, In Review, Done, Canceled.
struct Given {
    db: FreshDatabase,
    w: World,
    team: Uuid,
}

async fn a_team() -> Option<Given> {
    let db = FreshDatabase::migrated().await?;
    let w = a_world(&db.pool(4), "Statuses").await;
    let team = w.a_team("Flow", "FLW").await;
    Some(Given { db, w, team })
}

async fn done(g: Given) {
    g.w.pool.close().await;
    g.db.drop_now().await;
}

/// The team's statuses as (name, position), in order.
async fn statuses(w: &World, team: Uuid) -> Vec<(String, i32)> {
    sqlx::query_as("select name, position from workflow_state where team_id = $1 order by position")
        .bind(team)
        .fetch_all(&w.pool)
        .await
        .expect("the statuses")
}

async fn named(w: &World, team: Uuid, name: &str) -> Uuid {
    sqlx::query_scalar("select id from workflow_state where team_id = $1 and name = $2")
        .bind(team)
        .bind(name)
        .fetch_one(&w.pool)
        .await
        .expect("the status")
}

fn new_status(team: Uuid, name: &str, kind: &str) -> CreateStateInput {
    CreateStateInput {
        id: Uuid::now_v7().to_string(),
        team_id: team.to_string(),
        name: name.to_owned(),
        kind: kind.to_owned(),
        color: "#22c55e".to_owned(),
    }
}

async fn add(g: &Given, by: &Person, name: &str, kind: &str) -> Result<Value, CommandError> {
    let input = new_status(g.team, name, kind);
    create_workflow_state(&g.w.pool, &by.ctx(), g.w.workspace_id, &input).await
}

async fn change(g: &Given, state: Uuid, patch: &StatePatch) -> Result<Value, CommandError> {
    update_workflow_state(&g.w.pool, &g.w.owner.ctx(), g.w.workspace_id, state, patch).await
}

fn to(position: f64) -> StatePatch {
    StatePatch {
        position: Some(position),
        ..StatePatch::default()
    }
}

async fn remove(g: &Given, state: Uuid, replacement: Uuid) -> Result<(), CommandError> {
    let input = DeleteStateInput {
        replacement_state_id: replacement.to_string(),
    };
    let ctx = g.w.owner.ctx();
    delete_workflow_state(&g.w.pool, &ctx, g.w.workspace_id, state, &input).await
}

fn refusal<T>(result: &Result<T, CommandError>) -> (&str, Option<&str>) {
    match result {
        Err(CommandError::Refused { message, field, .. }) => (message, field.as_deref()),
        _ => panic!("not a refusal"),
    }
}

fn names(list: &[(String, i32)]) -> Vec<&str> {
    list.iter().map(|(n, _)| n.as_str()).collect()
}

mod adding {
    use super::*;

    #[tokio::test]
    async fn adds_a_status_at_the_end_of_the_teams_order_and_syncs_it_to_the_team() {
        let Some(g) = a_team().await else {
            return;
        };
        let head = g.w.sync_head().await;
        let owner = g.w.owner.clone();
        let qa = add(&g, &owner, "  QA ", "started").await.expect("added");
        assert_eq!(
            (&qa["name"], &qa["type"], &qa["position"]),
            (&json!("QA"), &json!("started"), &json!(6))
        );
        assert_eq!(
            statuses(&g.w, g.team).await.last(),
            Some(&("QA".to_owned(), 6))
        );
        let synced = g.w.synced_since(head).await;
        assert_eq!(synced.len(), 1);
        assert_eq!(
            (synced[0].action.as_str(), &synced[0].groups),
            ("I", &vec![format!("team:{}", g.team)])
        );
        assert_eq!(synced[0].data.as_ref(), Some(&qa));
        done(g).await;
    }

    #[tokio::test]
    async fn refuses_a_triage_status_until_triage_exists() {
        let Some(g) = a_team().await else {
            return;
        };
        let owner = g.w.owner.clone();
        let triage = add(&g, &owner, "Inbox", "triage").await;
        assert_eq!(
            refusal(&triage),
            (
                "Pick backlog, unstarted, started, completed or canceled",
                Some("type")
            )
        );
        done(g).await;
    }

    #[tokio::test]
    async fn needs_a_name_and_a_hex_color() {
        let Some(g) = a_team().await else {
            return;
        };
        let owner = g.w.owner.clone();
        let nameless = add(&g, &owner, " ", "started").await;
        assert_eq!(refusal(&nameless), ("Required", Some("name")));
        let mut input = new_status(g.team, "QA", "started");
        input.color = "green".to_owned();
        let ctx = owner.ctx();
        let colorless = create_workflow_state(&g.w.pool, &ctx, g.w.workspace_id, &input).await;
        assert_eq!(
            refusal(&colorless),
            ("Use a hex color like #4f46e5", Some("color"))
        );
        done(g).await;
    }

    #[tokio::test]
    async fn is_for_those_who_manage_the_teams_workflow() {
        let Some(g) = a_team().await else {
            return;
        };
        let owners_only = TeamSetup {
            settings_manage: TeamPermission::Owners,
            ..TeamSetup::default()
        };
        let locked = g.w.a_team_with("Locked", "LCK", &owners_only).await;
        let mate = g.w.a_person("Mate", Role::Member).await;
        g.w.add_to_team(g.team, &mate, TeamMemberRole::Member).await;
        g.w.add_to_team(locked, &mate, TeamMemberRole::Member).await;
        let open = add(&g, &mate, "QA", "started").await;
        assert_eq!(outcome(&open), "ok");
        let input = new_status(locked, "QA", "started");
        let ctx = mate.ctx();
        let refused = create_workflow_state(&g.w.pool, &ctx, g.w.workspace_id, &input).await;
        assert_eq!(outcome(&refused), "forbidden");
        done(g).await;
    }

    #[tokio::test]
    async fn refuses_a_retired_team() {
        let Some(g) = a_team().await else {
            return;
        };
        g.w.retire(g.team).await;
        let owner = g.w.owner.clone();
        let retired = add(&g, &owner, "QA", "started").await;
        assert_eq!(outcome(&retired), "conflict");
        done(g).await;
    }
}

mod changing {
    use super::*;

    #[tokio::test]
    async fn renames_and_recolors_a_status_and_syncs_only_that() {
        let Some(g) = a_team().await else {
            return;
        };
        let todo = named(&g.w, g.team, "Todo").await;
        let head = g.w.sync_head().await;
        let patch = StatePatch {
            name: Some(" Ready ".to_owned()),
            color: Some("#123abc".to_owned()),
            position: None,
        };
        let state = change(&g, todo, &patch).await.expect("changed");
        assert_eq!(
            (&state["name"], &state["color"]),
            (&json!("Ready"), &json!("#123abc"))
        );
        let synced = g.w.synced_since(head).await;
        assert_eq!(synced.len(), 1);
        assert_eq!(
            synced[0].data,
            Some(json!({ "name": "Ready", "color": "#123abc" }))
        );
        done(g).await;
    }

    #[tokio::test]
    async fn moves_a_status_to_the_given_place_and_keeps_every_position_distinct() {
        let Some(g) = a_team().await else {
            return;
        };
        let canceled = named(&g.w, g.team, "Canceled").await;
        let head = g.w.sync_head().await;
        change(&g, canceled, &to(0.0)).await.expect("moved");
        let after = statuses(&g.w, g.team).await;
        assert_eq!(
            names(&after),
            [
                "Canceled",
                "Backlog",
                "Todo",
                "In Progress",
                "In Review",
                "Done"
            ]
        );
        let positions: Vec<i32> = after.iter().map(|(_, p)| *p).collect();
        assert_eq!(positions, [0, 1, 2, 3, 4, 5]);
        // Every status moved one place, so each one's new place syncs.
        assert_eq!(g.w.synced_since(head).await.len(), 6);
        done(g).await;
    }

    #[tokio::test]
    async fn puts_a_status_last_when_the_place_is_past_the_end() {
        let Some(g) = a_team().await else {
            return;
        };
        let backlog = named(&g.w, g.team, "Backlog").await;
        change(&g, backlog, &to(999.0)).await.expect("moved");
        assert_eq!(
            statuses(&g.w, g.team).await.last(),
            Some(&("Backlog".to_owned(), 5))
        );
        done(g).await;
    }

    #[tokio::test]
    async fn refuses_a_negative_place() {
        let Some(g) = a_team().await else {
            return;
        };
        let todo = named(&g.w, g.team, "Todo").await;
        let moving = change(&g, todo, &to(-1.0)).await;
        assert_eq!(
            refusal(&moving),
            ("Too small: expected number to be >=0", Some("position"))
        );
        done(g).await;
    }

    #[tokio::test]
    async fn says_a_status_of_another_workspace_doesnt_exist() {
        let Some(g) = a_team().await else {
            return;
        };
        let other = a_world(&g.w.pool, "Elsewhere").await;
        let theirs = other.a_team("Theirs", "THR").await;
        let todo = named(&g.w, theirs, "Todo").await;
        let patch = StatePatch {
            name: Some("Mine".to_owned()),
            ..StatePatch::default()
        };
        let foreign = change(&g, todo, &patch).await;
        assert_eq!(refusal(&foreign), ("Status not found", None));
        done(g).await;
    }
}

mod deleting {
    use super::*;

    #[tokio::test]
    async fn deletes_one_of_two_statuses_of_the_same_kind_and_syncs_it_away() {
        let Some(g) = a_team().await else {
            return;
        };
        let review = named(&g.w, g.team, "In Review").await;
        let progress = named(&g.w, g.team, "In Progress").await;
        let head = g.w.sync_head().await;
        remove(&g, review, progress).await.expect("deleted");
        assert!(!names(&statuses(&g.w, g.team).await).contains(&"In Review"));
        let synced = g.w.synced_since(head).await;
        assert_eq!(synced.len(), 1);
        assert_eq!(
            (synced[0].action.as_str(), synced[0].model_id),
            ("D", review)
        );
        done(g).await;
    }

    #[tokio::test]
    async fn refuses_deleting_the_last_status_of_its_kind() {
        let Some(g) = a_team().await else {
            return;
        };
        let done_state = named(&g.w, g.team, "Done").await;
        let canceled = named(&g.w, g.team, "Canceled").await;
        let deleting = remove(&g, done_state, canceled).await;
        assert_eq!(
            refusal(&deleting),
            (
                "This is the last status of its kind: add another one before deleting it",
                None
            )
        );
        assert!(names(&statuses(&g.w, g.team).await).contains(&"Done"));
        done(g).await;
    }

    #[tokio::test]
    async fn keeps_at_least_one_status() {
        let Some(g) = a_team().await else {
            return;
        };
        let todo = named(&g.w, g.team, "Todo").await;
        sqlx::query("delete from workflow_state where team_id = $1 and id <> $2")
            .bind(g.team)
            .bind(todo)
            .execute(&g.w.pool)
            .await
            .expect("one status left");
        let deleting = remove(&g, todo, todo).await;
        assert_eq!(
            refusal(&deleting),
            ("A team needs at least one status", None)
        );
        done(g).await;
    }

    #[tokio::test]
    async fn needs_another_status_of_the_same_team_to_take_its_issues() {
        let Some(g) = a_team().await else {
            return;
        };
        let review = named(&g.w, g.team, "In Review").await;
        let itself = remove(&g, review, review).await;
        let pick = (
            "Pick another status from this team",
            Some("replacementStateId"),
        );
        assert_eq!(refusal(&itself), pick);
        let other = g.w.a_team("Other", "OTH").await;
        let elsewhere = named(&g.w, other, "In Progress").await;
        let foreign = remove(&g, review, elsewhere).await;
        assert_eq!(refusal(&foreign), pick);
        done(g).await;
    }

    #[tokio::test]
    async fn moves_deleted_and_archived_issues_to_the_replacement() {
        let Some(g) = a_team().await else {
            return;
        };
        let review = named(&g.w, g.team, "In Review").await;
        let progress = named(&g.w, g.team, "In Progress").await;
        let old = g.w.an_issue(g.team, "Shelved").await;
        sqlx::query("update issue set state_id = $2, archived_at = now() where id = $1")
            .bind(old)
            .bind(review)
            .execute(&g.w.pool)
            .await
            .expect("archived in review");
        remove(&g, review, progress).await.expect("deleted");
        let state: Uuid = sqlx::query_scalar("select state_id from issue where id = $1")
            .bind(old)
            .fetch_one(&g.w.pool)
            .await
            .expect("the issue");
        assert_eq!(state, progress);
        done(g).await;
    }

    #[tokio::test]
    async fn leaves_a_status_with_live_issues_to_the_node_server_until_issues_are_ported() {
        let Some(g) = a_team().await else {
            return;
        };
        let review = named(&g.w, g.team, "In Review").await;
        let progress = named(&g.w, g.team, "In Progress").await;
        let live = g.w.an_issue(g.team, "Reviewing").await;
        sqlx::query("update issue set state_id = $2 where id = $1")
            .bind(live)
            .bind(review)
            .execute(&g.w.pool)
            .await
            .expect("in review");
        let deleting = remove(&g, review, progress).await;
        assert_eq!(outcome(&deleting), "conflict");
        assert!(names(&statuses(&g.w, g.team).await).contains(&"In Review"));
        done(g).await;
    }
}

#[tokio::test]
async fn changes_nothing_when_a_status_change_is_empty() {
    let Some(g) = a_team().await else {
        return;
    };
    let todo = named(&g.w, g.team, "Todo").await;
    let head = g.w.sync_head().await;
    change(&g, todo, &StatePatch::default())
        .await
        .expect("unchanged");
    assert_eq!(g.w.synced_since(head).await, Vec::<Synced>::new());
    done(g).await;
}
