//! Edition capabilities. Core runs with the Community values; a commercial build raises them at
//! startup and passes them in with each command, so no global state decides what is allowed.

use clyra_domain::{COMMUNITY_MAX_TEAM_DEPTH, MAX_TEAM_DEPTH};

#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub struct Capabilities {
    /// Levels of sub-teams below a top-level team (T20).
    pub max_team_depth: u32,
}

impl Default for Capabilities {
    fn default() -> Self {
        Self {
            max_team_depth: COMMUNITY_MAX_TEAM_DEPTH,
        }
    }
}

impl Capabilities {
    /// These capabilities with sub-teams allowed `depth` levels deep, never past what any edition
    /// supports.
    #[must_use]
    pub fn with_max_team_depth(self, depth: u32) -> Self {
        Self {
            max_team_depth: depth.min(MAX_TEAM_DEPTH),
        }
    }
}
