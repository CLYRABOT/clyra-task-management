//! The sync log every write appends to (`appendSyncActions`): numbered per workspace with no
//! gaps, visible in commit order, announced only when it commits. Needs `DATABASE_URL`.

use clyra_commands::{ActionKind, PendingAction, append_sync_actions, groups};
use clyra_testing::{FreshDatabase, World, a_world};
use serde_json::json;
use sqlx::postgres::PgListener;
use uuid::Uuid;

/// A team the changes are synced to; the log doesn't check it exists.
const TEAM: Uuid = Uuid::from_u128(7);

async fn a_workspace() -> Option<(FreshDatabase, World)> {
    let db = FreshDatabase::migrated().await?;
    let world = a_world(&db.pool(6), "Acme").await;
    Some((db, world))
}

async fn done(db: FreshDatabase, w: World) {
    w.pool.close().await;
    db.drop_now().await;
}

fn an_issue_change(title: &str) -> PendingAction {
    let id = Uuid::now_v7();
    PendingAction {
        model: "issue",
        model_id: id,
        action: ActionKind::Update,
        groups: vec![groups::team(TEAM)],
        data: Some(json!({ "id": id, "title": title })),
    }
}

#[tokio::test]
async fn numbers_a_writes_actions_after_the_last_one_with_no_gaps() {
    let Some((db, w)) = a_workspace().await else {
        return;
    };
    let head = w.sync_head().await;
    let actions = [an_issue_change("One"), an_issue_change("Two")];
    let mut tx = w.pool.begin().await.expect("a transaction");
    let last = append_sync_actions(&mut tx, w.workspace_id, Some(w.owner.id), &actions, None)
        .await
        .expect("appended");
    tx.commit().await.expect("committed");
    assert_eq!(last, head + 2);
    assert_eq!(w.sync_head().await, head + 2);
    let synced = w.synced_since(head).await;
    let ids: Vec<i64> = synced.iter().map(|s| s.sync_id).collect();
    assert_eq!(ids, [head + 1, head + 2]);
    assert_eq!(synced[0].model_id, actions[0].model_id);
    assert_eq!(
        synced[1].data,
        Some(json!({ "id": actions[1].model_id, "title": "Two" }))
    );
    done(db, w).await;
}

#[tokio::test]
async fn records_who_made_the_change_and_the_client_transaction_it_came_from() {
    let Some((db, w)) = a_workspace().await else {
        return;
    };
    let head = w.sync_head().await;
    let client_tx = Uuid::now_v7();
    let mut tx = w.pool.begin().await.expect("a transaction");
    append_sync_actions(
        &mut tx,
        w.workspace_id,
        Some(w.owner.id),
        &[an_issue_change("From a client")],
        Some(client_tx),
    )
    .await
    .expect("appended");
    tx.commit().await.expect("committed");
    let synced = w.synced_since(head).await;
    assert_eq!(synced[0].actor_id, Some(w.owner.id));
    assert_eq!(synced[0].client_tx_id, Some(client_tx));
    assert_eq!(synced[0].action, "U");
    assert_eq!(synced[0].groups, [groups::team(TEAM)]);
    done(db, w).await;
}

#[tokio::test]
async fn stores_a_delete_without_data() {
    let Some((db, w)) = a_workspace().await else {
        return;
    };
    let head = w.sync_head().await;
    let gone = PendingAction {
        action: ActionKind::Delete,
        data: None,
        ..an_issue_change("Gone")
    };
    let mut tx = w.pool.begin().await.expect("a transaction");
    append_sync_actions(&mut tx, w.workspace_id, None, &[gone], None)
        .await
        .expect("appended");
    tx.commit().await.expect("committed");
    let synced = w.synced_since(head).await;
    assert_eq!(synced[0].action, "D");
    assert_eq!(synced[0].data, None);
    assert_eq!(synced[0].actor_id, None);
    done(db, w).await;
}

#[tokio::test]
async fn takes_no_sync_id_for_a_write_that_changed_nothing() {
    let Some((db, w)) = a_workspace().await else {
        return;
    };
    let head = w.sync_head().await;
    let mut conn = w.pool.acquire().await.expect("a connection");
    let last = append_sync_actions(&mut conn, w.workspace_id, None, &[], None)
        .await
        .expect("nothing to append");
    drop(conn);
    assert_eq!(last, 0);
    assert_eq!(w.sync_head().await, head);
    done(db, w).await;
}

#[tokio::test]
async fn gives_back_the_ids_of_a_write_that_rolled_back() {
    let Some((db, w)) = a_workspace().await else {
        return;
    };
    let head = w.sync_head().await;
    let mut tx = w.pool.begin().await.expect("a transaction");
    append_sync_actions(
        &mut tx,
        w.workspace_id,
        None,
        &[an_issue_change("No")],
        None,
    )
    .await
    .expect("appended");
    tx.rollback().await.expect("rolled back");
    let mut tx = w.pool.begin().await.expect("a transaction");
    let last = append_sync_actions(
        &mut tx,
        w.workspace_id,
        None,
        &[an_issue_change("Yes")],
        None,
    )
    .await
    .expect("appended");
    tx.commit().await.expect("committed");
    assert_eq!(last, head + 1);
    let synced = w.synced_since(head).await;
    assert_eq!(synced.len(), 1);
    assert_eq!(synced[0].data.as_ref().expect("data")["title"], "Yes");
    done(db, w).await;
}

#[tokio::test]
async fn keeps_each_writes_actions_together_when_writes_run_at_once() {
    let Some((db, w)) = a_workspace().await else {
        return;
    };
    let head = w.sync_head().await;
    let write = |title: &'static str| {
        let w = w.clone();
        async move {
            let actions: Vec<PendingAction> = (0..3).map(|_| an_issue_change(title)).collect();
            let mut tx = w.pool.begin().await.expect("a transaction");
            append_sync_actions(&mut tx, w.workspace_id, None, &actions, None)
                .await
                .expect("appended");
            tx.commit().await.expect("committed");
        }
    };
    tokio::join!(write("A"), write("B"));
    let titles: Vec<String> = w
        .synced_since(head)
        .await
        .iter()
        .map(|s| {
            s.data.as_ref().expect("data")["title"]
                .as_str()
                .expect("a title")
                .to_owned()
        })
        .collect();
    assert!(
        titles == ["A", "A", "A", "B", "B", "B"] || titles == ["B", "B", "B", "A", "A", "A"],
        "{titles:?}"
    );
    done(db, w).await;
}

#[tokio::test]
async fn announces_the_new_head_at_commit_and_never_for_a_write_that_rolled_back() {
    let Some((db, w)) = a_workspace().await else {
        return;
    };
    let mut listener = PgListener::connect_with(&w.pool).await.expect("a listener");
    listener.listen("sync").await.expect("listening");
    let head = w.sync_head().await;
    let mut tx = w.pool.begin().await.expect("a transaction");
    append_sync_actions(
        &mut tx,
        w.workspace_id,
        None,
        &[an_issue_change("No")],
        None,
    )
    .await
    .expect("appended");
    tx.rollback().await.expect("rolled back");
    let mut tx = w.pool.begin().await.expect("a transaction");
    append_sync_actions(
        &mut tx,
        w.workspace_id,
        None,
        &[an_issue_change("Yes")],
        None,
    )
    .await
    .expect("appended");
    tx.commit().await.expect("committed");
    // The first announcement is the committed write's: the rolled-back one never went out.
    let first = listener.recv().await.expect("a notification");
    assert_eq!(first.payload(), format!("{}:{}", w.workspace_id, head + 1));
    drop(listener);
    done(db, w).await;
}
