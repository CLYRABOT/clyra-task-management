//! The signed-in person's own routes: who they are and where they belong (`/me`), their profile
//! and preferences, and answering invitations.

use std::collections::HashMap;

use axum::Json;
use axum::extract::{Path, Query, State};
use axum::response::{IntoResponse, Response};
use clyra_commands::{
    InvitationRef, InvitationUser, PreferencesPatch, ProfileInput, TimeZoneInput,
    accept_invitation, check_username, decline_invitation, get_invitation_by_token,
    pending_invitations_for, update_preferences, update_profile, update_time_zone, update_username,
};
use clyra_domain::{
    LoginMethod, Preferences, Role, WorkspaceFeatures, WorkspaceSecurity, login_method_allowed,
};
use serde_json::{Value, json};
use uuid::Uuid;

use super::{ApiState, done};
use crate::caller::Caller;
use crate::error::ApiError;
use crate::input::{Body, id, string_field};

type Answer = Result<Response, ApiError>;

/// Public: what the `/invite/:token` page shows. The token is the credential.
pub async fn invitation_preview(State(s): State<ApiState>, Path(token): Path<String>) -> Answer {
    let mut conn = s.pool.acquire().await?;
    match get_invitation_by_token(&mut conn, &token).await? {
        Some(invitation) => Ok(Json(json!({ "invitation": invitation })).into_response()),
        None => Err(ApiError::not_found("This invitation link isn't valid")),
    }
}

#[derive(sqlx::FromRow)]
struct UserRow {
    id: Uuid,
    name: String,
    email: String,
    username: String,
    email_verified: bool,
    image: Option<String>,
    product_updates: bool,
    preferences: Option<Value>,
    time_zone: Option<String>,
    profile_done: bool,
}

#[derive(sqlx::FromRow)]
struct WorkspaceRow {
    id: Uuid,
    name: String,
    url_key: String,
    logo_url: Option<String>,
    role: String,
    security: Option<Value>,
    features: Option<Value>,
    team_count: i64,
}

/// The person, the workspaces they're an active member of, invitations waiting for them, and
/// where onboarding stands. A key only ever sees its own workspace.
pub async fn me(State(s): State<ApiState>, caller: Caller) -> Answer {
    let mut conn = s.pool.acquire().await?;
    let key_workspace = caller.api_key().map(|k| k.workspace_id);
    let user: Option<UserRow> = sqlx::query_as(
        r#"select id, name, email, username, email_verified, image, product_updates, preferences,
                  time_zone, profile_completed_at is not null as profile_done
             from "user" where id = $1"#,
    )
    .bind(caller.principal())
    .fetch_optional(&mut *conn)
    .await?;
    let Some(user) = user else {
        return Err(ApiError::not_found("User not found"));
    };
    // A suspended membership (left, or suspended by an admin) no longer opens the workspace.
    let workspaces: Vec<WorkspaceRow> = sqlx::query_as(
        "select w.id, w.name, w.url_key, w.logo_url, m.role::text as role, w.security, w.features,
                (select count(*) from team t
                  where t.workspace_id = w.id and t.deleted_at is null) as team_count
           from member m join workspace w on w.id = m.workspace_id
          where m.principal_id = $1 and m.status = 'active'
            and ($2::uuid is null or m.workspace_id = $2)",
    )
    .bind(caller.principal())
    .bind(key_workspace)
    .fetch_all(&mut *conn)
    .await?;
    let method = caller.login_method.as_deref().and_then(LoginMethod::parse);
    let listed: Vec<Value> = workspaces
        .iter()
        .map(|w| {
            let rules = WorkspaceSecurity::read(w.security.as_ref());
            let role = Role::parse(&w.role).unwrap_or(Role::Guest);
            // The app shows "sign in with an allowed method" instead of the workspace (W2).
            let blocked = key_workspace.is_none() && !login_method_allowed(&rules, role, method);
            json!({
                "id": w.id,
                "name": w.name,
                "urlKey": w.url_key,
                "logoUrl": w.logo_url,
                "role": w.role,
                "features": WorkspaceFeatures::read(w.features.as_ref()).to_json(),
                "teamCount": w.team_count,
                "loginBlocked": blocked.then(|| json!({
                    "allowedMethods": rules.to_json()["allowedLoginMethods"]
                        .as_array().cloned().unwrap_or_default(),
                })),
            })
        })
        .collect();
    let first = workspaces.first();
    let step = match first {
        _ if !user.profile_done => "profile",
        None => "workspace",
        Some(w) if w.team_count == 0 => "team",
        Some(_) => "done",
    };
    // Also listed once you have a workspace: the workspace menu shows a count (K3).
    let pending = if key_workspace.is_some() {
        Vec::new()
    } else {
        let who = InvitationUser {
            id: user.id,
            email: user.email.clone(),
            email_verified: user.email_verified,
        };
        pending_invitations_for(&mut conn, &who).await?
    };
    Ok(Json(json!({
        "user": {
            "id": user.id,
            "name": user.name,
            "email": user.email,
            "username": user.username,
            "emailVerified": user.email_verified,
            "image": user.image,
            "productUpdates": user.product_updates,
            "preferences": Preferences::read(user.preferences.as_ref()).to_json(),
            "timeZone": user.time_zone,
        },
        "workspaces": listed,
        "pendingInvitations": pending,
        "onboarding": { "step": step, "workspaceId": first.map(|w| w.id) },
    }))
    .into_response())
}

