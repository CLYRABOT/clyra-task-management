//! `/api/v1/me` and the person's own settings: where they belong, how far onboarding got,
//! which workspaces their sign-in opens, and answering invitations. Needs `DATABASE_URL`;
//! skipped without.

mod support;

use axum::http::{Method, StatusCode};
use clyra_domain::Role;
use clyra_testing::{FreshDatabase, a_world};
use serde_json::json;
use support::{As, WRITE_KEY, a_key, app, call, signed_in};

#[tokio::test]
async fn lists_the_workspaces_someone_is_active_in_with_their_team_count() {
    let Some(db) = FreshDatabase::migrated().await else {
        return;
    };
    let pool = db.pool(2);
    let acme = a_world(&pool, "Acme").await;
    acme.a_team("Engineering", "ENG").await;
    let left = a_world(&pool, "Left").await;
    let mia = acme.a_person("Mia", Role::Member).await;
    sqlx::query(
        "insert into member (id, workspace_id, principal_id, role, status)
         values (gen_random_uuid(), $1, $2, 'member', 'suspended')",
    )
    .bind(left.workspace_id)
    .bind(mia.id)
    .execute(&pool)
    .await
    .expect("a suspended membership");
    sqlx::query(r#"update "user" set profile_completed_at = now() where id = $1"#)
        .bind(mia.id)
        .execute(&pool)
        .await
        .expect("profile done");
    let cookie = signed_in(&pool, &mia, "email").await;

    let me = call(&app(&pool, true), Method::GET, "/api/v1/me", &cookie, None).await;

    assert_eq!(me.status, StatusCode::OK);
    assert_eq!(me.body["user"]["id"], json!(mia.id));
    let workspaces = me.body["workspaces"].as_array().expect("a list");
    assert_eq!(workspaces.len(), 1, "a suspended membership opens nothing");
    assert_eq!(workspaces[0]["id"], json!(acme.workspace_id));
    assert_eq!(workspaces[0]["role"], "member");
    assert_eq!(workspaces[0]["teamCount"], 1);
    assert_eq!(workspaces[0]["loginBlocked"], json!(null));
    assert_eq!(
        me.body["onboarding"],
        json!({ "step": "done", "workspaceId": acme.workspace_id })
    );
    db.drop_now().await;
}

#[tokio::test]
async fn onboarding_starts_with_the_profile() {
    let Some(db) = FreshDatabase::migrated().await else {
        return;
    };
    let pool = db.pool(2);
    let acme = a_world(&pool, "Acme").await;
    let newcomer = acme.an_outsider("New").await;
    let cookie = signed_in(&pool, &newcomer, "email").await;

    let me = call(&app(&pool, true), Method::GET, "/api/v1/me", &cookie, None).await;

    assert_eq!(
        me.body["onboarding"],
        json!({ "step": "profile", "workspaceId": null })
    );
    assert_eq!(me.body["workspaces"], json!([]));
    db.drop_now().await;
}

#[tokio::test]
async fn a_workspace_that_refuses_the_sign_in_method_is_marked_blocked() {
    let Some(db) = FreshDatabase::migrated().await else {
        return;
    };
    let pool = db.pool(2);
    let acme = a_world(&pool, "Acme").await;
    let mia = acme.a_person("Mia", Role::Member).await;
    acme.allow_only(&["google"], false).await;
    let cookie = signed_in(&pool, &mia, "email").await;

    let me = call(&app(&pool, true), Method::GET, "/api/v1/me", &cookie, None).await;

    assert_eq!(
        me.body["workspaces"][0]["loginBlocked"],
        json!({ "allowedMethods": ["google"] })
    );
    db.drop_now().await;
}

#[tokio::test]
async fn a_key_sees_only_its_workspace_and_no_invitations() {
    let Some(db) = FreshDatabase::migrated().await else {
        return;
    };
    let pool = db.pool(2);
    let acme = a_world(&pool, "Acme").await;
    let other = a_world(&pool, "Other").await;
    let mia = acme.a_person("Mia", Role::Member).await;
    sqlx::query(
        "insert into member (id, workspace_id, principal_id, role)
         values (gen_random_uuid(), $1, $2, 'member')",
    )
    .bind(other.workspace_id)
    .bind(mia.id)
    .execute(&pool)
    .await
    .expect("a second workspace");
    acme.allow_only(&["google"], false).await;
    let key = a_key(&pool, acme.workspace_id, &mia, WRITE_KEY).await;

    let me = call(&app(&pool, true), Method::GET, "/api/v1/me", &key, None).await;

    let workspaces = me.body["workspaces"].as_array().expect("a list");
    assert_eq!(workspaces.len(), 1);
    assert_eq!(workspaces[0]["id"], json!(acme.workspace_id));
    assert_eq!(
        workspaces[0]["loginBlocked"],
        json!(null),
        "a key has no sign-in method"
    );
    assert_eq!(me.body["pendingInvitations"], json!([]));
    db.drop_now().await;
}

#[tokio::test]
async fn a_username_must_be_sent_as_text() {
    let Some(db) = FreshDatabase::migrated().await else {
        return;
    };
    let pool = db.pool(2);
    let acme = a_world(&pool, "Acme").await;
    let cookie = signed_in(&pool, &acme.owner, "email").await;

    let answer = call(
        &app(&pool, true),
        Method::PATCH,
        "/api/v1/me/username",
        &cookie,
        Some(json!({ "username": 7 })),
    )
    .await;

    assert_eq!(answer.status, StatusCode::BAD_REQUEST);
    assert_eq!(
        answer.body["error"],
        json!({
            "code": "validation",
            "message": "Invalid input: expected string, received number",
            "field": "username",
        })
    );
    db.drop_now().await;
}

#[tokio::test]
async fn accepting_needs_a_token_or_an_invitation() {
    let Some(db) = FreshDatabase::migrated().await else {
        return;
    };
    let pool = db.pool(2);
    let acme = a_world(&pool, "Acme").await;
    let cookie = signed_in(&pool, &acme.owner, "email").await;

    let answer = call(
        &app(&pool, true),
        Method::POST,
        "/api/v1/invitations/accept",
        &cookie,
        Some(json!({ "token": 12 })),
    )
    .await;

    assert_eq!(answer.status, StatusCode::BAD_REQUEST);
    assert_eq!(
        answer.body["error"],
        json!({ "code": "validation", "message": "Provide token or invitationId" })
    );
    db.drop_now().await;
}

#[tokio::test]
async fn an_unknown_invitation_link_is_not_found_without_signing_in() {
    let Some(db) = FreshDatabase::migrated().await else {
        return;
    };
    let pool = db.pool(2);

    let answer = call(
        &app(&pool, true),
        Method::GET,
        "/api/invitations/abcdefghijklmnopqrstuvwxyz",
        &As::Nobody,
        None,
    )
    .await;

    assert_eq!(answer.status, StatusCode::NOT_FOUND);
    assert_eq!(
        answer.refusal(),
        ("not_found", "This invitation link isn't valid")
    );
    db.drop_now().await;
}
