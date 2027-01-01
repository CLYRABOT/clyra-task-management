//! Starting from the repo's `.env` in development, as the Node server does with
//! `--env-file-if-exists`: the same file gives both servers the same settings.

use clyra_config::{environment_with_file, parse_env_file};

#[test]
fn reads_each_setting_of_the_file() {
    let vars = parse_env_file("CLYRA_URL=http://localhost:5183\nCLYRA_PORT=3000\n");
    assert_eq!(vars["CLYRA_URL"], "http://localhost:5183");
    assert_eq!(vars["CLYRA_PORT"], "3000");
}

#[test]
fn skips_comments_and_blank_lines() {
    let vars = parse_env_file("# the database\n\n  # indented\nDATABASE_URL=postgres://x\n");
    assert_eq!(vars.len(), 1);
    assert_eq!(vars["DATABASE_URL"], "postgres://x");
}

#[test]
fn ends_an_unquoted_value_at_a_comment() {
    let vars = parse_env_file("CLYRA_SIGNUP=open # anyone can join\n");
    assert_eq!(vars["CLYRA_SIGNUP"], "open");
}

#[test]
fn keeps_a_quoted_value_as_written() {
    let vars =
        parse_env_file("OIDC_NAME='Acme # SSO'\nSMTP_FROM=\"Clyra <no-reply@example.com>\"\n");
    assert_eq!(vars["OIDC_NAME"], "Acme # SSO");
    assert_eq!(vars["SMTP_FROM"], "Clyra <no-reply@example.com>");
}

#[test]
fn reads_a_quoted_value_over_several_lines() {
    let text =
        "SAML_CERT=\"-----BEGIN CERTIFICATE-----\nMIIB\n-----END CERTIFICATE-----\"\nNEXT=1\n";
    let vars = parse_env_file(text);
    assert_eq!(
        vars["SAML_CERT"],
        "-----BEGIN CERTIFICATE-----\nMIIB\n-----END CERTIFICATE-----"
    );
    assert_eq!(vars["NEXT"], "1");
}

#[test]
fn expands_newlines_only_in_double_quotes() {
    let vars = parse_env_file("A=\"one\\ntwo\"\nB='one\\ntwo'\n");
    assert_eq!(vars["A"], "one\ntwo");
    assert_eq!(vars["B"], "one\\ntwo");
}

#[test]
fn accepts_export_and_windows_line_endings() {
    let vars = parse_env_file("export CLYRA_ROLE=web\r\nCLYRA_PORT=3000\r\n");
    assert_eq!(vars["CLYRA_ROLE"], "web");
    assert_eq!(vars["CLYRA_PORT"], "3000");
}

#[test]
fn starts_without_a_file_that_is_not_there() {
    let vars = environment_with_file(std::path::Path::new("no/such/.env")).expect("no error");
    assert_eq!(vars, std::env::vars().collect());
}

#[test]
fn lets_the_environment_win_over_the_file() {
    let dir = std::env::temp_dir().join(format!("clyra-env-{}", std::process::id()));
    std::fs::create_dir_all(&dir).expect("a folder");
    let file = dir.join(".env");
    // PATH is always set for the test process, so the file's value must lose.
    std::fs::write(&file, "PATH=/from/the/file\nCLYRA_ONLY_IN_FILE=yes\n").expect("written");
    let vars = environment_with_file(&file).expect("read");
    std::fs::remove_dir_all(&dir).expect("cleaned up");
    assert_eq!(vars["CLYRA_ONLY_IN_FILE"], "yes");
    assert_eq!(Some(&vars["PATH"]), std::env::var("PATH").ok().as_ref());
}
