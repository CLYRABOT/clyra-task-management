//! Server configuration (replaces `packages/config`): the same environment variables and rules as
//! the TypeScript server, validated once at start so a bad setup stops the process with one
//! readable list of problems.

mod env;
mod logging;

pub use env::{
    AppEnv, Config, ConfigError, Emails, Oidc, Role, Saml, Signup, Source, load, load_from,
};
pub use logging::init_logging;
