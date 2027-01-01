//! Who is acting, and how the request reached us (`CommandContext` and `Who` in
//! `packages/commands`).

use clyra_domain::ApiKeyGrant;
use uuid::Uuid;

use crate::Capabilities;

/// How the person got here, for the workspace's sign-in restriction (W2).
#[derive(Debug, Clone, PartialEq, Eq)]
pub enum SignIn {
    /// A signed-in session, with the method Better Auth recorded (None: a session from before
    /// methods were recorded).
    Session(Option<String>),
    /// Not a person's session (jobs, internal calls), or checked already: no restriction applies.
    Unchecked,
}

/// Someone acting in a workspace: a bare principal (a job, or checking another person), a
/// signed-in session, which also has to pass the workspace's sign-in restrictions, or a request
/// made with a personal API key, held to the key's workspace, scope and teams.
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct Who {
    pub principal_id: Uuid,
    pub sign_in: SignIn,
    pub api_key: Option<ApiKeyGrant>,
}

impl Who {
    /// A principal acting without a session: jobs, and checks made about someone else.
    pub fn principal(principal_id: Uuid) -> Self {
        Self {
            principal_id,
            sign_in: SignIn::Unchecked,
            api_key: None,
        }
    }

    /// Someone signed in with a session recorded as signed in with `method`.
    pub fn session(principal_id: Uuid, method: Option<String>) -> Self {
        Self {
            principal_id,
            sign_in: SignIn::Session(method),
            api_key: None,
        }
    }

    /// Someone who got here the way `sign_in` says.
    pub fn with_sign_in(principal_id: Uuid, sign_in: SignIn) -> Self {
        Self {
            principal_id,
            sign_in,
            api_key: None,
        }
    }

    /// Someone acting through one of their personal API keys.
    pub fn api_key(principal_id: Uuid, key: ApiKeyGrant) -> Self {
        Self {
            principal_id,
            sign_in: SignIn::Unchecked,
            api_key: Some(key),
        }
    }
}

/// Where a request came from, recorded on audit entries.
#[derive(Debug, Clone, Default, PartialEq, Eq)]
pub struct RequestInfo {
    pub ip: Option<String>,
    pub user_agent: Option<String>,
    pub auth_method: Option<String>,
}

/// Everything a command knows about the request besides its input.
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct CommandContext {
    pub who: Who,
    /// Set when the change comes from a sync client, so it can match the delta to its pending
    /// transaction.
    pub client_tx_id: Option<Uuid>,
    pub request: RequestInfo,
    pub capabilities: Capabilities,
}

impl CommandContext {
    /// A context for `who` with no request details, client transaction or raised capabilities.
    pub fn new(who: Who) -> Self {
        Self {
            who,
            client_tx_id: None,
            request: RequestInfo::default(),
            capabilities: Capabilities::default(),
        }
    }
}
