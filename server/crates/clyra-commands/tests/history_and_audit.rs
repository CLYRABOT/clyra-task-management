//! What a write leaves behind besides its change: an issue history entry synced to the team, and
//! an audit entry saying who did it and from where. Needs `DATABASE_URL`.

use clyra_commands::{
    ActionKind, CommandContext, HistoryEntry, RequestInfo, Who, audit, groups, record_issue_history,
};
use clyra_domain::{ApiKeyGrant, ApiKeyScope, AuditEventType};
use clyra_testing::{FreshDatabase, World, a_world};
use serde_json::{Value, json};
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

type AuditRow = (
    String,
    Uuid,
    String,
    Option<String>,
    Option<String>,
    Option<String>,
    Value,
);

async fn audit_log(w: &World) -> Vec<AuditRow> {
    sqlx::query_as(
        "select type, actor_id, actor_kind, ip, user_agent, auth_method, metadata
           from audit_entry where workspace_id = $1 order by id",
    )
    .bind(w.workspace_id)
    .fetch_all(&w.pool)
    .await
    .expect("the audit log")
}

#[tokio::test]
async fn records_an_issue_change_in_its_history_and_syncs_it_to_the_team() {
    let Some((db, w)) = a_workspace().await else {
        return;
    };
    let eng = w.a_team("Engineering", "ENG").await;
    let issue = w.an_issue(eng, "Login loops").await;
    let entry = HistoryEntry {
        issue_id: issue,
        actor_id: Some(w.owner.id),
        kind: "updated",
        changes: json!({ "priority": { "from": 0, "to": 2 } }),
    };
    let mut tx = w.pool.begin().await.expect("a transaction");
    let action = record_issue_history(&mut tx, w.workspace_id, eng, &entry)
        .await
        .expect("recorded");
    tx.commit().await.expect("committed");
    assert_eq!(action.model, "issue_history");
    assert_eq!(action.action, ActionKind::Insert);
    assert_eq!(action.groups, [groups::team(eng)]);
    let data = action.data.expect("the entry");
    assert_eq!(data["issueId"], issue.to_string());
    assert_eq!(data["actorId"], w.owner.id.to_string());
    assert_eq!(data["kind"], "updated");
    assert_eq!(
        data["changes"],
        json!({ "priority": { "from": 0, "to": 2 } })
    );
    let stored: i64 = sqlx::query_scalar("select count(*) from issue_history where issue_id = $1")
        .bind(issue)
        .fetch_one(&w.pool)
        .await
        .expect("history");
    assert_eq!(stored, 1);
    done(db, w).await;
}

#[tokio::test]
async fn audits_a_person_with_where_their_request_came_from() {
    let Some((db, w)) = a_workspace().await else {
        return;
    };
    let mut ctx = CommandContext::new(w.owner.signed_in_with("google"));
    ctx.request = RequestInfo {
        ip: Some("203.0.113.9".into()),
        user_agent: Some("Firefox".into()),
        auth_method: Some("google".into()),
    };
    let mut tx = w.pool.begin().await.expect("a transaction");
    audit(
        &mut tx,
        &ctx,
        w.workspace_id,
        AuditEventType::TeamCreated,
        json!({ "teamId": "t" }),
    )
    .await
    .expect("audited");
    tx.commit().await.expect("committed");
    assert_eq!(
        audit_log(&w).await,
        [(
            "team.created".to_owned(),
            w.owner.id,
            "user".to_owned(),
            Some("203.0.113.9".to_owned()),
            Some("Firefox".to_owned()),
            Some("google".to_owned()),
            json!({ "teamId": "t" }),
        )]
    );
    done(db, w).await;
}

#[tokio::test]
async fn audits_a_change_made_with_an_api_key_as_that_key() {
    let Some((db, w)) = a_workspace().await else {
        return;
    };
    let key = ApiKeyGrant {
        id: Uuid::now_v7(),
        workspace_id: w.workspace_id,
        scope: ApiKeyScope::Admin,
        team_ids: None,
    };
    let mut ctx = CommandContext::new(Who::api_key(w.owner.id, key.clone()));
    ctx.request.auth_method = Some("google".into());
    let mut tx = w.pool.begin().await.expect("a transaction");
    audit(
        &mut tx,
        &ctx,
        w.workspace_id,
        AuditEventType::ApiKeyCreated,
        json!({}),
    )
    .await
    .expect("audited");
    tx.commit().await.expect("committed");
    let log = audit_log(&w).await;
    let [(kind, _, actor_kind, _, _, auth_method, metadata)] = log.as_slice() else {
        panic!("one entry: {log:?}");
    };
    assert_eq!(kind, "api_key.created");
    assert_eq!(actor_kind, "api_key");
    assert_eq!(auth_method.as_deref(), Some("api_key"));
    assert_eq!(*metadata, json!({ "apiKeyId": key.id }));
    done(db, w).await;
}

#[tokio::test]
async fn keeps_no_audit_entry_for_a_change_that_rolled_back() {
    let Some((db, w)) = a_workspace().await else {
        return;
    };
    let ctx = CommandContext::new(w.owner.who());
    let mut tx = w.pool.begin().await.expect("a transaction");
    audit(
        &mut tx,
        &ctx,
        w.workspace_id,
        AuditEventType::TeamDeleted,
        json!({}),
    )
    .await
    .expect("audited");
    tx.rollback().await.expect("rolled back");
    assert_eq!(audit_log(&w).await, Vec::<AuditRow>::new());
    done(db, w).await;
}
