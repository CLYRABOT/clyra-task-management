//! The schema check: whether a database has every migration this build was written for.

#[test]
fn knows_every_migration_in_the_repository() {
    let known = clyra_db::known_migrations();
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
    assert_eq!(known.first().map(|m| m.tag.as_str()), Some("0000_init"));
}

/// Against the dev database (skipped without `DATABASE_URL`), migrated by the Node server.
#[tokio::test]
async fn finds_a_database_migrated_by_the_node_server_current() {
    let Ok(url) = std::env::var("DATABASE_URL") else {
        return;
    };
    let pool = clyra_db::connect(&url, 1).expect("a postgres URL");
    let state = clyra_db::schema_state(&pool).await;
    assert!(
        matches!(state, Ok(clyra_db::SchemaState::Current)),
        "{state:?}"
    );
}
