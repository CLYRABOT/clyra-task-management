//! The workspace and team routes answer as the Node ones do: statuses, bodies, and who sees
//! what. The rules themselves are the commands' and tested there. Needs `DATABASE_URL`; skipped
//! without.

mod support;

use axum::http::{Method, StatusCode};
use clyra_commands::CreateTeamInput;
use clyra_domain::Role;
use clyra_testing::{FreshDatabase, a_world};
use serde_json::{Value, json};
use support::{app, call, signed_in};

#[tokio::test]
async fn a_new_team_is_answered_as_its_whole_row() {
    let Some(db) = FreshDatabase::migrated().await else {
        return;
    };
    let pool = db.pool(2);
    let acme = a_world(&pool, "Acme").await;
    let owner = signed_in(&pool, &acme.owner, "email").await;

    let path = format!("/api/v1/workspaces/{}/teams", acme.workspace_id);
    let body = json!({ "name": "Engineering", "key": "ENG" });
    let answer = call(&app(&pool, true), Method::POST, &path, &owner, Some(body)).await;

    assert_eq!(answer.status, StatusCode::CREATED);
    let team = &answer.body["team"];
    assert_eq!(team["key"], "ENG");
    assert_eq!(team["issueSeq"], 0);
    assert_eq!(team["deletedAt"], Value::Null);
    let created = team["createdAt"].as_str().expect("a timestamp");
    assert!(
        created.ends_with('Z') && created.len() == 24,
        "ISO time: {created}"
    );
    db.drop_now().await;
}

#[tokio::test]
async fn the_team_list_leaves_out_private_teams_someone_is_not_on() {
    let Some(db) = FreshDatabase::migrated().await else {
        return;
    };
    let pool = db.pool(2);
    let acme = a_world(&pool, "Acme").await;
    let eng = acme.a_team("Engineering", "ENG").await;
    let secret = CreateTeamInput {
        name: "Secret".into(),
        key: "SEC".into(),
        private: Some(true),
        ..CreateTeamInput::default()
    };
    clyra_commands::create_team(&pool, &acme.owner.ctx(), acme.workspace_id, &secret)
        .await
        .expect("a private team");
    let mia = acme.a_person("Mia", Role::Member).await;
    let cookie = signed_in(&pool, &mia, "email").await;

    let path = format!("/api/v1/workspaces/{}/teams", acme.workspace_id);
    let answer = call(&app(&pool, true), Method::GET, &path, &cookie, None).await;

    assert_eq!(answer.status, StatusCode::OK);
    let ids: Vec<&Value> = answer.body["teams"]
        .as_array()
        .expect("a list")
        .iter()
        .map(|t| &t["id"])
        .collect();
    assert_eq!(ids, [&json!(eng)]);
    db.drop_now().await;
}

#[tokio::test]
async fn a_member_status_is_active_or_suspended() {
    let Some(db) = FreshDatabase::migrated().await else {
        return;
    };
    let pool = db.pool(2);
    let acme = a_world(&pool, "Acme").await;
    let mia = acme.a_person("Mia", Role::Member).await;
    let owner = signed_in(&pool, &acme.owner, "email").await;
    let api = app(&pool, true);
    let path = format!(
        "/api/v1/workspaces/{}/members/{}",
        acme.workspace_id, mia.id
    );

    let odd = call(
        &api,
        Method::PATCH,
        &path,
        &owner,
        Some(json!({ "status": "away" })),
    )
    .await;
    let suspended = call(
        &api,
        Method::PATCH,
        &path,
        &owner,
        Some(json!({ "status": "suspended" })),
    )
    .await;

    assert_eq!(odd.status, StatusCode::BAD_REQUEST);
    assert_eq!(
        odd.body["error"],
        json!({
            "code": "validation",
            "message": "Status must be active or suspended",
            "field": "status",
        })
    );
    assert_eq!(
        (suspended.status, suspended.body.clone()),
        (StatusCode::NO_CONTENT, Value::Null)
    );
    let status: String =
        sqlx::query_scalar("select status::text from member where principal_id = $1")
            .bind(mia.id)
            .fetch_one(&pool)
            .await
            .expect("the membership");
    assert_eq!(status, "suspended");
    db.drop_now().await;
}

#[tokio::test]
async fn without_invitation_emails_the_inviter_gets_the_links() {
    let Some(db) = FreshDatabase::migrated().await else {
        return;
    };
    let pool = db.pool(2);
    let acme = a_world(&pool, "Acme").await;
    let owner = signed_in(&pool, &acme.owner, "email").await;

    let path = format!("/api/v1/workspaces/{}/invitations", acme.workspace_id);
    let body = json!({ "invites": [{ "email": "new@example.com", "role": "member" }] });
    let answer = call(&app(&pool, false), Method::POST, &path, &owner, Some(body)).await;

    assert_eq!(answer.status, StatusCode::CREATED, "{:?}", answer.body);
    assert_eq!(answer.body["invited"], json!(["new@example.com"]));
    let links = answer.body["links"].as_array().expect("links");
    assert_eq!(links.len(), 1);
    assert_eq!(links[0]["email"], "new@example.com");
    let url = links[0]["url"].as_str().expect("a link");
    assert!(url.starts_with("http://localhost:5183/invite/"), "{url}");
    db.drop_now().await;
}

#[tokio::test]
async fn emailed_invitations_are_left_to_the_node_server() {
    let Some(db) = FreshDatabase::migrated().await else {
        return;
    };
    let pool = db.pool(2);
    let acme = a_world(&pool, "Acme").await;
    let owner = signed_in(&pool, &acme.owner, "email").await;

    let path = format!("/api/v1/workspaces/{}/invitations", acme.workspace_id);
    let body = json!({ "invites": [{ "email": "new@example.com", "role": "member" }] });
    let answer = call(&app(&pool, true), Method::POST, &path, &owner, Some(body)).await;

    assert_eq!(answer.status, StatusCode::METHOD_NOT_ALLOWED);
    let invitations: i64 = sqlx::query_scalar("select count(*) from invitation")
        .fetch_one(&pool)
        .await
        .expect("a count");
    assert_eq!(invitations, 0);
    db.drop_now().await;
}

#[tokio::test]
async fn an_id_that_is_not_a_uuid_is_answered_like_an_unknown_one() {
    let Some(db) = FreshDatabase::migrated().await else {
        return;
    };
    let pool = db.pool(2);
    let acme = a_world(&pool, "Acme").await;
    let owner = signed_in(&pool, &acme.owner, "email").await;
    let api = app(&pool, true);
    let ws = acme.workspace_id;

    let odd = call(
        &api,
        Method::GET,
        &format!("/api/v1/workspaces/{ws}/issue-moves/not-a-uuid"),
        &owner,
        None,
    )
    .await;
    let unknown = call(
        &api,
        Method::GET,
        &format!(
            "/api/v1/workspaces/{ws}/issue-moves/{}",
            uuid::Uuid::now_v7()
        ),
        &owner,
        None,
    )
    .await;

    assert_eq!(odd.status, StatusCode::NOT_FOUND);
    assert_eq!(odd.body, unknown.body);
    db.drop_now().await;
}
