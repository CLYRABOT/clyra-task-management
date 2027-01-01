//! Per-workspace feature switches (`features.ts` in `packages/domain`), stored as
//! `workspace.features`. So far the one the server's commands read: who may create teams (T5).

use serde_json::Value;

use crate::Role;
use crate::shared::string_enum;

string_enum!(
    /// Who may create teams: every member, or owners and admins only.
    TeamCreation {
        Members = "members",
        Admins = "admins",
    }
);

/// The stored team-creation switch; members when it is missing or unknown.
///
/// Node reads the whole object and falls back to every default when any switch is malformed.
/// Switches are written only through the command that validates them all, so a stored row never
/// tells the two apart.
pub fn read_team_creation(features: Option<&Value>) -> TeamCreation {
    features
        .and_then(|f| f.get("teamCreation"))
        .and_then(Value::as_str)
        .and_then(TeamCreation::parse)
        .unwrap_or(TeamCreation::Members)
}

/// Whether someone with this workspace role may create a team. Guests never may.
pub fn can_create_team(role: Role, team_creation: TeamCreation) -> bool {
    match role {
        Role::Owner | Role::Admin => true,
        Role::Member => team_creation == TeamCreation::Members,
        Role::Guest => false,
    }
}
