//! Teams (`workspace.ts` and `states.ts` in `packages/commands`): creating a team, changing its
//! settings, and who is on it.

mod create;
mod members;
mod update;

pub use create::{CreateTeamInput, create_team};
pub use members::{
    add_team_member, group_change, insert_team_member, join_team, remove_team_member,
    set_team_member_role,
};
pub use update::{Patch, UpdateTeamInput, refuse_taken_key, update_team};
