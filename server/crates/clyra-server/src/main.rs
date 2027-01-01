use std::net::{Ipv4Addr, SocketAddr};
use std::process::ExitCode;

use clyra_auth::SessionCookie;
use clyra_config::AppEnv;
use clyra_server::{AppState, router, shutdown_signal};
use clyra_sync::SyncState;

#[tokio::main]
async fn main() -> ExitCode {
    let config = match clyra_config::load() {
        Ok(c) => c,
        Err(err) => {
            eprintln!("{err}");
            return ExitCode::FAILURE;
        }
    };
    clyra_config::init_logging(config.log_level, config.app_env == AppEnv::Development);
    let version = std::env::var("CLYRA_VERSION").unwrap_or_else(|_| "dev".into());

    // `clyra migrate`: apply pending migrations and exit. Until the Rust server takes over
    // migrating at start (plan 09 R1.3), the Node server does that.
    if std::env::args().nth(1).as_deref() == Some("migrate") {
        return match clyra_db::migrate(&config.database_url).await {
            Ok(applied) => {
                tracing::info!(count = applied.len(), ?applied, "migrations up to date");
                ExitCode::SUCCESS
            }
            Err(err) => {
                tracing::error!(error = %err, cause = ?std::error::Error::source(&err), "migrations failed");
                ExitCode::FAILURE
            }
        };
    }
    tracing::info!(role = config.role.as_str(), version, "starting clyra");

    let pool = match clyra_db::connect(&config.database_url, 10) {
        Ok(p) => p,
        Err(err) => {
            tracing::error!(%err, "DATABASE_URL is not usable");
            return ExitCode::FAILURE;
        }
    };
    // Reported in the background: liveness must not wait for Postgres.
    let check = pool.clone();
    tokio::spawn(async move {
        match clyra_db::schema_state(&check).await {
            Ok(clyra_db::SchemaState::Current) => tracing::info!("database schema up to date"),
            // The Node server applies migrations until the Rust migrator takes over (plan 09 R1.3).
            Ok(clyra_db::SchemaState::Behind(missing)) => {
                tracing::warn!(
                    ?missing,
                    "database is missing migrations; /readyz stays not ready"
                );
            }
            Err(err) => tracing::warn!(%err, "Postgres is not reachable; /readyz stays not ready"),
        }
    });

    if !config.role.serves_http() {
        tracing::info!("worker role: no jobs run in Rust yet (plan 09 R5)");
        shutdown_signal().await;
        return ExitCode::SUCCESS;
    }

    let addr = SocketAddr::from((Ipv4Addr::UNSPECIFIED, config.port));
    let listener = match tokio::net::TcpListener::bind(addr).await {
        Ok(l) => l,
        Err(err) => {
            tracing::error!(%err, %addr, "could not listen");
            return ExitCode::FAILURE;
        }
    };
    tracing::info!(%addr, "listening");
    let sync = SyncState {
        pool: pool.clone(),
        cookie: SessionCookie::new(&config.url, &config.secret_key),
    };
    let app = router(AppState {
        pool: pool.clone(),
        version,
        sync: Some(sync),
    });
    if let Err(err) = axum::serve(listener, app)
        .with_graceful_shutdown(shutdown_signal())
        .await
    {
        tracing::error!(%err, "server stopped");
        return ExitCode::FAILURE;
    }
    pool.close().await;
    tracing::info!("stopped");
    ExitCode::SUCCESS
}
