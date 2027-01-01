use sqlx::{Connection, Executor, PgConnection};

/// The Postgres server tests may use (`DATABASE_URL`), or None: integration tests then skip, as
/// the TypeScript ones do.
pub fn database_url() -> Option<String> {
    std::env::var("DATABASE_URL").ok().filter(|u| !u.is_empty())
}

/// An empty database of its own on the test server, named `clyra_test_<uuid>`. Call
/// [`FreshDatabase::drop_now`] at the end; one left behind by a failed test is harmless and
/// carries the prefix so it can be found.
#[derive(Debug)]
pub struct FreshDatabase {
    pub name: String,
    pub url: String,
    admin_url: String,
}

impl FreshDatabase {
    /// None when no test server is configured.
    ///
    /// # Panics
    ///
    /// When the configured server refuses: a test setup problem, which should fail the test.
    pub async fn create() -> Option<Self> {
        let admin_url = database_url()?;
        let name = format!("clyra_test_{}", uuid::Uuid::now_v7().simple());
        let mut admin = PgConnection::connect(&admin_url)
            .await
            .expect("the test server answers");
        admin
            .execute(format!(r#"create database "{name}""#).as_str())
            .await
            .expect("the test user may create databases");
        let _ = admin.close().await;
        let url = with_database(&admin_url, &name);
        Some(Self {
            name,
            url,
            admin_url,
        })
    }

    /// Drop the database, closing any connection still open to it.
    pub async fn drop_now(self) {
        if let Ok(mut admin) = PgConnection::connect(&self.admin_url).await {
            let _ = admin
                .execute(
                    format!(r#"drop database if exists "{}" with (force)"#, self.name).as_str(),
                )
                .await;
            let _ = admin.close().await;
        }
    }
}

/// The same server URL with another database name (query parameters kept).
fn with_database(url: &str, name: &str) -> String {
    let (base, query) = url
        .split_once('?')
        .map_or((url, None), |(b, q)| (b, Some(q)));
    let server = base.rsplit_once('/').map_or(base, |(s, _)| s);
    match query {
        Some(q) => format!("{server}/{name}?{q}"),
        None => format!("{server}/{name}"),
    }
}
