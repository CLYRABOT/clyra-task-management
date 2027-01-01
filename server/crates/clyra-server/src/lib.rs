//! The clyra server (replaces `apps/server`): one binary whose role decides what it runs.

mod args;
mod http;
mod shutdown;

pub use args::{Args, USAGE, parse_args};
pub use http::{AppState, router};
pub use shutdown::shutdown_signal;
