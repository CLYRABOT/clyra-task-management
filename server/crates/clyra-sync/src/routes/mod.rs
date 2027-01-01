//! `/sync/bootstrap` and `/sync/batch`, with the requests and answers of the Node routes
//! (`packages/sync/src/service`). One deliberate difference: a malformed id is a 400
//! `validation` here, where Node answers 500.

use std::collections::HashMap;

use axum::Router;
use axum::body::Body;
use axum::extract::{Query, State};
use axum::http::{HeaderMap, HeaderValue, header};
use axum::response::{IntoResponse, Response};
use axum::routing::get;
use clyra_auth::{SessionCookie, session_of};
use sqlx::PgPool;
use tokio_stream::wrappers::ReceiverStream;
use uuid::Uuid;

use crate::actor::{SignIn, load_actor};
use crate::batch::{Batch, batch};
use crate::bootstrap::{Scope, bootstrap};
use crate::error::SyncError;

/// What the sync routes need from the server.
#[derive(Debug, Clone)]
pub struct SyncState {
    pub pool: PgPool,
    pub cookie: SessionCookie,
}

pub fn router(state: SyncState) -> Router {
    Router::new()
        .route("/sync/bootstrap", get(bootstrap_route))
        .route("/sync/batch", get(batch_route))
        .with_state(state)
}

type Params = Query<HashMap<String, String>>;

/// The signed-in principal and how they signed in, or 401.
async fn signed_in(state: &SyncState, headers: &HeaderMap) -> Result<(Uuid, SignIn), SyncError> {
    let who = session_of(&state.pool, &state.cookie, headers)
        .await?
        .ok_or_else(SyncError::unauthorized)?;
    let principal = Uuid::parse_str(&who.principal_id).map_err(|_| SyncError::unauthorized())?;
    Ok((principal, SignIn::Session(who.login_method)))
}

/// A canonical (hyphenated) uuid, as zod's `z.uuid()` accepts.
fn parse_uuid(raw: Option<&String>) -> Option<Uuid> {
    let raw = raw?;
    if raw.len() != 36 {
        return None;
    }
    Uuid::parse_str(raw).ok()
}

fn required(params: &HashMap<String, String>, field: &str) -> Result<Uuid, SyncError> {
    parse_uuid(params.get(field)).ok_or_else(|| SyncError::invalid(field))
}

const NO_STORE: HeaderValue = HeaderValue::from_static("no-store");

async fn bootstrap_route(
    State(state): State<SyncState>,
    headers: HeaderMap,
    Query(params): Params,
) -> Result<Response, SyncError> {
    let (principal, sign_in) = signed_in(&state, &headers).await?;
    let workspace = required(&params, "workspaceId")?;
    // Ids that aren't uuids are dropped, as Node drops them.
    let teams = params.get("teams").map(|raw| {
        raw.split(',')
            .filter_map(|t| parse_uuid(Some(&t.to_owned())))
            .collect::<Vec<_>>()
    });
    let chunks = bootstrap(&state.pool, workspace, principal, &sign_in, Scope { teams }).await?;
    Ok((
        [
            (
                header::CONTENT_TYPE,
                HeaderValue::from_static("application/x-ndjson; charset=utf-8"),
            ),
            (header::CACHE_CONTROL, NO_STORE),
        ],
        Body::from_stream(ReceiverStream::new(chunks)),
    )
        .into_response())
}

async fn batch_route(
    State(state): State<SyncState>,
    headers: HeaderMap,
    Query(params): Params,
) -> Result<Response, SyncError> {
    let (principal, sign_in) = signed_in(&state, &headers).await?;
    let workspace = required(&params, "workspaceId")?;
    let mut conn = state.pool.acquire().await?;
    let actor = load_actor(&mut conn, workspace, principal, &sign_in).await?;
    let what = match params.get("model").map(String::as_str) {
        Some("issue_history") => Some(Batch::IssueHistory(required(&params, "issueId")?)),
        Some("project_history") => Some(Batch::ProjectHistory(required(&params, "projectId")?)),
        Some("closed_issues") => Some(Batch::ClosedIssues(required(&params, "teamId")?)),
        _ => None,
    };
    let lines = match what {
        Some(what) => batch(&mut conn, &actor, what).await?,
        None => Vec::new(),
    };
    let mut body = String::with_capacity(lines.iter().map(|l| l.len() + 1).sum::<usize>() + 12);
    body.push_str("{\"lines\":[");
    for (i, line) in lines.iter().enumerate() {
        if i > 0 {
            body.push(',');
        }
        body.push_str(line);
    }
    body.push_str("]}");
    Ok((
        [
            (
                header::CONTENT_TYPE,
                HeaderValue::from_static("application/json"),
            ),
            (header::CACHE_CONTROL, NO_STORE),
        ],
        body,
    )
        .into_response())
}
