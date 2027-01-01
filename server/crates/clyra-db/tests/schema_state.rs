//! Migrations: a database gets the schema this build was written for, the way Drizzle gives it,
//! so the Node and the Rust server can each migrate it (plan 09 R1.3).

use std::collections::BTreeSet;

use clyra_db::{SchemaState, known_migrations, migrate, schema_state};
use clyra_testing::FreshDatabase;

#[test]
fn carries_every_migration_in_the_repository_in_journal_order() {
    let known = known_migrations();
    let files = std::fs::read_dir(concat!(
        env!("CARGO_MANIFEST_DIR"),
        "/../../../packages/db/drizzle"
    ))
    .map(|d| {
        d.filter_map(Result::ok)
            .filter(|e| e.path().extension().is_some_and(|x| x == "sql"))
            .count()
    })
    .unwrap_or_default();
    assert_eq!(known.len(), files);
    assert_eq!(known.first().map(|m| m.tag), Some("0000_init"));
    assert!(known.windows(2).all(|w| w[0].when < w[1].when));
}

#[test]
fn records_a_migration_with_the_hash_drizzle_gives_it() {
    // sha256 of the empty string, as Node's crypto gives it
    let empty = clyra_db::Migration {
        tag: "x",
        when: 0,
        sql: "",
    };
    assert_eq!(
        empty.hash(),
        "e3b0c44298fc1c149afbf4c8996fb92427ae41e4649b934ca495991b7852b855"
    );
}

#[tokio::test]
async fn brings_an_empty_database_up_to_date() {
    let Some(db) = FreshDatabase::create().await else {
        return;
    };
    let pool = clyra_db::connect(&db.url, 2).expect("a postgres URL");
    assert_eq!(
        schema_state(&pool).await.expect("readable"),
        SchemaState::Behind(known_migrations().iter().map(|m| m.tag).collect())
    );
    // When it migrates
    let applied = migrate(&db.url).await.expect("migrations apply");
    // Then every migration ran once, was recorded as Drizzle records it, and the schema is current
    assert_eq!(applied.len(), known_migrations().len());
    let recorded: Vec<(String, i64)> =
        sqlx::query_as("select hash, created_at from drizzle.__drizzle_migrations order by id")
            .fetch_all(&pool)
            .await
            .expect("recorded");
    let expected: Vec<(String, i64)> = known_migrations()
        .iter()
        .map(|m| (m.hash(), m.when))
        .collect();
    assert_eq!(recorded, expected);
    assert_eq!(
        schema_state(&pool).await.expect("readable"),
        SchemaState::Current
    );
    let issue: bool = sqlx::query_scalar("select to_regclass('public.issue') is not null")
        .fetch_one(&pool)
        .await
        .expect("queried");
    assert!(issue);
    pool.close().await;
    db.drop_now().await;
}

#[tokio::test]
async fn does_nothing_the_second_time() {
    let Some(db) = FreshDatabase::create().await else {
        return;
    };
    migrate(&db.url).await.expect("first run");
    assert_eq!(
        migrate(&db.url).await.expect("second run"),
        Vec::<&str>::new()
    );
    db.drop_now().await;
}

#[tokio::test]
async fn lets_only_one_of_several_starting_servers_migrate() {
    let Some(db) = FreshDatabase::create().await else {
        return;
    };
    // Given three instances starting at once
    let (a, b, c) = tokio::join!(migrate(&db.url), migrate(&db.url), migrate(&db.url));
    let runs = [a.expect("a"), b.expect("b"), c.expect("c")];
    // Then exactly one applied the migrations and the others found nothing to do
    assert_eq!(runs.iter().filter(|r| !r.is_empty()).count(), 1);
    let pool = clyra_db::connect(&db.url, 1).expect("a postgres URL");
    let count: i64 = sqlx::query_scalar("select count(*) from drizzle.__drizzle_migrations")
        .fetch_one(&pool)
        .await
        .expect("counted");
    assert_eq!(usize::try_from(count).ok(), Some(known_migrations().len()));
    pool.close().await;
    db.drop_now().await;
}

#[tokio::test]
async fn leaves_alone_a_migration_edited_after_it_ran() {
    // Drizzle decides by journal time, not by hash; a dev database often has edited files applied.
    let Some(db) = FreshDatabase::create().await else {
        return;
    };
    migrate(&db.url).await.expect("first run");
    let pool = clyra_db::connect(&db.url, 1).expect("a postgres URL");
    sqlx::query("update drizzle.__drizzle_migrations set hash = 'edited' where id = 1")
        .execute(&pool)
        .await
        .expect("updated");
    assert_eq!(
        migrate(&db.url).await.expect("second run"),
        Vec::<&str>::new()
    );
    assert_eq!(
        schema_state(&pool).await.expect("readable"),
        SchemaState::Current
    );
    pool.close().await;
    db.drop_now().await;
}

/// The parity case: the same schema whether Node or Rust migrated. Needs `node` on the PATH.
#[tokio::test]
async fn builds_the_same_schema_as_the_node_migrator() {
    let (Some(rust), Some(node)) = (FreshDatabase::create().await, FreshDatabase::create().await)
    else {
        return;
    };
    migrate(&rust.url).await.expect("rust migrates");
    let script = concat!(
        env!("CARGO_MANIFEST_DIR"),
        "/../../../packages/db/src/migrate/migrate.ts"
    );
    let ran = std::process::Command::new("node")
        .arg(script)
        .env("DATABASE_URL", &node.url)
        .output();
    let Ok(out) = ran else {
        eprintln!("node is not on the PATH: skipping the parity case");
        rust.drop_now().await;
        node.drop_now().await;
        return;
    };
    assert!(
        out.status.success(),
        "node migrate: {}",
        String::from_utf8_lossy(&out.stderr)
    );
    let shape = |url: String| async move {
        let pool = clyra_db::connect(&url, 1).expect("a postgres URL");
        let columns: BTreeSet<(String, String, String, String, Option<String>)> = sqlx::query_as(
            "select table_name::text, column_name::text, data_type::text, is_nullable::text, column_default::text
               from information_schema.columns where table_schema = 'public'",
        )
        .fetch_all(&pool)
        .await
        .expect("columns")
        .into_iter()
        .collect();
        let indexes: BTreeSet<(String, String)> = sqlx::query_as(
            "select indexname::text, indexdef::text from pg_indexes where schemaname = 'public'",
        )
        .fetch_all(&pool)
        .await
        .expect("indexes")
        .into_iter()
        .collect();
        let recorded: Vec<(String, i64)> =
            sqlx::query_as("select hash, created_at from drizzle.__drizzle_migrations order by id")
                .fetch_all(&pool)
                .await
                .expect("recorded");
        pool.close().await;
        (columns, indexes, recorded)
    };
    let (by_rust, by_node) = (shape(rust.url.clone()).await, shape(node.url.clone()).await);
    assert_eq!(by_rust.0, by_node.0, "columns differ");
    assert_eq!(by_rust.1, by_node.1, "indexes differ");
    assert_eq!(by_rust.2, by_node.2, "migration records differ");
    rust.drop_now().await;
    node.drop_now().await;
}
