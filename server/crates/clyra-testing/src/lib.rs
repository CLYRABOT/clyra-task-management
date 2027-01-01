//! The test kit (replaces `packages/commands/testing`): a real Postgres of each test's own, and
//! the helpers business cases are stated with.

mod database;
mod outcome;
mod world;

pub use database::{FreshDatabase, database_url};
pub use outcome::outcome;
pub use world::{Person, Synced, TeamSetup, World, a_world};
