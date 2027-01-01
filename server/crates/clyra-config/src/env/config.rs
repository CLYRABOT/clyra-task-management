use std::collections::HashMap;
use std::fmt;

use super::parse::{Reader, certificates, domains};

/// Variables as the process received them.
pub type Source = HashMap<String, String>;

#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum AppEnv {
    Development,
    Test,
    Production,
}

/// Which parts of the server this process runs (`CLYRA_ROLE`). Jobs run in `All` and `Worker`.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum Role {
    All,
    Web,
    Worker,
}

impl Role {
    pub fn serves_http(self) -> bool {
        matches!(self, Role::All | Role::Web)
    }
    pub fn runs_jobs(self) -> bool {
        matches!(self, Role::All | Role::Worker)
    }
    pub fn as_str(self) -> &'static str {
        match self {
            Role::All => "all",
            Role::Web => "web",
            Role::Worker => "worker",
        }
    }
}

/// Which emails the server sends (`CLYRA_EMAILS`).
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum Emails {
    All,
    /// Invitations only: account emails (reset, sign-in code, verify) are logged.
    Invitations,
    /// Nothing: admins copy invitation links instead.
    None,
}

#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum Signup {
    Open,
    /// The first user, then invited emails only.
    InviteOnly,
}

/// Sign-in through an OIDC identity provider (ADR-0014).
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct Oidc {
    pub issuer_url: String,
    pub client_id: String,
    pub client_secret: String,
    /// Shown on the button: "Continue with <name>".
    pub name: Option<String>,
}

/// SAML 2.0 sign-in (ADR-0014).
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct Saml {
    pub idp_entity_id: String,
    pub idp_sso_url: String,
    /// The identity provider's signing certificates as PEM (two while it rotates its key).
    pub idp_certs: Vec<String>,
    pub name: Option<String>,
    /// Attribute holding the email address. Default: "email", else the `NameID`.
    pub email_attribute: Option<String>,
}

/// Everything the server reads from its environment.
#[derive(Clone, PartialEq, Eq)]
pub struct Config {
    pub app_env: AppEnv,
    pub url: String,
    pub port: u16,
    pub role: Role,
    pub secret_key: String,
    pub database_url: String,
    /// A tracing filter level: error, warn, info, debug or trace (pino's "fatal" reads as error).
    pub log_level: &'static str,
    /// Uploaded files and other local state.
    pub data_dir: String,
    /// Optional Valkey/Redis cache. Unset: in-process cache.
    pub redis_url: Option<String>,
    pub google_client_id: Option<String>,
    pub google_client_secret: Option<String>,
    /// Company email domains that may use SSO. Set whenever OIDC or SAML is.
    pub sso_domains: Option<Vec<String>>,
    pub oidc: Option<Oidc>,
    pub saml: Option<Saml>,
    /// smtp:// or smtps://. Unset: emails are logged.
    pub smtp_url: Option<String>,
    pub mail_from: String,
    pub emails: Emails,
    /// Block password sign-in until the email address is verified.
    pub require_email_verification: bool,
    pub signup: Signup,
    /// Throttle sign-in, sign-up and reset per IP. None: on in production, off in development.
    pub auth_rate_limit: Option<bool>,
    /// Days the workspace audit log is kept.
    pub audit_retention_days: u16,
}

// Secrets stay out of logs and panic messages.
impl fmt::Debug for Config {
    fn fmt(&self, f: &mut fmt::Formatter<'_>) -> fmt::Result {
        f.debug_struct("Config")
            .field("app_env", &self.app_env)
            .field("url", &self.url)
            .field("port", &self.port)
            .field("role", &self.role)
            .field("log_level", &self.log_level)
            .field("sso_domains", &self.sso_domains)
            .field("emails", &self.emails)
            .field("signup", &self.signup)
            .finish_non_exhaustive()
    }
}

impl Config {
    /// Whether auth routes are rate limited: as set, else only in production.
    pub fn rate_limits_auth(&self) -> bool {
        self.auth_rate_limit
            .unwrap_or(self.app_env == AppEnv::Production)
    }
}

