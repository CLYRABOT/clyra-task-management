//! Retiring a team and bringing it back: who may, what it freezes, what it leaves, and the
//! sub-team rule. Needs `DATABASE_URL`.

use clyra_commands::{
    CommandError, DeleteTeamInput, RetireInput, UpdateTeamInput, delete_team, retire_team,
    team_row_groups, unretire_team, update_team,
};
use clyra_domain::Role;
use clyra_testing::{FreshDatabase, Person, TeamSetup, World, a_world, outcome};
use serde_json::{Value, json};
use uuid::Uuid;

async fn a_workspace() -> Option<(FreshDatabase, World, Uuid)> {
    let db = FreshDatabase::migrated().await?;
    let w = a_world(&db.pool(4), "Retire").await;
    w.a_team("Engineering", "ENG").await;
    let legacy = w.a_team("Legacy", "LEG").await;
    Some((db, w, legacy))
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

fn open_issues(how: &str) -> RetireInput {
    RetireInput {
        open_issues: how.to_owned(),
    }
}

async fn retire(w: &World, by: &Person, team: Uuid, how: &str) -> Result<Value, CommandError> {
    retire_team(&w.pool, &by.ctx(), w.workspace_id, team, &open_issues(how)).await
}

async fn rename(w: &World, team: Uuid) -> Result<Value, CommandError> {
    let input = UpdateTeamInput {
        name: Some("Renamed".to_owned()),
        ..UpdateTeamInput::default()
    };
    update_team(&w.pool, &w.owner.ctx(), w.workspace_id, team, &input).await
}

async fn state_type_of(w: &World, issue: Uuid) -> String {
    sqlx::query_scalar(
        "select w.type::text from issue i join workflow_state w on w.id = i.state_id
          where i.id = $1",
    )
    .bind(issue)
    .fetch_one(&w.pool)
    .await
    .expect("the issue")
}

mod a_retired_team {
    use super::*;

    #[tokio::test]
    async fn is_marked_retired_for_everyone_who_sees_it() {
        let Some((db, w, legacy)) = a_workspace().await else {
            return;
        };
        let head = w.sync_head().await;
        let team = retire(&w, &w.owner, legacy, "keep").await.expect("retired");
        assert!(team["retiredAt"].is_string());
        let synced = w.synced_since(head).await;
        let update = synced
            .iter()
            .find(|s| s.model == "team" && s.model_id == legacy)
            .expect("a team update");
        assert_eq!(update.groups, team_row_groups(legacy));
        assert_eq!(
            update.data.as_ref().map(|d| d["retiredAt"].is_string()),
            Some(true)
        );
        done(db, w).await;
    }

    #[tokio::test]
    async fn freezes_the_teams_settings() {
        let Some((db, w, legacy)) = a_workspace().await else {
            return;
        };
        retire(&w, &w.owner, legacy, "keep").await.expect("retired");
        assert_eq!(
            refusal(&rename(&w, legacy).await),
            (None, "Team is retired")
        );
        done(db, w).await;
    }

    #[tokio::test]
    async fn cant_be_retired_twice() {
        let Some((db, w, legacy)) = a_workspace().await else {
            return;
        };
        retire(&w, &w.owner, legacy, "keep").await.expect("retired");
        let again = retire(&w, &w.owner, legacy, "keep").await;
        assert_eq!(outcome(&again), "conflict");
        assert_eq!(refusal(&again).1, "Team is retired");
        done(db, w).await;
    }

    #[tokio::test]
    async fn can_still_be_deleted() {
        let Some((db, w, legacy)) = a_workspace().await else {
            return;
        };
        retire(&w, &w.owner, legacy, "keep").await.expect("retired");
        let input = DeleteTeamInput {
            confirm_key: "LEG".to_owned(),
        };
        let del = delete_team(&w.pool, &w.owner.ctx(), w.workspace_id, legacy, &input).await;
        assert_eq!(outcome(&del), "ok");
        done(db, w).await;
    }

    #[tokio::test]
    async fn is_recorded_in_the_audit_log_with_what_happened_to_its_open_issues() {
        let Some((db, w, legacy)) = a_workspace().await else {
            return;
        };
        retire(&w, &w.owner, legacy, "keep").await.expect("retired");
        let entries: Vec<Value> = sqlx::query_scalar(
            "select metadata from audit_entry where workspace_id = $1 and type = 'team.retired'",
        )
        .bind(w.workspace_id)
        .fetch_all(&w.pool)
        .await
        .expect("the audit log");
        assert_eq!(entries, [json!({ "teamId": legacy, "openIssues": "keep" })]);
        done(db, w).await;
    }

    #[tokio::test]
    async fn is_editable_again_once_brought_back() {
        let Some((db, w, legacy)) = a_workspace().await else {
            return;
        };
        retire(&w, &w.owner, legacy, "keep").await.expect("retired");
        let head = w.sync_head().await;
        let back = unretire_team(&w.pool, &w.owner.ctx(), w.workspace_id, legacy)
            .await
            .expect("back");
        assert_eq!(back["retiredAt"], Value::Null);
        assert_eq!(outcome(&rename(&w, legacy).await), "ok");
        let synced = w.synced_since(head).await;
        assert!(synced.iter().any(|s| s.model == "team"
            && s.data == Some(json!({ "retiredAt": null }))
            && s.groups == team_row_groups(legacy)));
        done(db, w).await;
    }

    #[tokio::test]
    async fn cant_be_brought_back_by_members() {
        let Some((db, w, legacy)) = a_workspace().await else {
            return;
        };
        let member = w.a_person("Member", Role::Member).await;
        retire(&w, &w.owner, legacy, "keep").await.expect("retired");
        let back = unretire_team(&w.pool, &member.ctx(), w.workspace_id, legacy).await;
        assert_eq!(outcome(&back), "forbidden");
        done(db, w).await;
    }
}

mod retiring {
    use super::*;

    #[tokio::test]
    async fn with_open_issues_kept_leaves_them_as_they_were() {
        let Some((db, w, legacy)) = a_workspace().await else {
            return;
        };
        let issue = w.an_issue(legacy, "Kept open").await;
        let before = state_type_of(&w, issue).await;
        retire(&w, &w.owner, legacy, "keep").await.expect("retired");
        assert_eq!(state_type_of(&w, issue).await, before);
        done(db, w).await;
    }

    #[tokio::test]
    async fn with_open_issues_canceled_needs_a_canceled_status() {
        let Some((db, w, legacy)) = a_workspace().await else {
            return;
        };
        sqlx::query("delete from workflow_state where team_id = $1 and type = 'canceled'")
            .bind(legacy)
            .execute(&w.pool)
            .await
            .expect("no canceled status");
        let retired = retire(&w, &w.owner, legacy, "cancel").await;
        assert_eq!(
            refusal(&retired),
            (Some("openIssues"), "The team has no canceled status")
        );
        done(db, w).await;
    }

    #[tokio::test]
    async fn with_open_issues_canceled_retires_a_team_that_has_none() {
        let Some((db, w, legacy)) = a_workspace().await else {
            return;
        };
        assert_eq!(outcome(&retire(&w, &w.owner, legacy, "cancel").await), "ok");
        done(db, w).await;
    }

    #[tokio::test]
    async fn with_open_issues_canceled_is_left_to_node_until_issue_updates_move_to_rust() {
        let Some((db, w, legacy)) = a_workspace().await else {
            return;
        };
        w.an_issue(legacy, "Still open").await;
        let retired = retire(&w, &w.owner, legacy, "cancel").await;
        assert_eq!(outcome(&retired), "conflict");
        assert_eq!(outcome(&rename(&w, legacy).await), "ok", "not retired");
        done(db, w).await;
    }

    #[tokio::test]
    async fn refuses_a_choice_for_open_issues_that_doesnt_exist() {
        let Some((db, w, legacy)) = a_workspace().await else {
            return;
        };
        let retired = retire(&w, &w.owner, legacy, "archive").await;
        assert_eq!(
            refusal(&retired),
            (
                Some("openIssues"),
                "Invalid option: expected one of \"cancel\"|\"keep\""
            )
        );
        done(db, w).await;
    }

    #[tokio::test]
    async fn refuses_members_who_dont_own_the_team() {
        let Some((db, w, legacy)) = a_workspace().await else {
            return;
        };
        let member = w.a_person("Member", Role::Member).await;
        let retired = retire(&w, &member, legacy, "keep").await;
        assert_eq!(outcome(&retired), "forbidden");
        done(db, w).await;
    }

    #[tokio::test]
    async fn refuses_a_parent_until_its_sub_teams_are_moved_or_closed() {
        let Some((db, w, legacy)) = a_workspace().await else {
            return;
        };
        let setup = TeamSetup {
            parent_id: Some(legacy),
            ..TeamSetup::default()
        };
        w.a_team_with("Legacy web", "LGW", &setup).await;
        let retired = retire(&w, &w.owner, legacy, "keep").await;
        assert_eq!(
            refusal(&retired),
            (
                None,
                "Move or delete its sub-teams (Legacy web) before you retire it"
            )
        );
        done(db, w).await;
    }
}
