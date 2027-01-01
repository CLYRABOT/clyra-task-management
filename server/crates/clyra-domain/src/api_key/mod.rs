//! Personal API keys: what a request made with one may reach.

use uuid::Uuid;

use crate::shared::string_enum;

string_enum!(
    /// How much a key may do. Below `Admin`, a key never acts with more than member rights.
    ApiKeyScope {
        Read = "read",
        Write = "write",
        Admin = "admin",
    }
);

/// The key a request was authenticated with.
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct ApiKeyGrant {
    pub id: Uuid,
    /// A key works in the one workspace it was made for.
    pub workspace_id: Uuid,
    pub scope: ApiKeyScope,
    /// The teams it is limited to, or None for every team its owner can see.
    pub team_ids: Option<Vec<Uuid>>,
}
