//! `/sync/bootstrap` and `/sync/batch` over HTTP: who gets an answer, who is refused and how, and
//! the shape of what is sent. Needs `DATABASE_URL`; skipped without.

use axum::body::Body;
use axum::http::{Request, StatusCode};
use clyra_auth::SessionCookie;
use clyra_sync::{Hub, SyncState, router};
use clyra_testing::FreshDatabase;
use http_body_util::BodyExt as _;
use serde_json::{Value, json};
use tower::ServiceExt as _;
use uuid::Uuid;

const SECRET: &str = "test-secret-key-that-is-32-chars!!";
/// A Better Auth session cookie for token `tok-alice-1234567890`, signed with [`SECRET`].
const ALICE_COOKIE: &str = "better-auth.session_token=tok-alice-1234567890.Y9a5Cnn%2F0wyoQTnJAFAtYHgFbSHtt1ys%2Fvi584CP4%2Fk%3D";
const ALICE_TOKEN: &str = "tok-alice-1234567890";

struct Place {
    db: FreshDatabase,
    pool: sqlx::PgPool,
    workspace: Uuid,
}

impl Place {
    async fn done(self) {
        self.pool.close().await;
        self.db.drop_now().await;
    }
}

/// Alice, signed in with `login_method`, and a workspace with the given `security`. She is a
/// member with `role`, or not in it when `role` is None.
async fn alice_and_a_workspace(
    role: Option<&str>,
    login_method: &str,
    security: Value,
) -> Option<Place> {
    let db = FreshDatabase::create().await?;
    clyra_db::migrate(&db.url).await.expect("migrated");
    let pool = clyra_db::connect(&db.url, 2).expect("a postgres URL");
    let alice = Uuid::now_v7();
    let workspace = Uuid::now_v7();
    let run = |sql: &'static str| sqlx::query(sql);
    run(r#"insert into "user" (id, name, email, username) values ($1, 'Alice Smith', 'alice@example.com', 'alice')"#)
        .bind(alice)
        .execute(&pool)
        .await
        .expect("user");
    run("insert into principal (id, kind) values ($1, 'user')")
        .bind(alice)
        .execute(&pool)
        .await
        .expect("principal");
    run(
        "insert into session (id, token, user_id, expires_at, login_method)
         values ($1, $2, $3, now() + interval '1 hour', $4)",
    )
    .bind(Uuid::now_v7())
    .bind(ALICE_TOKEN)
    .bind(alice)
    .bind(login_method)
    .execute(&pool)
    .await
    .expect("session");
    run("insert into workspace (id, name, url_key, security, last_sync_id) values ($1, 'Acme', 'acme', $2, 41)")
        .bind(workspace)
        .bind(security)
        .execute(&pool)
        .await
        .expect("workspace");
    if let Some(role) = role {
        sqlx::query("insert into member (id, workspace_id, principal_id, role) values ($1, $2, $3, $4::member_role)")
            .bind(Uuid::now_v7())
            .bind(workspace)
            .bind(alice)
            .bind(role)
            .execute(&pool)
            .await
            .expect("member");
    }
    Some(Place {
        db,
        pool,
        workspace,
    })
}

async fn get(
    place: &Place,
    path: &str,
    cookie: Option<&str>,
) -> (StatusCode, axum::http::HeaderMap, String) {
    let app = router(SyncState {
        pool: place.pool.clone(),
        cookie: SessionCookie::new("http://localhost:5183", SECRET),
        hub: Hub::new(place.pool.clone()),
        allowed_origin: "http://localhost:5183".into(),
    });
    let mut req = Request::get(path);
    if let Some(cookie) = cookie {
        req = req.header("cookie", cookie);
    }
    let res = app
        .oneshot(req.body(Body::empty()).expect("request"))
        .await
        .expect("response");
    let (parts, body) = res.into_parts();
    let bytes = body.collect().await.expect("body").to_bytes();
    (
        parts.status,
        parts.headers,
        String::from_utf8(bytes.to_vec()).expect("utf-8"),
    )
}

fn json_of(body: &str) -> Value {
    serde_json::from_str(body).expect("a JSON body")
}

#[tokio::test]
async fn asks_for_sign_in_without_a_session() {
    let Some(place) = alice_and_a_workspace(Some("member"), "email", json!({})).await else {
        return;
    };
    let path = format!("/sync/bootstrap?workspaceId={}", place.workspace);
    let (status, _, body) = get(&place, &path, None).await;
    assert_eq!(status, StatusCode::UNAUTHORIZED);
    assert_eq!(
        json_of(&body),
        json!({ "error": { "code": "unauthorized", "message": "Sign in required" } })
    );
    place.done().await;
}

#[tokio::test]
async fn refuses_a_workspace_id_that_is_not_a_uuid() {
    let Some(place) = alice_and_a_workspace(Some("member"), "email", json!({})).await else {
        return;
    };
    let (status, _, body) = get(
        &place,
        "/sync/bootstrap?workspaceId=acme",
        Some(ALICE_COOKIE),
    )
    .await;
    assert_eq!(status, StatusCode::BAD_REQUEST);
    assert_eq!(json_of(&body)["error"]["code"], "validation");
    assert_eq!(json_of(&body)["error"]["field"], "workspaceId");
    place.done().await;
}

#[tokio::test]
async fn hides_a_workspace_from_someone_outside_it() {
    let Some(place) = alice_and_a_workspace(None, "email", json!({})).await else {
        return;
    };
    let path = format!("/sync/bootstrap?workspaceId={}", place.workspace);
    let (status, _, body) = get(&place, &path, Some(ALICE_COOKIE)).await;
    assert_eq!(status, StatusCode::NOT_FOUND);
    assert_eq!(
        json_of(&body),
        json!({ "error": { "code": "not_found", "message": "Workspace not found" } })
    );
    place.done().await;
}

#[tokio::test]
async fn refuses_a_session_signed_in_a_way_the_workspace_does_not_allow() {
    let security = json!({ "allowedLoginMethods": ["google"] });
    let Some(place) = alice_and_a_workspace(Some("member"), "email", security).await else {
        return;
    };
    let path = format!("/sync/bootstrap?workspaceId={}", place.workspace);
    let (status, _, body) = get(&place, &path, Some(ALICE_COOKIE)).await;
    assert_eq!(status, StatusCode::FORBIDDEN);
    assert_eq!(json_of(&body)["error"]["code"], "login_method_not_allowed");
    place.done().await;
}

#[tokio::test]
async fn sends_a_member_ndjson_that_ends_with_the_cursor() {
    let Some(place) = alice_and_a_workspace(Some("member"), "email", json!({})).await else {
        return;
    };
    let path = format!("/sync/bootstrap?workspaceId={}", place.workspace);
    let (status, headers, body) = get(&place, &path, Some(ALICE_COOKIE)).await;
    assert_eq!(status, StatusCode::OK, "{body}");
    assert_eq!(
        headers["content-type"],
        "application/x-ndjson; charset=utf-8"
    );
    assert_eq!(headers["cache-control"], "no-store");
    let lines: Vec<Value> = body.lines().map(json_of).collect();
    // Alice herself, then the meta line with the workspace's cursor.
    assert_eq!(lines[0]["m"], "user");
    assert_eq!(lines[0]["d"]["name"], "Alice Smith");
    assert_eq!(lines[0]["d"]["displayName"], "Alice");
    let meta = &lines.last().expect("a meta line")["meta"];
    assert_eq!(meta["lastSyncId"], 41);
    assert_eq!(meta["schemaVersion"], 27);
    assert!(
        meta.get("teams").is_none(),
        "a full bootstrap names no teams"
    );
    assert!(body.ends_with("}\n"));
    place.done().await;
}

#[tokio::test]
async fn answers_an_unknown_batch_with_no_lines() {
    let Some(place) = alice_and_a_workspace(Some("member"), "email", json!({})).await else {
        return;
    };
    let path = format!(
        "/sync/batch?workspaceId={}&model=everything",
        place.workspace
    );
    let (status, headers, body) = get(&place, &path, Some(ALICE_COOKIE)).await;
    assert_eq!(status, StatusCode::OK);
    assert_eq!(headers["cache-control"], "no-store");
    assert_eq!(json_of(&body), json!({ "lines": [] }));
    place.done().await;
}

#[tokio::test]
async fn gives_nothing_for_the_history_of_an_issue_that_is_not_there() {
    let Some(place) = alice_and_a_workspace(Some("member"), "email", json!({})).await else {
        return;
    };
    let path = format!(
        "/sync/batch?workspaceId={}&model=issue_history&issueId={}",
        place.workspace,
        Uuid::now_v7()
    );
    let (status, _, body) = get(&place, &path, Some(ALICE_COOKIE)).await;
    assert_eq!(status, StatusCode::OK);
    assert_eq!(json_of(&body), json!({ "lines": [] }));
    place.done().await;
}
