//! Moving all of a team's issues to another team: starting the move, which a job then carries
//! out, and following its progress. The job itself runs on the Node worker until the issue
//! commands are ported (R3.3). Needs `DATABASE_URL`.

use clyra_commands::{
    CommandError, IssueMoveInput, TeamIssueMove, start_team_issue_move, team_issue_move,
};
use clyra_domain::{Role, TeamMemberRole};
use clyra_testing::{FreshDatabase, Person, TeamSetup, World, a_world, outcome};
use serde_json::{Value, json};
use uuid::Uuid;

/// Old, with two live issues and a deleted one, and New.
struct Given {
    db: FreshDatabase,
    w: World,
    old: Uuid,
    new: Uuid,
}

async fn two_teams() -> Option<Given> {
    let db = FreshDatabase::migrated().await?;
    let w = a_world(&db.pool(4), "Move").await;
    let old = w.a_team("Old", "OLD").await;
    let new = w.a_team("New", "NEW").await;
    w.an_issue(old, "First").await;
    w.an_issue(old, "Second").await;
    let gone = w.an_issue(old, "Deleted").await;
    sqlx::query("update issue set deleted_at = now() where id = $1")
        .bind(gone)
        .execute(&w.pool)
        .await
        .expect("deleted");
    Some(Given { db, w, old, new })
}

async fn done(g: Given) {
    g.w.pool.close().await;
    g.db.drop_now().await;
}

async fn start(
    w: &World,
    by: &Person,
    from: Uuid,
    to: Uuid,
) -> Result<TeamIssueMove, CommandError> {
    let input = IssueMoveInput {
        to_team_id: to.to_string(),
    };
    start_team_issue_move(&w.pool, &by.ctx(), w.workspace_id, from, &input).await
}

fn refusal<T>(result: &Result<T, CommandError>) -> (&str, Option<&str>) {
    match result {
        Err(CommandError::Refused { message, field, .. }) => (message, field.as_deref()),
        _ => panic!("not a refusal"),
    }
}

mod starting {
    use super::*;

    #[tokio::test]
    async fn starts_a_running_move_that_counts_the_live_issues() {
        let Some(g) = two_teams().await else {
            return;
        };
        let run = start(&g.w, &g.w.owner, g.old, g.new)
            .await
            .expect("started");
        assert_eq!(
            (run.from_team_id, run.to_team_id, run.status.as_str()),
            (g.old, g.new, "running")
        );
        assert_eq!((run.total, run.moved, run.failed), (2, 0, 0));
        assert_eq!(run.error, None);
        done(g).await;
    }

    #[tokio::test]
    async fn hands_the_move_to_the_worker_and_audits_it() {
        let Some(g) = two_teams().await else {
            return;
        };
        let run = start(&g.w, &g.w.owner, g.old, g.new)
            .await
            .expect("started");
        assert!(g.w.events().await.contains(&(
            "team.issues_move_requested".to_owned(),
            json!({ "moveId": run.id })
        )));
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
            json!({ "teamId": g.old, "movedIssuesTo": g.new, "total": 2 })
        );
        done(g).await;
    }

    #[tokio::test]
    async fn refuses_moving_a_teams_issues_to_the_same_team() {
        let Some(g) = two_teams().await else {
            return;
        };
        let same = start(&g.w, &g.w.owner, g.old, g.old).await;
        assert_eq!(refusal(&same), ("Pick another team", Some("toTeamId")));
        done(g).await;
    }

    #[tokio::test]
    async fn needs_a_real_team_id() {
        let Some(g) = two_teams().await else {
            return;
        };
        let input = IssueMoveInput {
            to_team_id: "NEW".to_owned(),
        };
        let ctx = g.w.owner.ctx();
        let bad = start_team_issue_move(&g.w.pool, &ctx, g.w.workspace_id, g.old, &input).await;
        assert_eq!(refusal(&bad), ("Invalid UUID", Some("toTeamId")));
        done(g).await;
    }

    #[tokio::test]
    async fn refuses_a_team_with_no_issues_to_move() {
        let Some(g) = two_teams().await else {
            return;
        };
        let empty = start(&g.w, &g.w.owner, g.new, g.old).await;
        assert_eq!(outcome(&empty), "validation");
        assert_eq!(refusal(&empty).0, "This team has no issues to move");
        done(g).await;
    }

    #[tokio::test]
    async fn refuses_a_second_move_while_one_is_running() {
        let Some(g) = two_teams().await else {
            return;
        };
        start(&g.w, &g.w.owner, g.old, g.new)
            .await
            .expect("started");
        let again = start(&g.w, &g.w.owner, g.old, g.new).await;
        assert_eq!(outcome(&again), "conflict");
        assert_eq!(refusal(&again).0, "This team's issues are already moving");
        done(g).await;
    }

    #[tokio::test]
    async fn starts_again_once_the_last_move_has_finished() {
        let Some(g) = two_teams().await else {
            return;
        };
        let first = start(&g.w, &g.w.owner, g.old, g.new)
            .await
            .expect("started");
        sqlx::query(
            "update team_issue_move set status = 'done', finished_at = now() where id = $1",
        )
        .bind(first.id)
        .execute(&g.w.pool)
        .await
        .expect("finished");
        let again = start(&g.w, &g.w.owner, g.old, g.new).await;
        assert_eq!(outcome(&again), "ok");
        done(g).await;
    }
}

