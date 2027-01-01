//! Who is calling `/api/v1`: a personal API key (`Authorization: Bearer clyra_…`), held to the
//! key's workspace and scope, or else a signed-in session. Either way the request's origin is
//! kept for audit entries (`requestInfo` and the `/api/v1/*` middleware in `packages/api`).

use std::net::SocketAddr;

use axum::extract::{ConnectInfo, FromRequestParts};
use axum::http::request::Parts;
use axum::http::{HeaderMap, Method, header};
use clyra_auth::session_of;
use clyra_commands::{CommandContext, RequestInfo, Who};
use clyra_domain::{ApiKeyGrant, ApiKeyScope, js_slice};
use sha2::{Digest, Sha256};
use sqlx::PgPool;
use uuid::Uuid;

use crate::error::ApiError;
use crate::routes::ApiState;

/// Keys start with this; anything else is never looked up.
const API_KEY_PREFIX: &str = "clyra_";
/// `last_used_at` is written at most once a minute per key.
const LAST_USED_RESOLUTION_SECS: i32 = 60;

/// The caller of an `/api/v1` route, as the commands see them.
#[derive(Debug, Clone)]
pub struct Caller {
    pub ctx: CommandContext,
    /// How the session signed in (None for a key, or a session from before methods were kept).
    pub login_method: Option<String>,
}

impl Caller {
    pub fn principal(&self) -> Uuid {
        self.ctx.who.principal_id
    }

    pub fn api_key(&self) -> Option<&ApiKeyGrant> {
        self.ctx.who.api_key.as_ref()
    }
}

impl FromRequestParts<ApiState> for Caller {
    type Rejection = ApiError;

    async fn from_request_parts(parts: &mut Parts, state: &ApiState) -> Result<Self, ApiError> {
        let request = request_info(&parts.headers, parts.extensions.get());
        if let Some(secret) = bearer(&parts.headers) {
            let (principal, grant) = resolve_api_key(&state.pool, secret)
                .await?
                .ok_or_else(|| ApiError::unauthorized("Invalid, expired or revoked API key"))?;
            if !key_may_call(&grant, &parts.method, parts.uri.path()) {
                return Err(ApiError::forbidden("This API key can't make this request"));
            }
            let mut ctx = CommandContext::new(Who::api_key(principal, grant));
            ctx.request = request;
            return Ok(Self {
                ctx,
                login_method: None,
            });
        }
        let session = session_of(&state.pool, &state.cookie, &parts.headers)
            .await?
            .ok_or_else(|| ApiError::unauthorized("Sign in required"))?;
        let principal = Uuid::parse_str(&session.principal_id)
            .map_err(|_| ApiError::unauthorized("Sign in required"))?;
        let mut ctx = CommandContext::new(Who::session(principal, session.login_method.clone()));
        ctx.request = request;
        Ok(Self {
            ctx,
            login_method: session.login_method,
        })
    }
}

/// The token of `Authorization: Bearer <token>` (scheme in any case), or None.
fn bearer(headers: &HeaderMap) -> Option<&str> {
    let value = headers.get(header::AUTHORIZATION)?.to_str().ok()?;
    let (scheme, rest) = value.split_once(char::is_whitespace)?;
    if !scheme.eq_ignore_ascii_case("bearer") {
        return None;
    }
    let token = rest.trim_start();
    let valid = !token.is_empty() && !token.contains(char::is_whitespace);
    valid.then_some(token)
}

fn sha256_hex(secret: &str) -> String {
    Sha256::digest(secret.as_bytes())
        .iter()
        .fold(String::with_capacity(64), |mut hex, byte| {
            use std::fmt::Write as _;
            let _ = write!(hex, "{byte:02x}");
            hex
        })
}

#[derive(sqlx::FromRow)]
struct KeyRow {
    id: Uuid,
    workspace_id: Uuid,
    principal_id: Uuid,
    scope: String,
    team_ids: Option<Vec<Uuid>>,
    expired: bool,
}

