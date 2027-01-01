//! The constants both servers and the browser must agree on, read from the TypeScript source.

fn ts_number(file: &str, name: &str) -> i64 {
    let path = format!("{}/../../../packages/{file}", env!("CARGO_MANIFEST_DIR"));
    let text = std::fs::read_to_string(&path).unwrap_or_else(|e| panic!("{path}: {e}"));
    // The declaration: `const NAME = 1` or `NAME: 1,`, not a mention in a comment.
    let rest = [format!("const {name} = "), format!("{name}: ")]
        .iter()
        .find_map(|decl| text.split_once(decl.as_str()).map(|(_, r)| r))
        .unwrap_or_else(|| panic!("{name} not found in {file}"));
    let digits: String = rest
        .trim_start()
        .chars()
        .take_while(|c| c.is_ascii_digit() || *c == '_')
        .filter(|c| *c != '_')
        .collect();
    digits
        .parse()
        .unwrap_or_else(|_| panic!("{name} is not a number in {file}"))
}

#[test]
fn speaks_the_same_sync_schema_version_as_the_browser() {
    let ts = ts_number(
        "domain/src/sync-protocol/sync-protocol.ts",
        "SYNC_SCHEMA_VERSION",
    );
    assert_eq!(clyra_domain::SYNC_SCHEMA_VERSION, ts);
}

#[test]
fn sends_closed_issues_for_the_same_number_of_days() {
    let ts = ts_number(
        "domain/src/sync-protocol/sync-protocol.ts",
        "EAGER_CLOSED_ISSUE_DAYS",
    );
    assert_eq!(clyra_domain::EAGER_CLOSED_ISSUE_DAYS, ts);
}

#[test]
fn keeps_the_same_number_of_notifications_per_person() {
    let ts = ts_number("commands/src/notifications/notifications.ts", "maxPerUser");
    assert_eq!(clyra_domain::NOTIFICATIONS_PER_USER, ts);
}
