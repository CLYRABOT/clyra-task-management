//! Postgres access (replaces `packages/db`). The schema and its migrations still live in
//! `packages/db/drizzle`; until the Rust migrator adopts them (plan 09 R1.3) this crate only checks
//! that the database has every one of them.

mod migrations;
mod pool;

pub use migrations::{Migration, SchemaState, known_migrations, schema_state};
pub use pool::{DbError, connect, ping};
pub use sqlx::PgPool;
