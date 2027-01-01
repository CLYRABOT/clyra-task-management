//! A workspace's own routes: creating one, its settings, its members and its invitations.

use std::collections::HashMap;

use axum::Json;
use axum::extract::{Path, Query, State};
use axum::http::StatusCode;
use axum::response::{IntoResponse, Response};
use clyra_commands::{
    FeaturesPatch, InvitesInput, SecurityPatch, WorkspaceInput, change_member_role, check_url_key,
    create_workspace, invite_members, label_usage, leave_workspace, list_invitations, list_members,
    revoke_invitation, search_invitable, security_settings, suspend_member, unsuspend_member,
    update_security_settings, update_workspace_features,
};
use serde_json::{Value, json};

use super::{ApiState, done};
use crate::caller::Caller;
use crate::error::ApiError;
use crate::input::{Body, id};

type Answer = Result<Response, ApiError>;
type Params = Query<HashMap<String, String>>;

fn param<'a>(q: &'a HashMap<String, String>, name: &str) -> &'a str {
    q.get(name).map_or("", String::as_str)
}

pub async fn check_url(State(s): State<ApiState>, _caller: Caller, Query(q): Params) -> Answer {
    let mut conn = s.pool.acquire().await?;
    Ok(Json(check_url_key(&mut conn, param(&q, "key")).await?).into_response())
}

pub async fn create(State(s): State<ApiState>, caller: Caller, body: Body) -> Answer {
    let input: WorkspaceInput = body.input()?;
    let workspace = create_workspace(&s.pool, &caller.ctx, &input).await?;
    Ok((StatusCode::CREATED, Json(json!({ "workspace": workspace }))).into_response())
}

pub async fn labels_usage(
    State(s): State<ApiState>,
    caller: Caller,
    Path(ws): Path<String>,
) -> Answer {
    Ok(Json(label_usage(&s.pool, &caller.ctx, id(&ws)).await?).into_response())
}

pub async fn security(State(s): State<ApiState>, caller: Caller, Path(ws): Path<String>) -> Answer {
    let mut conn = s.pool.acquire().await?;
    let security = security_settings(&mut conn, &caller.ctx, id(&ws)).await?;
    Ok(Json(json!({ "security": security.to_json() })).into_response())
}

pub async fn update_security(
    State(s): State<ApiState>,
    caller: Caller,
    Path(ws): Path<String>,
    body: Body,
) -> Answer {
    let patch: SecurityPatch = body.input()?;
    let security = update_security_settings(&s.pool, &caller.ctx, id(&ws), &patch).await?;
    Ok(Json(json!({ "security": security.to_json() })).into_response())
}

pub async fn features(
    State(s): State<ApiState>,
    caller: Caller,
    Path(ws): Path<String>,
    body: Body,
) -> Answer {
    let patch: FeaturesPatch = body.input()?;
    let features = update_workspace_features(&s.pool, &caller.ctx, id(&ws), &patch).await?;
    Ok(Json(json!({ "features": features.to_json() })).into_response())
}

pub async fn members(State(s): State<ApiState>, caller: Caller, Path(ws): Path<String>) -> Answer {
    let mut conn = s.pool.acquire().await?;
    let members = list_members(&mut conn, &caller.ctx, id(&ws)).await?;
    Ok(Json(json!({ "members": members })).into_response())
}

/// Changes someone's role, suspends them or takes them back: whichever the body names.
pub async fn update_member(
    State(s): State<ApiState>,
    caller: Caller,
    Path((ws, principal)): Path<(String, String)>,
    body: Body,
) -> Answer {
    let (ws, principal) = (id(&ws), id(&principal));
    if let Some(role) = body.field("role") {
        // Anything but a role's name fails the role check the same way.
        let role = role.as_str().unwrap_or_default();
        change_member_role(&s.pool, &caller.ctx, ws, principal, role).await?;
    }
    match body.field("status") {
        None => {}
        Some(Value::String(status)) if status == "suspended" => {
            suspend_member(&s.pool, &caller.ctx, ws, principal).await?;
        }
        Some(Value::String(status)) if status == "active" => {
            unsuspend_member(&s.pool, &caller.ctx, ws, principal).await?;
        }
        Some(_) => {
            return Err(ApiError::invalid(
                Some("status"),
                "Status must be active or suspended",
            ));
        }
    }
    Ok(done())
}

pub async fn leave(State(s): State<ApiState>, caller: Caller, Path(ws): Path<String>) -> Answer {
    leave_workspace(&s.pool, &caller.ctx, id(&ws)).await?;
    Ok(done())
}

/// Invites people when invitations aren't emailed: the inviter gets the links to pass on.
/// Someone picked by username answers in their inbox, so they need no link.
pub async fn invite(
    State(s): State<ApiState>,
    caller: Caller,
    Path(ws): Path<String>,
    body: Body,
) -> Answer {
    let input: InvitesInput = body.input()?;
    let result = invite_members(&s.pool, &caller.ctx, id(&ws), &input, false).await?;
    let base = url::Url::parse(&s.base_url).map_err(|e| ApiError::Internal(e.to_string()))?;
    let links: Vec<Value> = result
        .tokens
        .iter()
        .filter(|t| t.user_id.is_none())
        .map(|t| {
            let url = base
                .join(&format!("/invite/{}", t.token))
                .map_or_else(|_| String::new(), |u| u.to_string());
            json!({ "email": t.email, "url": url })
        })
        .collect();
    Ok((
        StatusCode::CREATED,
        Json(json!({ "invited": result.invited, "skipped": result.skipped, "links": links })),
    )
        .into_response())
}

pub async fn invitations(
    State(s): State<ApiState>,
    caller: Caller,
    Path(ws): Path<String>,
) -> Answer {
    let mut conn = s.pool.acquire().await?;
    let invitations = list_invitations(&mut conn, &caller.ctx, id(&ws)).await?;
    Ok(Json(json!({ "invitations": invitations })).into_response())
}

pub async fn invitable(
    State(s): State<ApiState>,
    caller: Caller,
    Path(ws): Path<String>,
    Query(q): Params,
) -> Answer {
    let mut conn = s.pool.acquire().await?;
    let people = search_invitable(&mut conn, &caller.ctx, id(&ws), param(&q, "q")).await?;
    Ok(Json(json!({ "people": people })).into_response())
}

pub async fn revoke(
    State(s): State<ApiState>,
    caller: Caller,
    Path((ws, invitation)): Path<(String, String)>,
) -> Answer {
    revoke_invitation(&s.pool, &caller.ctx, id(&ws), id(&invitation)).await?;
    Ok(done())
}
