//! The command line `pnpm dev` and operators start the server with.

use std::path::PathBuf;

use clyra_server::{Args, parse_args};

fn args(line: &str) -> Result<Args, String> {
    parse_args(line.split_whitespace().map(String::from))
}

#[test]
fn serves_with_the_environment_alone_by_default() {
    assert_eq!(args(""), Ok(Args::default()));
}

#[test]
fn migrates_and_exits_when_asked() {
    assert!(args("migrate").expect("valid").migrate);
}

#[test]
fn reads_an_env_file_and_listens_on_the_port_given() {
    let parsed = args("--env-file-if-exists ../.env --port 3001").expect("valid");
    assert_eq!(parsed.env_file, Some(PathBuf::from("../.env")));
    assert_eq!(parsed.port, Some(3001));
}

#[test]
fn refuses_a_port_that_is_not_one() {
    assert_eq!(args("--port 99999"), Err("not a port: 99999".into()));
}

#[test]
fn refuses_a_flag_without_its_value() {
    assert!(args("--env-file-if-exists").is_err());
}

#[test]
fn refuses_arguments_it_does_not_know() {
    assert_eq!(args("serve"), Err("unknown argument: serve".into()));
}
