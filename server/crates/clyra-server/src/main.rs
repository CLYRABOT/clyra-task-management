use std::net::{Ipv4Addr, SocketAddr};
use std::process::ExitCode;

use clyra_api::ApiState;
use clyra_auth::SessionCookie;
use clyra_config::AppEnv;
use clyra_config::Emails;
use clyra_server::{AppState, USAGE, parse_args, router, shutdown_signal};
use clyra_sync::{Hub, SyncState};

#[tokio::main]
async fn main() -> ExitCode {
    let args = match parse_args(std::env::args().skip(1)) {
        Ok(a) => a,
        Err(err) => {
            eprintln!("{err}\n{USAGE}");
            return ExitCode::FAILURE;
        }
    };
    let loaded = match &args.env_file {
        Some(path) => match clyra_config::environment_with_file(path) {
            Ok(source) => clyra_config::load_from(&source),
            Err(err) => {
                eprintln!("could not read {}: {err}", path.display());
                return ExitCode::FAILURE;
            }
        },
        None => clyra_config::load(),
    };
    let mut config = match loaded {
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
    if let Some(port) = args.port {
        config.port = port;
    }
    if args.migrate {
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

    serve_web(&config, pool, version).await
}

/// The web role: HTTP and the live sync sockets until a shutdown signal.
async fn serve_web(
    config: &clyra_config::Config,
    pool: clyra_db::PgPool,
    version: String,
) -> ExitCode {
    let addr = SocketAddr::from((Ipv4Addr::UNSPECIFIED, config.port));
    let listener = match tokio::net::TcpListener::bind(addr).await {
        Ok(l) => l,
        Err(err) => {
            tracing::error!(%err, %addr, "could not listen");
            return ExitCode::FAILURE;
        }
    };
    tracing::info!(%addr, "listening");
    let hub = Hub::new(pool.clone());
    hub.start();
    // Validated at start, so it parses.
    let allowed_origin = url::Url::parse(&config.url)
        .map(|u| u.origin().ascii_serialization())
        .unwrap_or_default();
    let cookie = SessionCookie::new(&config.url, &config.secret_key);
    let api = ApiState {
        pool: pool.clone(),
        cookie: cookie.clone(),
        base_url: config.url.clone(),
        invite_emails: config.emails != Emails::None,
    };
    let sync = SyncState {
        pool: pool.clone(),
        cookie,
        hub: hub.clone(),
        allowed_origin,
    };
    let app = router(AppState {
        pool: pool.clone(),
        version,
        sync: Some(sync),
        api: Some(api),
    });
    if let Err(err) = axum::serve(
        listener,
        // The peer address is the client IP of audit entries when nothing proxies the request.
        app.into_make_service_with_connect_info::<SocketAddr>(),
    )
    .with_graceful_shutdown(async move {
        shutdown_signal().await;
        // Live sockets would hold the shutdown open: close them (1001), clients reconnect.
        hub.shutdown();
    })
    .await
    {
        tracing::error!(%err, "server stopped");
        return ExitCode::FAILURE;
    }
    pool.close().await;
    tracing::info!("stopped");
    ExitCode::SUCCESS
}
