//! The command layer (replaces `packages/commands`, design 05 §4.1): every write goes through
//! here. A command validates its input, checks membership and role through the policy, runs in
//! one transaction, appends its sync actions and emits its domain events.
//!
//! So far: the shared plumbing every command builds on (plan 09 R3.1), workspaces with their
//! invitations, members, security and feature settings, people's own profiles, teams (their
//! members, visibility, pins, retiring, converting, nesting, moving their issues, deleting and
//! restoring) and their workflow statuses and labels (R3.2).

mod access;
mod audit;
mod capabilities;
mod context;
mod cycles;
mod error;
mod history;
mod invitations;
mod members;
pub mod models;
mod outbox;
mod policy;
mod profile;
mod settings;
mod subscriptions;
mod sync_actions;
mod team_hierarchy;
mod teams;
mod workflow;
mod workspace;

pub use access::{active_role, is_unique_violation, is_unique_violation_of, require_role};
pub use audit::audit;
pub use capabilities::Capabilities;
pub use context::{CommandContext, RequestInfo, SignIn, Who};
pub use cycles::{effective_cycles_team, fold_team_cycles, open_cycle};
pub use error::{CommandError, ErrorCode};
pub use history::{HistoryEntry, record_issue_history};
pub use invitations::{
    Accepted, InvitablePerson, InvitationPreview, InvitationRef, InvitationUser, InviteInput,
    InviteToken, Invited, InvitedUser, InvitesInput, JoinedWorkspace, ListedInvitation,
    PendingInvitation, PreviewWorkspace, accept_invitation, decline_invitation,
    get_invitation_by_token, invite_members, list_invitations, pending_invitations_for,
    revoke_invitation, search_invitable,
};
pub use members::{
    ListedMember, Member, change_member_role, leave_workspace, list_members, suspend_member,
    unsuspend_member,
};
pub use outbox::{Change, DomainEvent, emit};
pub use policy::{
    Action, Actor, CheckOptions, Resource, TeamRules, authorize, can, load_actor, refuse_archived,
    refuse_retired, restricted_for, sync_groups_for, team_row_groups,
};
pub use profile::{
    PreferencesPatch, Profile, ProfileInput, TimeZoneInput, UsernameChange, UsernameCheck,
    check_username, update_preferences, update_profile, update_time_zone, update_username,
};
pub use settings::{
    FeaturesPatch, SecurityPatch, security_settings, update_security_settings,
    update_workspace_features,
};
pub use subscriptions::{Subscriber, auto_subscribe};
pub use sync_actions::{ActionKind, PendingAction, append_sync_actions, groups};
pub use team_hierarchy::{
    InheritanceInput, SetParentInput, SubAccessInput, TreeTeam, effective_states_team,
    label_team_ids, lock_team_tree, require_parent_membership, require_team_parent,
    restricted_sub_team_ids, set_team_inheritance, set_team_parent, set_team_sub_access,
    team_nodes,
};
pub use teams::{
    ClashingLabel, ConvertInput, Converted, CreateTeamInput, DeleteTeamInput, IssueMoveInput,
    MissingMember, ParentState, Patch, PinInput, PlanCycle, PlanCycles, PlanParent, PlanState,
    RetireInput, SubTeamPlan, TEAM_RESTORE_DAYS, TeamIssueMove, UpdateTeamInput, VisibilityInput,
    add_team_member, convert_to_sub_team, create_team, delete_team, group_change,
    insert_team_member, join_team, list_workspace_teams, pin_team_resource,
    plan_sub_team_conversion, purge_deleted_teams, refuse_taken_key, remove_team_member,
    restore_team, retire_team, set_team_member_role, set_team_visibility, start_team_issue_move,
    team_issue_move, unpin_team_resource, unretire_team, update_team,
};
pub use workflow::{
    CreateStateInput, DeleteStateInput, LabelArchiveInput, LabelInput, LabelMergeInput, LabelPatch,
    LabelUsage, LabelUsages, LabelsMerged, StatePatch, archive_label, convert_label_to_group,
    create_label, create_workflow_state, delete_label, delete_workflow_state, label_usage,
    merge_labels, update_label, update_workflow_state,
};
pub use workspace::{
    CreatedWorkspace, UrlKeyCheck, WorkspaceInput, check_url_key, create_workspace,
};
