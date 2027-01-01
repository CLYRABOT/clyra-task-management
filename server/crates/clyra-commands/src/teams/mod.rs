//! Teams (`workspace.ts`, `states.ts` and `teams/` in `packages/commands`): creating a team,
//! changing its settings and visibility, who is on it, pinning resources, retiring it,
//! converting it into a sub-team, and deleting and restoring it.

mod convert;
mod create;
mod delete;
mod issue_move;
mod members;
mod resources;
mod retire;
mod update;
mod visibility;

pub use convert::{
    ClashingLabel, ConvertInput, Converted, MissingMember, ParentState, PlanCycle, PlanCycles,
    PlanParent, PlanState, SubTeamPlan, convert_to_sub_team, plan_sub_team_conversion,
};
pub use create::{CreateTeamInput, create_team};
pub(crate) use delete::everyone_regroups;
pub use delete::{
    DeleteTeamInput, TEAM_RESTORE_DAYS, delete_team, list_workspace_teams, purge_deleted_teams,
    restore_team,
};
pub use issue_move::{IssueMoveInput, TeamIssueMove, start_team_issue_move, team_issue_move};
pub use members::{
    add_team_member, group_change, insert_team_member, join_team, remove_team_member,
    set_team_member_role,
};
pub use resources::{PinInput, pin_team_resource, unpin_team_resource};
pub use retire::{RetireInput, retire_team, unretire_team};
pub use update::{Patch, UpdateTeamInput, refuse_taken_key, update_team};
pub use visibility::{VisibilityInput, set_team_visibility};