/// The owner and grant of a live key: not revoked, not expired, and its owner still an active
/// member of the key's workspace. Records the use, at most once a minute.
pub async fn resolve_api_key(
    pool: &PgPool,
    secret: &str,
) -> Result<Option<(Uuid, ApiKeyGrant)>, sqlx::Error> {
    if !secret.starts_with(API_KEY_PREFIX) || secret.encode_utf16().count() > 200 {
        return Ok(None);
    }
    let row: Option<KeyRow> = sqlx::query_as(
        "select k.id, k.workspace_id, k.principal_id, k.scope, k.team_ids,
                coalesce(k.expires_at <= now(), false) as expired
           from api_key k
           join member m on m.workspace_id = k.workspace_id
                        and m.principal_id = k.principal_id
                        and m.status = 'active'
          where k.token_hash = $1 and k.revoked_at is null",
    )
    .bind(sha256_hex(secret))
    .fetch_optional(pool)
    .await?;
    let Some(key) = row.filter(|k| !k.expired) else {
        return Ok(None);
    };
    // A key with a scope this server doesn't know grants nothing.
    let Some(scope) = ApiKeyScope::parse(&key.scope) else {
        return Ok(None);
    };
    sqlx::query(
        "update api_key set last_used_at = now()
          where id = $1
            and (last_used_at is null or last_used_at < now() - make_interval(secs => $2))",
    )
    .bind(key.id)
    .bind(f64::from(LAST_USED_RESOLUTION_SECS))
    .execute(pool)
    .await?;
    Ok(Some((
        key.principal_id,
        ApiKeyGrant {
            id: key.id,
            workspace_id: key.workspace_id,
            scope,
            team_ids: key.team_ids,
        },
    )))
}

/// The route-level part of a key's limits (`keyMayCall`): its own workspace only, reads only for
/// `read` keys, and no account management (sessions, profile, other workspaces, or keys
/// themselves). Roles and teams are enforced by the commands from the grant.
pub fn key_may_call(grant: &ApiKeyGrant, method: &Method, path: &str) -> bool {
    let is_read = *method == Method::GET || *method == Method::HEAD;
    if grant.scope == ApiKeyScope::Read && !is_read {
        return false;
    }
    if let Some(rest) = path.strip_prefix("/api/v1/workspaces/") {
        let mut segments = rest.split('/');
        let workspace = segments.next().unwrap_or_default();
        if !workspace.is_empty() {
            let area = segments.next().filter(|s| !s.is_empty());
            return workspace == grant.workspace_id.to_string() && area != Some("api-keys");
        }
    }
    match path {
        "/api/v1/me" | "/api/v1/audit/event-types" => is_read,
        "/api/v1/uploads" => true,
        _ => is_read && is_attachment_path(path),
    }
}

/// `/api/v1/attachments/<id>` or `/api/v1/attachments/<id>/<name>`.
fn is_attachment_path(path: &str) -> bool {
    let Some(rest) = path.strip_prefix("/api/v1/attachments/") else {
        return false;
    };
    let mut segments = rest.split('/');
    let id = segments.next().unwrap_or_default();
    let _name = segments.next();
    !id.is_empty() && segments.next().is_none()
}

/// Where a request came from: the first `X-Forwarded-For` hop, else `X-Real-IP`, else the socket
/// peer; and the user agent, cut to 500 characters.
pub fn request_info(headers: &HeaderMap, peer: Option<&ConnectInfo<SocketAddr>>) -> RequestInfo {
    let text = |name: &str| {
        headers
            .get(name)
            .and_then(|v| v.to_str().ok())
            .filter(|v| !v.is_empty())
    };
    let forwarded = text("x-forwarded-for")
        .and_then(|v| v.split(',').next())
        .map(str::trim)
        .filter(|v| !v.is_empty());
    let socket = peer.map(|ConnectInfo(addr)| {
        let ip = addr.ip().to_string();
        ip.strip_prefix("::ffff:").map(str::to_owned).unwrap_or(ip)
    });
    let ip = forwarded
        .or_else(|| text("x-real-ip"))
        .map(str::to_owned)
        .or(socket);
    RequestInfo {
        ip,
        user_agent: headers
            .get(header::USER_AGENT)
            .and_then(|v| v.to_str().ok())
            .map(|ua| js_slice(ua, 500).to_owned()),
        auth_method: None,
    }
}