/// Every problem with the configuration, so an operator can fix them all at once.
#[derive(Debug, Clone, PartialEq, Eq, thiserror::Error)]
pub struct ConfigError {
    pub problems: Vec<(String, String)>,
}

impl fmt::Display for ConfigError {
    fn fmt(&self, f: &mut fmt::Formatter<'_>) -> fmt::Result {
        write!(f, "Invalid configuration:")?;
        for (key, message) in &self.problems {
            write!(f, "\n  - {key}: {message}")?;
        }
        Ok(())
    }
}

/// Read the configuration from the process environment.
pub fn load() -> Result<Config, ConfigError> {
    load_from(&std::env::vars().collect())
}

/// Read the configuration from the given variables.
#[expect(clippy::too_many_lines, reason = "one line per variable reads best")]
pub fn load_from(source: &Source) -> Result<Config, ConfigError> {
    let mut r = Reader::new(source);

    let app_env = r.choice(
        "NODE_ENV",
        &[
            ("development", AppEnv::Development),
            ("test", AppEnv::Test),
            ("production", AppEnv::Production),
        ],
        AppEnv::Development,
    );
    let url = r.or("CLYRA_URL", "http://localhost:5183");
    if url::Url::parse(&url).is_err() {
        r.problem("CLYRA_URL", "must be a URL");
    }
    let port = r.number("CLYRA_PORT", 1..=65535, 3000);
    let role = r.choice(
        "CLYRA_ROLE",
        &[
            ("all", Role::All),
            ("web", Role::Web),
            ("worker", Role::Worker),
        ],
        Role::All,
    );
    let secret_key = r.optional("CLYRA_SECRET_KEY").unwrap_or_default();
    if secret_key.chars().count() < 32 {
        r.problem(
            "CLYRA_SECRET_KEY",
            "CLYRA_SECRET_KEY must be at least 32 characters",
        );
    }
    let database_url = r.with_scheme(
        "DATABASE_URL",
        &["postgres", "postgresql"],
        "DATABASE_URL must be a postgres:// URL",
    );
    if database_url.is_none() && r.optional("DATABASE_URL").is_none() {
        r.problem("DATABASE_URL", "required: a postgres:// URL");
    }
    let log_level = r.choice(
        "LOG_LEVEL",
        &[
            ("fatal", "error"),
            ("error", "error"),
            ("warn", "warn"),
            ("info", "info"),
            ("debug", "debug"),
            ("trace", "trace"),
        ],
        "info",
    );
    let data_dir = r.or("CLYRA_DATA_DIR", "./data");
    let redis_url = r.with_scheme(
        "REDIS_URL",
        &["redis", "rediss"],
        "REDIS_URL must be a redis:// or rediss:// URL",
    );
    let google_client_id = r.optional("GOOGLE_CLIENT_ID");
    let google_client_secret = r.optional("GOOGLE_CLIENT_SECRET");

    let sso_domains = match r.optional("SSO_DOMAINS") {
        None => None,
        Some(v) => {
            let list = domains(&v);
            if list.is_none() {
                r.problem("SSO_DOMAINS", "must list domains like company.com");
            }
            list
        }
    };

    let oidc_issuer = r.web_url("OIDC_ISSUER_URL");
    let oidc_client_id = r.optional("OIDC_CLIENT_ID");
    let oidc_client_secret = r.optional("OIDC_CLIENT_SECRET");
    let oidc_name = r.short("OIDC_NAME", 40);

    let saml_entity = r.optional("SAML_IDP_ENTITY_ID");
    let saml_sso = r.web_url("SAML_IDP_SSO_URL");
    let saml_certs = match r.optional("SAML_IDP_CERT") {
        None => None,
        Some(v) => {
            let certs = certificates(&v);
            if certs.is_none() {
                r.problem(
                    "SAML_IDP_CERT",
                    "must be the IdP's X.509 signing certificate",
                );
            }
            certs
        }
    };
    let saml_name = r.short("SAML_NAME", 40);
    let saml_email_attribute = r.optional("SAML_EMAIL_ATTRIBUTE");

    let smtp_url = r.with_scheme(
        "SMTP_URL",
        &["smtp", "smtps"],
        "SMTP_URL must be an smtp:// or smtps:// URL",
    );
    let mail_from = r.or("MAIL_FROM", "Clyra <no-reply@clyra.local>");
    let emails = r.choice(
        "CLYRA_EMAILS",
        &[
            ("all", Emails::All),
            ("invitations", Emails::Invitations),
            ("none", Emails::None),
        ],
        Emails::All,
    );
    let require_email_verification = r.flag("CLYRA_REQUIRE_EMAIL_VERIFICATION").unwrap_or(false);
    let signup = r.choice(
        "CLYRA_SIGNUP",
        &[("open", Signup::Open), ("invite-only", Signup::InviteOnly)],
        Signup::Open,
    );
    let auth_rate_limit = r.flag("CLYRA_AUTH_RATE_LIMIT");
    let audit_retention_days = r.number("CLYRA_AUDIT_RETENTION_DAYS", 1..=3650, 90);

    // Half-configured SSO stops the server instead of quietly leaving the button out.
    let groups: [(&[&str], [bool; 3]); 2] = [
        (
            &["OIDC_ISSUER_URL", "OIDC_CLIENT_ID", "OIDC_CLIENT_SECRET"],
            [
                r.optional("OIDC_ISSUER_URL").is_some(),
                oidc_client_id.is_some(),
                oidc_client_secret.is_some(),
            ],
        ),
        (
            &["SAML_IDP_ENTITY_ID", "SAML_IDP_SSO_URL", "SAML_IDP_CERT"],
            [
                saml_entity.is_some(),
                r.optional("SAML_IDP_SSO_URL").is_some(),
                r.optional("SAML_IDP_CERT").is_some(),
            ],
        ),
    ];
    for (keys, set) in groups {
        if !set.iter().any(|s| *s) {
            continue;
        }
        let first = keys
            .iter()
            .zip(set)
            .find(|(_, s)| *s)
            .map_or("", |(k, _)| *k);
        for (key, is_set) in keys.iter().zip(set) {
            if !is_set {
                r.problem(key, format!("required, because {first} is set"));
            }
        }
        if r.optional("SSO_DOMAINS").is_none() {
            r.problem("SSO_DOMAINS", "required for SSO, e.g. company.com");
        }
    }

    if emails != Emails::All && require_email_verification {
        r.problem(
            "CLYRA_EMAILS",
            "must be all when CLYRA_REQUIRE_EMAIL_VERIFICATION is on",
        );
    }

    // Over plain http anyone on the path could answer as the identity provider.
    for (key, url) in [
        ("OIDC_ISSUER_URL", &oidc_issuer),
        ("SAML_IDP_SSO_URL", &saml_sso),
    ] {
        if let Some(u) = url
            && app_env == AppEnv::Production
            && u.scheme() == "http"
            && u.host_str() != Some("localhost")
        {
            r.problem(key, "must use https in production");
        }
    }

    if !r.problems.is_empty() {
        return Err(ConfigError {
            problems: r.problems,
        });
    }

    let oidc = match (oidc_issuer, oidc_client_id, oidc_client_secret) {
        (Some(issuer), Some(client_id), Some(client_secret)) => Some(Oidc {
            issuer_url: source
                .get("OIDC_ISSUER_URL")
                .cloned()
                .unwrap_or_else(|| issuer.into()),
            client_id,
            client_secret,
            name: oidc_name,
        }),
        _ => None,
    };
    let saml = match (saml_entity, saml_sso, saml_certs) {
        (Some(idp_entity_id), Some(sso), Some(idp_certs)) => Some(Saml {
            idp_entity_id,
            idp_sso_url: source
                .get("SAML_IDP_SSO_URL")
                .cloned()
                .unwrap_or_else(|| sso.into()),
            idp_certs,
            name: saml_name,
            email_attribute: saml_email_attribute,
        }),
        _ => None,
    };

    Ok(Config {
        app_env,
        url,
        port,
        role,
        secret_key,
        database_url: database_url.unwrap_or_default(),
        log_level,
        data_dir,
        redis_url,
        google_client_id,
        google_client_secret,
        sso_domains,
        oidc,
        saml,
        smtp_url,
        mail_from,
        emails,
        require_email_verification,
        signup,
        auth_rate_limit,
        audit_retention_days,
    })
}
