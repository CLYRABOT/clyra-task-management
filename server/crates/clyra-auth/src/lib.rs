//! Authentication (replaces the reading half of `packages/auth`). Until sign-in itself moves to
//! Rust (plan 09 R8), Better Auth on the Node server writes sessions and cookies; this crate reads
//! them, so a signed-in person is signed in to both servers.

mod session;

pub use session::{SessionCookie, Who, session_of};
