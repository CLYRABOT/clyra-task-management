//! Health checks: what a load balancer and an orchestrator see (the same cases as apps/server).
#![expect(
    clippy::unwrap_used,
    reason = "a test fails loudly on what it didn't expect"
)]

use axum::body::Body;
use axum::http::{Request, StatusCode};
use clyra_server::{AppState, router};
use http_body_util::BodyExt;
use tower::ServiceExt;

/// A server whose database can't be reached (nothing listens on port 1).
fn without_database() -> AppState {
    AppState {
        pool: clyra_db::connect("postgres://clyra:clyra@127.0.0.1:1/clyra", 1).unwrap(),
        version: "1.2.3".into(),
        sync: None,
        api: None,
    }
}

async fn get(
    state: AppState,
    path: &str,
) -> (StatusCode, axum::http::HeaderMap, serde_json::Value) {
    let res = router(state)
        .oneshot(Request::get(path).body(Body::empty()).unwrap())
        .await
        .unwrap();
    let (parts, body) = res.into_parts();
    let bytes = body.collect().await.unwrap().to_bytes();
    (
        parts.status,
        parts.headers,
        serde_json::from_slice(&bytes).unwrap_or_default(),
    )
}

#[tokio::test]
async fn says_the_process_is_alive_with_its_version_even_without_a_database() {
    let (status, _, body) = get(without_database(), "/healthz").await;
    assert_eq!(status, StatusCode::OK);
    assert_eq!(
        body,
        serde_json::json!({ "status": "ok", "version": "1.2.3" })
    );
}

#[tokio::test]
async fn takes_no_traffic_while_the_database_is_unreachable() {
    let (status, _, body) = get(without_database(), "/readyz").await;
    assert_eq!(status, StatusCode::SERVICE_UNAVAILABLE);
    assert_eq!(body, serde_json::json!({ "status": "not_ready" }));
}

#[tokio::test]
async fn sends_the_security_headers_on_every_response() {
    let (_, headers, _) = get(without_database(), "/healthz").await;
    assert_eq!(headers["x-content-type-options"], "nosniff");
    assert_eq!(headers["x-frame-options"], "SAMEORIGIN");
    assert_eq!(headers["cross-origin-resource-policy"], "same-origin");
    assert_eq!(headers["referrer-policy"], "no-referrer");
}

#[tokio::test]
async fn gives_every_response_a_request_id_for_the_logs() {
    let (_, headers, _) = get(without_database(), "/healthz").await;
    assert_eq!(headers["x-request-id"].len(), 36);
}

#[tokio::test]
async fn keeps_the_request_id_a_proxy_already_gave() {
    let res = router(without_database())
        .oneshot(
            Request::get("/healthz")
                .header("x-request-id", "from-caddy")
                .body(Body::empty())
                .unwrap(),
        )
        .await
        .unwrap();
    assert_eq!(res.headers()["x-request-id"], "from-caddy");
}

/// Against the dev database (skipped without `DATABASE_URL`), migrated by the Node server.
#[tokio::test]
async fn takes_traffic_once_the_database_has_every_migration() {
    let Ok(url) = std::env::var("DATABASE_URL") else {
        return;
    };
    let state = AppState {
        pool: clyra_db::connect(&url, 1).unwrap(),
        version: "dev".into(),
        sync: None,
        api: None,
    };
    let (status, _, body) = get(state, "/readyz").await;
    assert_eq!(status, StatusCode::OK, "{body}");
}