mod who_may_move_them {
    use super::*;

    #[tokio::test]
    async fn is_for_the_teams_owners() {
        let Some(g) = two_teams().await else {
            return;
        };
        let mate = g.w.a_person("Mate", Role::Member).await;
        g.w.add_to_team(g.old, &mate, TeamMemberRole::Member).await;
        g.w.add_to_team(g.new, &mate, TeamMemberRole::Member).await;
        let member = start(&g.w, &mate, g.old, g.new).await;
        assert_eq!(outcome(&member), "forbidden");
        done(g).await;
    }

    #[tokio::test]
    async fn needs_a_target_team_they_can_see() {
        let Some(g) = two_teams().await else {
            return;
        };
        let mate = g.w.a_person("Mate", Role::Member).await;
        let mine = g.w.a_team_by("Mine", "MIN", &mate).await;
        g.w.an_issue(mine, "Mine").await;
        let private = TeamSetup {
            private: true,
            ..TeamSetup::default()
        };
        let hidden = g.w.a_team_with("Hidden", "HID", &private).await;
        let into_hidden = start(&g.w, &mate, mine, hidden).await;
        assert_eq!(outcome(&into_hidden), "not_found");
        done(g).await;
    }
}

mod progress {
    use super::*;

    #[tokio::test]
    async fn shows_a_moves_progress_to_those_who_see_the_team() {
        let Some(g) = two_teams().await else {
            return;
        };
        let run = start(&g.w, &g.w.owner, g.old, g.new)
            .await
            .expect("started");
        sqlx::query("update team_issue_move set moved = 1 where id = $1")
            .bind(run.id)
            .execute(&g.w.pool)
            .await
            .expect("one moved");
        let mate = g.w.a_person("Mate", Role::Member).await;
        let seen = team_issue_move(&g.w.pool, &mate.ctx(), g.w.workspace_id, run.id)
            .await
            .expect("the progress");
        assert_eq!(
            (seen.status.as_str(), seen.total, seen.moved),
            ("running", 2, 1)
        );
        done(g).await;
    }

    #[tokio::test]
    async fn hides_a_private_teams_move_from_people_who_arent_on_it() {
        let Some(g) = two_teams().await else {
            return;
        };
        let private = TeamSetup {
            private: true,
            ..TeamSetup::default()
        };
        let vault = g.w.a_team_with("Vault", "VLT", &private).await;
        g.w.an_issue(vault, "Secret").await;
        let run = start(&g.w, &g.w.owner, vault, g.new)
            .await
            .expect("started");
        let mate = g.w.a_person("Mate", Role::Member).await;
        let hidden = team_issue_move(&g.w.pool, &mate.ctx(), g.w.workspace_id, run.id).await;
        assert_eq!(outcome(&hidden), "not_found");
        done(g).await;
    }

    #[tokio::test]
    async fn says_a_move_from_another_workspace_doesnt_exist() {
        let Some(g) = two_teams().await else {
            return;
        };
        let other = a_world(&g.w.pool, "Elsewhere").await;
        let there = other.a_team("There", "THR").await;
        other.an_issue(there, "Theirs").await;
        let run = start(
            &other,
            &other.owner,
            there,
            other.a_team("Also", "ALS").await,
        )
        .await
        .expect("started");
        let seen = team_issue_move(&g.w.pool, &g.w.owner.ctx(), g.w.workspace_id, run.id).await;
        assert_eq!(outcome(&seen), "not_found");
        done(g).await;
    }
}
