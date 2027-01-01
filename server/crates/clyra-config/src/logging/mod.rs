use tracing_subscriber::EnvFilter;

/// Logs as JSON lines (one object per event, like pino today), or readable text in development.
/// `RUST_LOG` overrides the level for finer filters, e.g. `clyra_sync=debug,info`.
pub fn init_logging(level: &str, pretty: bool) {
    let filter = EnvFilter::try_from_default_env().unwrap_or_else(|_| EnvFilter::new(level));
    let builder = tracing_subscriber::fmt().with_env_filter(filter);
    // A second call (tests) keeps the first subscriber.
    let _ = if pretty {
        builder.try_init()
    } else {
        builder.json().flatten_event(true).try_init()
    };
}
