//! Postgres access (replaces `packages/db`). The schema and its migrations still live in
//! `packages/db/drizzle`, built into the binary; both servers apply them the same way.

mod migrations;
mod pool;

pub use migrations::{
    MigrateError, Migration, SchemaState, known_migrations, migrate, schema_state,
};
pub use pool::{DbError, connect, ping};
pub use sqlx::PgPool;
