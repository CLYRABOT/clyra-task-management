//! Who may call `/api/v1`: a signed-in session, or a personal API key held to its workspace,
//! its scope and its owner's membership; and how refusals are answered. Needs `DATABASE_URL`;
//! skipped without.

mod support;

use axum::http::{Method, StatusCode};
use clyra_domain::Role;
use clyra_testing::{FreshDatabase, a_world};
use serde_json::json;
use support::{As, KeySetup, WRITE_KEY, a_key, app, call, call_with, cookie_for, signed_in};

#[tokio::test]
async fn refuses_anyone_who_is_not_signed_in() {
    let Some(db) = FreshDatabase::migrated().await else {
        return;
    };
    let pool = db.pool(2);
    let acme = a_world(&pool, "Acme").await;
    let api = app(&pool, true);
    let path = format!("/api/v1/workspaces/{}/members", acme.workspace_id);

    let nobody = call(&api, Method::GET, &path, &As::Nobody, None).await;
    let forged = As::Cookie(cookie_for(
        "tok-made-up",
        "another-secret-of-32-characters!!",
    ));
    let signed_elsewhere = call(&api, Method::GET, &path, &forged, None).await;

    for answer in [nobody, signed_elsewhere] {
        assert_eq!(answer.status, StatusCode::UNAUTHORIZED);
        assert_eq!(answer.refusal(), ("unauthorized", "Sign in required"));
    }
    db.drop_now().await;
}

#[tokio::test]
async fn answers_a_signed_in_member() {
    let Some(db) = FreshDatabase::migrated().await else {
        return;
    };
    let pool = db.pool(2);
    let acme = a_world(&pool, "Acme").await;
    let owner = signed_in(&pool, &acme.owner, "email").await;

    let path = format!("/api/v1/workspaces/{}/members", acme.workspace_id);
    let answer = call(&app(&pool, true), Method::GET, &path, &owner, None).await;

    assert_eq!(answer.status, StatusCode::OK);
    assert_eq!(
        answer.body["members"][0]["principalId"],
        json!(acme.owner.id)
    );
    db.drop_now().await;
}

#[tokio::test]
async fn a_key_acts_as_its_owner_in_its_workspace_and_records_its_use() {
    let Some(db) = FreshDatabase::migrated().await else {
        return;
    };
    let pool = db.pool(2);
    let acme = a_world(&pool, "Acme").await;
    let key = a_key(&pool, acme.workspace_id, &acme.owner, WRITE_KEY).await;

    let path = format!("/api/v1/workspaces/{}/teams", acme.workspace_id);
    let body = json!({ "name": "Platform", "key": "PLA" });
    let answer = call(&app(&pool, true), Method::POST, &path, &key, Some(body)).await;

    assert_eq!(answer.status, StatusCode::CREATED);
    let used: bool = sqlx::query_scalar("select last_used_at is not null from api_key")
        .fetch_one(&pool)
        .await
        .expect("the key");
    assert!(used, "the key's last use is recorded");
    db.drop_now().await;
}

#[tokio::test]
async fn refuses_a_key_that_is_unknown_revoked_expired_or_whose_owner_was_suspended() {
    let Some(db) = FreshDatabase::migrated().await else {
        return;
    };
    let pool = db.pool(2);
    let acme = a_world(&pool, "Acme").await;
    let mia = acme.a_person("Mia", Role::Member).await;
    let ws = acme.workspace_id;
    let revoked = KeySetup {
        revoked: true,
        ..WRITE_KEY
    };
    let expired = KeySetup {
        expired: true,
        ..WRITE_KEY
    };
    let keys = [
        As::Key("clyra_not-a-key-anyone-has".into()),
        As::Key("not-even-a-clyra-key".into()),
        a_key(&pool, ws, &acme.owner, revoked).await,
        a_key(&pool, ws, &acme.owner, expired).await,
        a_key(&pool, ws, &mia, WRITE_KEY).await,
    ];
    acme.suspend(&mia).await;

    let api = app(&pool, true);
    let path = format!("/api/v1/workspaces/{ws}/members");
    for key in &keys {
        let answer = call(&api, Method::GET, &path, key, None).await;
        assert_eq!(answer.status, StatusCode::UNAUTHORIZED, "{key:?}");
        assert_eq!(
            answer.refusal(),
            ("unauthorized", "Invalid, expired or revoked API key")
        );
    }
    db.drop_now().await;
}

