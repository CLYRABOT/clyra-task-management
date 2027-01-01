//! Product rules (replaces the rules of `packages/domain` the server needs): pure functions and
//! types, no database or network. The TypeScript package keeps what the browser needs.

mod document;
mod role;
mod security;
mod sync_protocol;

pub use document::{
    DocumentAccess, DocumentAccessContext, DocumentContainer, DocumentLinkAccess,
    DocumentMemberRole, DocumentRoot, document_access,
};
pub use role::Role;
pub use security::{LoginMethod, WorkspaceSecurity, login_method_allowed};
pub use sync_protocol::{EAGER_CLOSED_ISSUE_DAYS, NOTIFICATIONS_PER_USER, SYNC_SCHEMA_VERSION};
