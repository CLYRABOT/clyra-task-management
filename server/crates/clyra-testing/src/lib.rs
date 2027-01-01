//! The test kit (replaces `packages/commands/testing`): what integration tests need to run
//! against a real Postgres without touching the developer's data.

mod database;

pub use database::{FreshDatabase, database_url};
