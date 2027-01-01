use axum::extract::State;
use axum::http::{HeaderName, HeaderValue, StatusCode};
use axum::response::IntoResponse;
use axum::routing::get;
use axum::{Json, Router};
use clyra_api::ApiState;
use clyra_db::{PgPool, SchemaState};
use clyra_sync::SyncState;
use serde_json::json;
use tower_http::request_id::{MakeRequestUuid, PropagateRequestIdLayer, SetRequestIdLayer};
use tower_http::set_header::SetResponseHeaderLayer;
use tower_http::trace::TraceLayer;

#[derive(Clone, Debug)]
pub struct AppState {
    pub pool: PgPool,
    pub version: String,
    /// The sync routes; None serves health checks only.
    pub sync: Option<SyncState>,
    /// The REST routes taken over so far; None serves without them.
    pub api: Option<ApiState>,
}

const REQUEST_ID: HeaderName = HeaderName::from_static("x-request-id");

/// The same security headers the TypeScript server sends (Hono's `secureHeaders`).
const SECURE_HEADERS: [(&str, &str); 11] = [
    ("cross-origin-opener-policy", "same-origin"),
    ("cross-origin-resource-policy", "same-origin"),
    ("origin-agent-cluster", "?1"),
    ("referrer-policy", "no-referrer"),
    (
        "strict-transport-security",
        "max-age=15552000; includeSubDomains",
    ),
    ("x-content-type-options", "nosniff"),
    ("x-dns-prefetch-control", "off"),
    ("x-download-options", "noopen"),
    ("x-frame-options", "SAMEORIGIN"),
    ("x-permitted-cross-domain-policies", "none"),
    ("x-xss-protection", "0"),
];

/// Every HTTP route this server has taken over so far. Caddy sends the rest to Node (plan 09).
pub fn router(state: AppState) -> Router {
    let sync = state.sync.clone();
    let api = state.api.clone();
    let mut app = Router::new()
        .route("/healthz", get(healthz))
        .route("/readyz", get(readyz))
        .with_state(state);
    if let Some(sync) = sync {
        app = app.merge(clyra_sync::router(sync));
    }
    if let Some(api) = api {
        app = app.merge(clyra_api::router(api));
    }
    for (name, value) in SECURE_HEADERS {
        app = app.layer(SetResponseHeaderLayer::if_not_present(
            HeaderName::from_static(name),
            HeaderValue::from_static(value),
        ));
    }
    app.layer(TraceLayer::new_for_http())
        .layer(PropagateRequestIdLayer::new(REQUEST_ID))
        .layer(SetRequestIdLayer::new(REQUEST_ID, MakeRequestUuid))
}

/// Liveness: the process is up. Never touches dependencies.
async fn healthz(State(state): State<AppState>) -> impl IntoResponse {
    Json(json!({ "status": "ok", "version": state.version }))
}

/// Readiness: safe to route traffic here (Postgres reachable, every known migration applied).
async fn readyz(State(state): State<AppState>) -> impl IntoResponse {
    // The schema query also proves Postgres answers.
    let ready = matches!(
        clyra_db::schema_state(&state.pool).await,
        Ok(SchemaState::Current)
    );
    let status = if ready {
        StatusCode::OK
    } else {
        StatusCode::SERVICE_UNAVAILABLE
    };
    (
        status,
        Json(json!({ "status": if ready { "ready" } else { "not_ready" } })),
    )
}
