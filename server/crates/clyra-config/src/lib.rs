//! Server configuration (replaces `packages/config`): the same environment variables and rules as
//! the TypeScript server, validated once at start so a bad setup stops the process with one
//! readable list of problems.

mod env;
mod env_file;
mod logging;

pub use env::{
    AppEnv, Config, ConfigError, Emails, Oidc, Role, Saml, Signup, Source, load, load_from,
};
pub use env_file::{environment_with_file, parse_env_file};
pub use logging::init_logging;
