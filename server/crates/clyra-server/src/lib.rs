//! The clyra server (replaces `apps/server`): one binary whose role decides what it runs.

mod http;
mod shutdown;

pub use http::{AppState, router};
pub use shutdown::shutdown_signal;
