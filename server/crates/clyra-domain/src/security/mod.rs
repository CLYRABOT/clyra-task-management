use crate::Role;

/// Ways to sign in that a workspace can allow or refuse (W2).
#[derive(Debug, Clone, Copy, PartialEq, Eq, Hash)]
pub enum LoginMethod {
    Password,
    Email,
    Google,
    Passkey,
    Oidc,
    Saml,
}

impl LoginMethod {
    /// A method as stored (`session.login_method`, `workspace.security`), or None if unknown.
    pub fn parse(s: &str) -> Option<Self> {
        match s {
            "password" => Some(Self::Password),
            "email" => Some(Self::Email),
            "google" => Some(Self::Google),
            "passkey" => Some(Self::Passkey),
            "oidc" => Some(Self::Oidc),
            "saml" => Some(Self::Saml),
            _ => None,
        }
    }
}

/// A workspace's sign-in settings, stored as `workspace.security`.
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct WorkspaceSecurity {
    /// None: every method is allowed.
    pub allowed_login_methods: Option<Vec<LoginMethod>>,
    /// Admins may sign in any way (owners always may, so nobody locks the workspace).
    pub admins_bypass_login_restriction: bool,
}

impl Default for WorkspaceSecurity {
    fn default() -> Self {
        Self {
            allowed_login_methods: None,
            admins_bypass_login_restriction: true,
        }
    }
}

impl WorkspaceSecurity {
    /// Stored settings, tolerant of rows written before a field existed. Anything that isn't a
    /// valid setting as a whole reads as no restriction, as `readWorkspaceSecurity` does.
    pub fn read(raw: Option<&serde_json::Value>) -> Self {
        Self::parse(raw.unwrap_or(&serde_json::Value::Null)).unwrap_or_default()
    }

    fn parse(raw: &serde_json::Value) -> Option<Self> {
        let obj = match raw {
            serde_json::Value::Null => return Some(Self::default()),
            serde_json::Value::Object(o) => o,
            _ => return None,
        };
        let allowed = match obj.get("allowedLoginMethods") {
            None | Some(serde_json::Value::Null) => None,
            Some(serde_json::Value::Array(list)) => {
                let methods = list
                    .iter()
                    .map(|v| v.as_str().and_then(LoginMethod::parse))
                    .collect::<Option<Vec<_>>>()?;
                if methods.is_empty() {
                    return None;
                }
                Some(methods)
            }
            Some(_) => return None,
        };
        let bypass = match obj.get("adminsBypassLoginRestriction") {
            None => true,
            Some(serde_json::Value::Bool(b)) => *b,
            Some(_) => return None,
        };
        Some(Self {
            allowed_login_methods: allowed,
            admins_bypass_login_restriction: bypass,
        })
    }
}

/// May a member whose session used `method` enter the workspace? Owners always may (lockout
/// guard), admins when the bypass is on, and guests because they were invited directly to a
/// team. A session whose method is unknown only passes when nothing is restricted.
pub fn login_method_allowed(
    security: &WorkspaceSecurity,
    role: Role,
    method: Option<LoginMethod>,
) -> bool {
    let Some(allowed) = &security.allowed_login_methods else {
        return true;
    };
    match role {
        Role::Owner | Role::Guest => true,
        Role::Admin if security.admins_bypass_login_restriction => true,
        Role::Admin | Role::Member => method.is_some_and(|m| allowed.contains(&m)),
    }
}
