//! Teams (`workspace.ts`, `states.ts` and `teams/` in `packages/commands`): creating a team,
//! changing its settings and visibility, who is on it, and deleting and restoring it.

mod create;
mod delete;
mod members;
mod update;
mod visibility;

pub use create::{CreateTeamInput, create_team};
pub use delete::{
    DeleteTeamInput, TEAM_RESTORE_DAYS, delete_team, list_workspace_teams, purge_deleted_teams,
    restore_team,
};
pub use members::{
    add_team_member, group_change, insert_team_member, join_team, remove_team_member,
    set_team_member_role,
};
pub use update::{Patch, UpdateTeamInput, refuse_taken_key, update_team};
pub use visibility::{VisibilityInput, set_team_visibility};
