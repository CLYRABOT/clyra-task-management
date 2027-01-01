use std::collections::HashSet;
use std::sync::LazyLock;

use serde::Deserialize;
use sqlx::PgPool;

/// Drizzle's journal of the schema migrations in `packages/db/drizzle`, built into the binary so
/// the server knows which schema it was written for.
const JOURNAL: &str = include_str!("../../../../../packages/db/drizzle/meta/_journal.json");

#[derive(Debug, Clone, PartialEq, Eq, Deserialize)]
pub struct Migration {
    pub idx: u32,
    pub tag: String,
    /// Drizzle records this as the applied migration's `created_at`.
    pub when: i64,
}

#[derive(Deserialize)]
struct Journal {
    entries: Vec<Migration>,
}

// Parsed once. A failure here is a build defect, not a runtime condition: falling back to an
// empty list would make every database look current.
static KNOWN: LazyLock<Vec<Migration>> = LazyLock::new(|| {
    serde_json::from_str::<Journal>(JOURNAL)
        .expect("the Drizzle journal built into the binary is valid")
        .entries
});

/// The migrations this build expects, oldest first.
pub fn known_migrations() -> &'static [Migration] {
    &KNOWN
}

/// How the database's schema compares with the one this build was written for.
#[derive(Debug, Clone, PartialEq, Eq)]
pub enum SchemaState {
    /// Every known migration is applied (newer ones from a later build may be too).
    Current,
    /// Migrations this build needs that the database doesn't have yet, oldest first.
    Behind(Vec<String>),
}

/// Compare the database with the migrations this build knows. A database that was never migrated
/// is behind by all of them.
pub async fn schema_state(pool: &PgPool) -> Result<SchemaState, sqlx::Error> {
    let exists: bool = sqlx::query_scalar(
        "select exists (select 1 from information_schema.tables
          where table_schema = 'drizzle' and table_name = '__drizzle_migrations')",
    )
    .fetch_one(pool)
    .await?;
    let applied: HashSet<i64> = if exists {
        sqlx::query_scalar::<_, i64>("select created_at from drizzle.__drizzle_migrations")
            .fetch_all(pool)
            .await?
            .into_iter()
            .collect()
    } else {
        HashSet::new()
    };
    let missing: Vec<String> = known_migrations()
        .iter()
        .filter(|m| !applied.contains(&m.when))
        .map(|m| m.tag.clone())
        .collect();
    Ok(if missing.is_empty() {
        SchemaState::Current
    } else {
        SchemaState::Behind(missing)
    })
}
