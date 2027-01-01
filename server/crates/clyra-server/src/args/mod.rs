//! The command line: `clyra [migrate] [--env-file-if-exists <path>] [--port <port>]`.
//!
//! Flags, not variables, because `pnpm dev` starts the server through package scripts, where
//! setting a variable doesn't work the same on every shell.

use std::path::PathBuf;

pub const USAGE: &str = "usage: clyra [migrate] [--env-file-if-exists <path>] [--port <port>]";

#[derive(Debug, Default, Clone, PartialEq, Eq)]
pub struct Args {
    /// Apply pending migrations and exit.
    pub migrate: bool,
    /// Settings to read first, as Node's `--env-file-if-exists`; the environment wins.
    pub env_file: Option<PathBuf>,
    /// Listen here instead of `CLYRA_PORT`.
    pub port: Option<u16>,
}

/// The arguments after the program name.
pub fn parse_args(args: impl IntoIterator<Item = String>) -> Result<Args, String> {
    let mut out = Args::default();
    let mut args = args.into_iter();
    while let Some(arg) = args.next() {
        match arg.as_str() {
            "migrate" => out.migrate = true,
            "--env-file-if-exists" => {
                let path = args.next().ok_or("--env-file-if-exists needs a path")?;
                out.env_file = Some(PathBuf::from(path));
            }
            "--port" => {
                let port = args.next().ok_or("--port needs a number")?;
                out.port = Some(port.parse().map_err(|_| format!("not a port: {port}"))?);
            }
            other => return Err(format!("unknown argument: {other}")),
        }
    }
    Ok(out)
}
