//! The REST API under `/api/v1` (replaces `packages/api`, design 05 §4): each route reads the
//! caller (a session or a personal API key), parses the request, calls a command and answers
//! JSON, with the paths, bodies, statuses and refusals of the Node routes.
//!
//! So far: the routes of workspaces, their settings, members and invitations, people's own
//! profiles, and teams with their members, tree, pins, retiring, deleting and issue moves
//! (plan 09 R3.2).

mod caller;
mod error;
mod input;
mod routes;

pub use caller::{Caller, key_may_call, request_info, resolve_api_key};
pub use error::ApiError;
pub use input::{Body, id, js_type};
pub use routes::{ApiState, router};
