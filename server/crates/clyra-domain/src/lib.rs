//! Product rules (replaces the rules of `packages/domain` the server needs): pure functions and
//! types, no database or network. The TypeScript package keeps what the browser needs.

mod account;
mod api_key;
mod audit;
mod cycle;
mod document;
mod features;
mod onboarding;
mod preferences;
mod role;
mod security;
mod shared;
mod subscription;
mod sync_protocol;
mod team;
mod team_hierarchy;
mod team_resource;
mod workflow;

pub use account::{
    InviteRole, USERNAME_MAX, USERNAME_MIN, is_email, too_few_items, too_many_items, username,
};
pub use api_key::{ApiKeyGrant, ApiKeyScope};
pub use audit::AuditEventType;
pub use cycle::today_in;
pub use document::{
    DocumentAccess, DocumentAccessContext, DocumentContainer, DocumentLinkAccess,
    DocumentMemberRole, DocumentRoot, document_access,
};
pub use features::{
    GitBranchFormat, PublishPolicy, TeamCreation, WorkWeek, WorkspaceFeatures, can_create_team,
    read_team_creation,
};
pub use onboarding::{
    RESERVED_URL_KEYS, Refusal, hex_color, is_time_zone, js_len, js_slice, js_trim, person_name,
    team_key, team_name, time_zone, too_big, too_small, url_key, workspace_name,
};
pub use preferences::{
    Accent, Appearance, Density, Font, Layout, Preferences, TEAM_ORDER_MAX, is_uuid,
};
pub use role::{MemberStatus, Role};
pub use security::{LoginMethod, WorkspaceSecurity, login_method_allowed, ordered_login_methods};
pub use subscription::{SubscriptionReason, SubscriptionTarget};
pub use sync_protocol::{
    EAGER_CLOSED_ISSUE_DAYS, INVITATIONS_CHANNEL, NOTIFICATIONS_PER_USER, SYNC_SCHEMA_VERSION,
};
pub use team::{
    COMMUNITY_MAX_TEAM_DEPTH, MAX_TEAM_DEPTH, TeamJoinPolicy, TeamMemberRole, TeamPermission,
    TeamSubAccess,
};
pub use team_hierarchy::{
    CyclingTeam, InheritingTeam, TeamNode, cycles_team_id, states_team_id, team_ancestors,
    team_descendants, team_parent_problem,
};
pub use team_resource::{
    MAX_TEAM_RESOURCES, TeamResourceKind, UNKNOWN_RESOURCE_KIND, link_title, web_link,
};
pub use workflow::{
    MAX_LABEL_MERGE, WorkflowStateType, creatable_state_type, label_description, label_name,
    state_name, state_position,
};