#[tokio::test]
async fn a_key_is_held_to_its_scope_its_workspace_and_away_from_the_account() {
    let Some(db) = FreshDatabase::migrated().await else {
        return;
    };
    let pool = db.pool(2);
    let acme = a_world(&pool, "Acme").await;
    let other = a_world(&pool, "Other").await;
    let ws = acme.workspace_id;
    let read = KeySetup {
        scope: "read",
        ..WRITE_KEY
    };
    let read_key = a_key(&pool, ws, &acme.owner, read).await;
    let admin = KeySetup {
        scope: "admin",
        ..WRITE_KEY
    };
    let admin_key = a_key(&pool, ws, &acme.owner, admin).await;
    let api = app(&pool, true);
    let refused = [
        (
            &read_key,
            Method::POST,
            format!("/api/v1/workspaces/{ws}/teams"),
        ),
        (
            &admin_key,
            Method::GET,
            format!("/api/v1/workspaces/{}/members", other.workspace_id),
        ),
        (&admin_key, Method::PATCH, "/api/v1/me/profile".to_owned()),
        (&admin_key, Method::POST, "/api/v1/workspaces".to_owned()),
    ];

    for (key, method, path) in refused {
        let answer = call(&api, method, &path, key, Some(json!({}))).await;
        assert_eq!(answer.status, StatusCode::FORBIDDEN, "{path}");
        assert_eq!(
            answer.refusal(),
            ("forbidden", "This API key can't make this request")
        );
    }
    let reading = call(
        &api,
        Method::GET,
        &format!("/api/v1/workspaces/{ws}/teams"),
        &read_key,
        None,
    )
    .await;
    assert_eq!(reading.status, StatusCode::OK);
    db.drop_now().await;
}

#[tokio::test]
async fn a_refusal_names_its_code_message_and_field() {
    let Some(db) = FreshDatabase::migrated().await else {
        return;
    };
    let pool = db.pool(2);
    let acme = a_world(&pool, "Acme").await;
    let owner = signed_in(&pool, &acme.owner, "email").await;
    let api = app(&pool, true);
    let teams = format!("/api/v1/workspaces/{}/teams", acme.workspace_id);

    let invalid = call(
        &api,
        Method::POST,
        &teams,
        &owner,
        Some(json!({ "name": "", "key": "ENG" })),
    )
    .await;
    let unreadable = call(&api, Method::POST, &teams, &owner, None).await;

    assert_eq!(invalid.status, StatusCode::BAD_REQUEST);
    assert_eq!(invalid.body["error"]["code"], "validation");
    assert_eq!(invalid.body["error"]["field"], "name");
    assert_eq!(unreadable.status, StatusCode::BAD_REQUEST);
    assert_eq!(unreadable.body["error"]["field"], "name");
    db.drop_now().await;
}

#[tokio::test]
async fn an_audit_entry_records_where_the_request_came_from() {
    let Some(db) = FreshDatabase::migrated().await else {
        return;
    };
    let pool = db.pool(2);
    let acme = a_world(&pool, "Acme").await;
    let owner = signed_in(&pool, &acme.owner, "email").await;

    let path = format!("/api/v1/workspaces/{}/security", acme.workspace_id);
    let answer = call_with(
        &app(&pool, true),
        Method::PATCH,
        &path,
        &owner,
        Some(json!({ "allowedLoginMethods": ["email", "google"] })),
        &[
            ("x-forwarded-for", "203.0.113.9, 10.0.0.1"),
            ("user-agent", "Firefox"),
        ],
    )
    .await;

    assert_eq!(answer.status, StatusCode::OK, "{:?}", answer.body);
    let (ip, agent): (Option<String>, Option<String>) = sqlx::query_as(
        "select ip, user_agent from audit_entry
          where workspace_id = $1 order by created_at desc limit 1",
    )
    .bind(acme.workspace_id)
    .fetch_one(&pool)
    .await
    .expect("an audit entry");
    assert_eq!(
        (ip.as_deref(), agent.as_deref()),
        (Some("203.0.113.9"), Some("Firefox"))
    );
    db.drop_now().await;
}
