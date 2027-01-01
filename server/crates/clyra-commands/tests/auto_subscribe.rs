//! Subscribing people as a side effect of another write (`autoSubscribe`): the creator, the
//! assignee, the mentioned. An explicit unsubscribe sticks, and each new subscription syncs to its
//! owner alone. Needs `DATABASE_URL`.

use clyra_commands::{ActionKind, PendingAction, Subscriber, auto_subscribe, groups};
use clyra_domain::{Role, SubscriptionReason, SubscriptionTarget};
use clyra_testing::{FreshDatabase, World, a_world};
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

const fn because(user_id: Option<Uuid>, reason: SubscriptionReason) -> Subscriber {
    Subscriber { user_id, reason }
}

/// `(user, reason, active)` of the issue's subscriptions, by user.
async fn subscriptions_of(w: &World, issue: Uuid) -> Vec<(Uuid, String, bool)> {
    sqlx::query_as(
        "select user_id, reason::text, active from subscription where issue_id = $1 order by user_id",
    )
    .bind(issue)
    .fetch_all(&w.pool)
    .await
    .expect("subscriptions")
}

#[tokio::test]
async fn subscribes_each_person_once_with_the_first_reason_given() {
    let Some((db, w)) = a_workspace().await else {
        return;
    };
    let eng = w.a_team("Engineering", "ENG").await;
    let issue = w.an_issue(eng, "Login loops").await;
    let mia = w.a_person("Mia Member", Role::Member).await;
    let mut tx = w.pool.begin().await.expect("a transaction");
    let actions = auto_subscribe(
        &mut tx,
        w.workspace_id,
        SubscriptionTarget::Issue(issue),
        &[
            because(Some(w.owner.id), SubscriptionReason::Creator),
            because(Some(mia.id), SubscriptionReason::Assignee),
            because(Some(w.owner.id), SubscriptionReason::Mentioned),
            because(None, SubscriptionReason::Assignee),
        ],
    )
    .await
    .expect("subscribed");
    tx.commit().await.expect("committed");
    assert_eq!(actions.len(), 2);
    let mut expected = vec![
        (w.owner.id, "creator".to_owned(), true),
        (mia.id, "assignee".to_owned(), true),
    ];
    expected.sort();
    assert_eq!(subscriptions_of(&w, issue).await, expected);
    done(db, w).await;
}

#[tokio::test]
async fn leaves_someone_who_unsubscribed_unsubscribed() {
    let Some((db, w)) = a_workspace().await else {
        return;
    };
    let eng = w.a_team("Engineering", "ENG").await;
    let issue = w.an_issue(eng, "Login loops").await;
    sqlx::query(
        "insert into subscription (id, workspace_id, user_id, issue_id, reason, active)
         values ($1, $2, $3, $4, 'manual', false)",
    )
    .bind(Uuid::now_v7())
    .bind(w.workspace_id)
    .bind(w.owner.id)
    .bind(issue)
    .execute(&w.pool)
    .await
    .expect("an unsubscribe");
    let mut tx = w.pool.begin().await.expect("a transaction");
    let actions = auto_subscribe(
        &mut tx,
        w.workspace_id,
        SubscriptionTarget::Issue(issue),
        &[because(Some(w.owner.id), SubscriptionReason::Mentioned)],
    )
    .await
    .expect("nothing to add");
    tx.commit().await.expect("committed");
    assert_eq!(actions, Vec::<PendingAction>::new());
    assert_eq!(
        subscriptions_of(&w, issue).await,
        [(w.owner.id, "manual".to_owned(), false)]
    );
    done(db, w).await;
}

#[tokio::test]
async fn syncs_each_new_subscription_to_its_owner_alone_in_the_shape_clients_store() {
    let Some((db, w)) = a_workspace().await else {
        return;
    };
    let eng = w.a_team("Engineering", "ENG").await;
    let issue = w.an_issue(eng, "Login loops").await;
    let mut tx = w.pool.begin().await.expect("a transaction");
    let actions = auto_subscribe(
        &mut tx,
        w.workspace_id,
        SubscriptionTarget::Issue(issue),
        &[because(Some(w.owner.id), SubscriptionReason::Creator)],
    )
    .await
    .expect("subscribed");
    tx.commit().await.expect("committed");
    let [action] = actions.as_slice() else {
        panic!("one action: {actions:?}");
    };
    assert_eq!(action.model, "subscription");
    assert_eq!(action.action, ActionKind::Insert);
    assert_eq!(action.groups, [groups::user(w.owner.id)]);
    let data = action.data.as_ref().expect("the row");
    assert_eq!(data["id"], action.model_id.to_string());
    assert_eq!(data["userId"], w.owner.id.to_string());
    assert_eq!(data["issueId"], issue.to_string());
    assert_eq!(data["projectId"], serde_json::Value::Null);
    assert_eq!(data["reason"], "creator");
    assert_eq!(data["active"], true);
    assert!(data["createdAt"].as_str().is_some_and(|t| t.ends_with('Z')));
    done(db, w).await;
}

#[tokio::test]
async fn does_nothing_when_nobody_is_given() {
    let Some((db, w)) = a_workspace().await else {
        return;
    };
    let eng = w.a_team("Engineering", "ENG").await;
    let issue = w.an_issue(eng, "Login loops").await;
    let mut conn = w.pool.acquire().await.expect("a connection");
    let actions = auto_subscribe(
        &mut conn,
        w.workspace_id,
        SubscriptionTarget::Issue(issue),
        &[because(None, SubscriptionReason::Assignee)],
    )
    .await
    .expect("nothing to do");
    drop(conn);
    assert_eq!(actions, Vec::<PendingAction>::new());
    assert_eq!(
        subscriptions_of(&w, issue).await,
        Vec::<(Uuid, String, bool)>::new()
    );
    done(db, w).await;
}
