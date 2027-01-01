//! The command layer (replaces `packages/commands`, design 05 §4.1): every write goes through
//! here. A command validates its input, checks membership and role through the policy, runs in
//! one transaction, appends its sync actions and emits its domain events.
//!
//! So far: the shared plumbing every command builds on (plan 09 R3.1), workspaces, and teams with
//! their members (the first part of R3.2).

mod access;
mod audit;
mod capabilities;
mod context;
mod error;
mod history;
pub mod models;
mod outbox;
mod policy;
mod subscriptions;
mod sync_actions;
mod team_hierarchy;
mod teams;
mod workspace;

pub use access::{active_role, is_unique_violation, is_unique_violation_of, require_role};
pub use audit::audit;
pub use capabilities::Capabilities;
pub use context::{CommandContext, RequestInfo, SignIn, Who};
pub use error::{CommandError, ErrorCode};
pub use history::{HistoryEntry, record_issue_history};
pub use outbox::{Change, DomainEvent, emit};
pub use policy::{
    Action, Actor, CheckOptions, Resource, TeamRules, authorize, can, load_actor, refuse_archived,
    refuse_retired, restricted_for, sync_groups_for, team_row_groups,
};
pub use subscriptions::{Subscriber, auto_subscribe};
pub use sync_actions::{ActionKind, PendingAction, append_sync_actions, groups};
pub use team_hierarchy::{
    TreeTeam, lock_team_tree, require_parent_membership, require_team_parent,
    restricted_sub_team_ids, team_nodes,
};
pub use teams::{
    CreateTeamInput, Patch, UpdateTeamInput, add_team_member, create_team, group_change,
    insert_team_member, join_team, refuse_taken_key, remove_team_member, set_team_member_role,
    update_team,
};
pub use workspace::{
    CreatedWorkspace, UrlKeyCheck, WorkspaceInput, check_url_key, create_workspace,
};
