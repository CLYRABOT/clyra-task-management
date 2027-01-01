use sqlx::{Connection, Executor, PgConnection, PgPool};
use tokio::sync::OnceCell;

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

    /// A database of its own with every migration applied, cloned from a template that is
    /// migrated once per set of migrations (`clyra_test_tpl_<fingerprint>`), so a test pays for a
    /// copy, not for the migrations. None when no test server is configured.
    ///
    /// # Panics
    ///
    /// When the configured server refuses or a migration fails: a setup problem, which should
    /// fail the test.
    pub async fn migrated() -> Option<Self> {
        let admin_url = database_url()?;
        let template = TEMPLATE
            .get_or_init(|| ensure_template(admin_url.clone()))
            .await
            .clone();
        let name = format!("clyra_test_{}", uuid::Uuid::now_v7().simple());
        let mut admin = PgConnection::connect(&admin_url)
            .await
            .expect("the test server answers");
        admin
            .execute(format!(r#"create database "{name}" template "{template}""#).as_str())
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

    /// A pool of at most `max` connections to this database.
    ///
    /// # Panics
    ///
    /// When the URL isn't a Postgres URL, which [`FreshDatabase`] never makes.
    pub fn pool(&self, max: u32) -> PgPool {
        clyra_db::connect(&self.url, max).expect("a postgres URL")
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

/// The template of this process's migrated databases, made on first use.
static TEMPLATE: OnceCell<String> = OnceCell::const_new();

/// The migrations this build applies, as a short name part: a template made from other
/// migrations is never used.
fn fingerprint() -> String {
    let known = clyra_db::known_migrations();
    let last = known
        .last()
        .map(clyra_db::Migration::hash)
        .unwrap_or_default();
    format!("{}_{}", known.len(), &last[..last.len().min(12)])
}

/// Finds or makes the migrated template. An advisory lock keeps two test processes from making
/// it at once; templates of older migrations are dropped on the way.
async fn ensure_template(admin_url: String) -> String {
    const LOCK: i64 = 0x636c_7972_6174_706c; // "clyratpl"
    let name = format!("clyra_test_tpl_{}", fingerprint());
    let mut admin = PgConnection::connect(&admin_url)
        .await
        .expect("the test server answers");
    sqlx::query("select pg_advisory_lock($1)")
        .bind(LOCK)
        .execute(&mut admin)
        .await
        .expect("the advisory lock");
    let exists: bool =
        sqlx::query_scalar("select exists (select 1 from pg_database where datname = $1)")
            .bind(&name)
            .fetch_one(&mut admin)
            .await
            .expect("pg_database is readable");
    if !exists {
        let stale: Vec<String> = sqlx::query_scalar(
            "select datname from pg_database where datname like 'clyra\\_test\\_tpl\\_%'",
        )
        .fetch_all(&mut admin)
        .await
        .expect("pg_database is readable");
        for old in stale {
            let _ = admin
                .execute(format!(r#"drop database if exists "{old}" with (force)"#).as_str())
                .await;
        }
        // Built under another name and renamed when complete, so a run that dies halfway never
        // leaves a template that looks ready.
        let building = format!("{name}_building");
        let _ = admin
            .execute(format!(r#"drop database if exists "{building}" with (force)"#).as_str())
            .await;
        admin
            .execute(format!(r#"create database "{building}""#).as_str())
            .await
            .expect("the test user may create databases");
        clyra_db::migrate(&with_database(&admin_url, &building))
            .await
            .expect("the migrations apply to an empty database");
        admin
            .execute(format!(r#"alter database "{building}" rename to "{name}""#).as_str())
            .await
            .expect("the finished template can be renamed");
    }
    let _ = sqlx::query("select pg_advisory_unlock($1)")
        .bind(LOCK)
        .execute(&mut admin)
        .await;
    let _ = admin.close().await;
    name
}
