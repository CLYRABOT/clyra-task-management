//! The `/api/v1` routes this server has taken over, with the paths, bodies and answers of
//! `packages/api/src/app/app.ts`. `server/parity` checks both servers against the same cases.

mod account;
mod teams;
mod workspaces;

use axum::Router;
use axum::http::StatusCode;
use axum::response::{IntoResponse, Response};
use axum::routing::{delete, get, patch, post, put};
use clyra_auth::SessionCookie;
use sqlx::PgPool;

/// What the API routes need from the server.
#[derive(Debug, Clone)]
pub struct ApiState {
    pub pool: PgPool,
    pub cookie: SessionCookie,
    /// The app's public URL (`CLYRA_URL`), for the invitation links it hands out.
    pub base_url: String,
    /// Whether invitations are emailed (`CLYRA_EMAILS` isn't `none`). Sending them isn't on this
    /// server yet (plan 09 R5.3), so while they are, inviting stays on the Node server.
    pub invite_emails: bool,
}

const WS: &str = "/api/v1/workspaces/{ws}";
const TEAM: &str = "/api/v1/workspaces/{ws}/teams/{team}";

pub fn router(state: ApiState) -> Router {
    let mut invitations = get(workspaces::invitations);
    if !state.invite_emails {
        invitations = invitations.post(workspaces::invite);
    }
    Router::new()
        .route("/api/invitations/{token}", get(account::invitation_preview))
        .route("/api/v1/me", get(account::me))
        .route("/api/v1/me/preferences", patch(account::preferences))
        .route("/api/v1/me/time-zone", put(account::time_zone))
        .route("/api/v1/me/profile", patch(account::profile))
        .route(
            "/api/v1/me/username-available",
            get(account::username_available),
        )
        .route("/api/v1/me/username", patch(account::username))
        .route("/api/v1/invitations/accept", post(account::accept))
        .route(
            "/api/v1/invitations/{invitation}/decline",
            post(account::decline),
        )
        .route("/api/v1/workspaces/check-url", get(workspaces::check_url))
        .route("/api/v1/workspaces", post(workspaces::create))
        .route(&format!("{WS}/labels/usage"), get(workspaces::labels_usage))
        .route(
            &format!("{WS}/security"),
            get(workspaces::security).patch(workspaces::update_security),
        )
        .route(&format!("{WS}/features"), patch(workspaces::features))
        .route(&format!("{WS}/members"), get(workspaces::members))
        .route(
            &format!("{WS}/members/{{principal}}"),
            patch(workspaces::update_member),
        )
        .route(&format!("{WS}/leave"), post(workspaces::leave))
        .route(&format!("{WS}/invitations"), invitations)
        .route(&format!("{WS}/invitable"), get(workspaces::invitable))
        .route(
            &format!("{WS}/invitations/{{invitation}}"),
            delete(workspaces::revoke),
        )
        .route(&format!("{WS}/teams"), get(teams::list).post(teams::create))
        .route(&format!("{WS}/admin/teams"), get(teams::admin_list))
        .route(&format!("{WS}/issue-moves/{{id}}"), get(teams::issue_move))
        .route(&format!("{TEAM}/members"), post(teams::add_member))
        .route(
            &format!("{TEAM}/members/{{principal}}"),
            patch(teams::member_role).delete(teams::remove_member),
        )
        .route(&format!("{TEAM}/visibility"), put(teams::visibility))
        .route(&format!("{TEAM}/move-issues"), post(teams::move_issues))
        .route(&format!("{TEAM}/parent"), post(teams::parent))
        .route(&format!("{TEAM}/sub-access"), post(teams::sub_access))
        .route(&format!("{TEAM}/inheritance"), post(teams::inheritance))
        .route(&format!("{TEAM}/convert-plan"), get(teams::convert_plan))
        .route(&format!("{TEAM}/convert"), post(teams::convert))
        .route(&format!("{TEAM}/retire"), post(teams::retire))
        .route(&format!("{TEAM}/unretire"), post(teams::unretire))
        .route(&format!("{TEAM}/delete"), post(teams::delete))
        .route(&format!("{TEAM}/restore"), post(teams::restore))
        .route(&format!("{TEAM}/resources"), post(teams::pin))
        .route(
            &format!("{TEAM}/resources/{{resource}}"),
            delete(teams::unpin),
        )
        .route(&format!("{TEAM}/join"), post(teams::join))
        .with_state(state)
}

/// 204 with no body.
fn done() -> Response {
    StatusCode::NO_CONTENT.into_response()
}
