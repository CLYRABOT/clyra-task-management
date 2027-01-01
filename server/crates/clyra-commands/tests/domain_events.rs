//! Domain events a write records for the worker (`emit`): stored with the write, in the payload
//! shape the Node worker reads, and gone with it when it rolls back. Needs `DATABASE_URL`.

use std::collections::BTreeMap;

use clyra_commands::{Change, DomainEvent, emit};
use clyra_testing::{FreshDatabase, World, a_world};
use serde_json::json;
use sqlx::postgres::PgListener;
use uuid::Uuid;

async fn a_workspace() -> Option<(FreshDatabase, World)> {
    let db = FreshDatabase::migrated().await?;
    let world = a_world(&db.pool(4), "Acme").await;
    Some((db, world))
}

async fn done(db: FreshDatabase, w: World) {
    w.pool.close().await;
    db.drop_now().await;
}

#[tokio::test]
async fn records_events_with_the_topic_and_payload_the_worker_reads() {
    let Some((db, w)) = a_workspace().await else {
        return;
    };
    let (issue, team, assignee) = (Uuid::now_v7(), Uuid::now_v7(), Uuid::now_v7());
    let changes = BTreeMap::from([(
        "priority".to_owned(),
        Change {
            from: json!(0),
            to: json!(1),
        },
    )]);
    let events = [
        DomainEvent::IssueCreated {
            issue_id: issue,
            team_id: team,
            assignee_id: Some(assignee),
            parent_id: None,
        },
        DomainEvent::IssueUpdated {
            issue_id: issue,
            team_id: team,
            changes,
        },
    ];
    let mut tx = w.pool.begin().await.expect("a transaction");
    emit(&mut tx, w.workspace_id, Some(w.owner.id), &events)
        .await
        .expect("recorded");
    tx.commit().await.expect("committed");
    assert_eq!(
        w.events().await,
        [
            (
                "issue.created".to_owned(),
                json!({ "issueId": issue, "teamId": team, "assigneeId": assignee, "parentId": null }),
            ),
            (
                "issue.updated".to_owned(),
                json!({ "issueId": issue, "teamId": team, "changes": { "priority": { "from": 0, "to": 1 } } }),
            ),
        ]
    );
    done(db, w).await;
}

#[tokio::test]
async fn leaves_out_optional_payload_fields_that_are_not_set_as_the_node_server_does() {
    let Some((db, w)) = a_workspace().await else {
        return;
    };
    let issue = Uuid::now_v7();
    let saved = DomainEvent::RichDocSaved {
        name: format!("issue:{issue}:description"),
        issue_id: Some(issue),
        document_id: None,
        mentioned_user_ids: None,
    };
    let mut tx = w.pool.begin().await.expect("a transaction");
    emit(&mut tx, w.workspace_id, None, &[saved])
        .await
        .expect("recorded");
    tx.commit().await.expect("committed");
    assert_eq!(
        w.events().await,
        [(
            "richdoc.saved".to_owned(),
            json!({ "name": format!("issue:{issue}:description"), "issueId": issue }),
        )]
    );
    done(db, w).await;
}

#[tokio::test]
async fn records_nothing_for_a_write_that_rolled_back() {
    let Some((db, w)) = a_workspace().await else {
        return;
    };
    let event = DomainEvent::DocumentChanged {
        document_id: Uuid::now_v7(),
    };
    let mut tx = w.pool.begin().await.expect("a transaction");
    emit(&mut tx, w.workspace_id, None, &[event])
        .await
        .expect("recorded");
    tx.rollback().await.expect("rolled back");
    assert_eq!(w.events().await, Vec::<(String, serde_json::Value)>::new());
    done(db, w).await;
}

#[tokio::test]
async fn wakes_the_relay_when_the_write_commits() {
    let Some((db, w)) = a_workspace().await else {
        return;
    };
    let mut listener = PgListener::connect_with(&w.pool).await.expect("a listener");
    listener.listen("outbox").await.expect("listening");
    let event = DomainEvent::TeamVisibilityChanged {
        team_id: Uuid::now_v7(),
        private: true,
    };
    let mut tx = w.pool.begin().await.expect("a transaction");
    emit(&mut tx, w.workspace_id, None, &[event])
        .await
        .expect("recorded");
    tx.commit().await.expect("committed");
    assert_eq!(listener.recv().await.expect("a notification").payload(), "");
    drop(listener);
    done(db, w).await;
}