pub async fn preferences(State(s): State<ApiState>, caller: Caller, body: Body) -> Answer {
    let patch: PreferencesPatch = body.input()?;
    let preferences = update_preferences(&s.pool, &caller.ctx, &patch).await?;
    Ok(Json(json!({ "preferences": preferences.to_json() })).into_response())
}

pub async fn time_zone(State(s): State<ApiState>, caller: Caller, body: Body) -> Answer {
    let input = TimeZoneInput {
        time_zone: string_field(&body, "timeZone")?.to_owned(),
    };
    let result = update_time_zone(&s.pool, &caller.ctx, &input).await?;
    Ok(Json(result).into_response())
}

pub async fn profile(State(s): State<ApiState>, caller: Caller, body: Body) -> Answer {
    let input: ProfileInput = body.input()?;
    let user = update_profile(&s.pool, &caller.ctx, &input).await?;
    Ok(Json(json!({ "user": user })).into_response())
}

pub async fn username_available(
    State(s): State<ApiState>,
    caller: Caller,
    Query(q): Query<HashMap<String, String>>,
) -> Answer {
    let mut conn = s.pool.acquire().await?;
    let raw = q.get("username").map_or("", String::as_str);
    Ok(Json(check_username(&mut conn, &caller.ctx, raw).await?).into_response())
}

pub async fn username(State(s): State<ApiState>, caller: Caller, body: Body) -> Answer {
    let raw = string_field(&body, "username")?;
    Ok(Json(update_username(&s.pool, &caller.ctx, raw).await?).into_response())
}

/// Joins from the link (a token) or from inside the app (the invitation's id).
pub async fn accept(State(s): State<ApiState>, caller: Caller, body: Body) -> Answer {
    let by = match (body.field("token"), body.field("invitationId")) {
        (Some(Value::String(token)), _) => InvitationRef::Token(token.clone()),
        (_, Some(Value::String(invitation))) => InvitationRef::Id(id(invitation)),
        _ => return Err(ApiError::invalid(None, "Provide token or invitationId")),
    };
    Ok(Json(accept_invitation(&s.pool, &caller.ctx, &by).await?).into_response())
}

pub async fn decline(
    State(s): State<ApiState>,
    caller: Caller,
    Path(invitation): Path<String>,
) -> Answer {
    decline_invitation(&s.pool, &caller.ctx, id(&invitation)).await?;
    Ok(done())
}
