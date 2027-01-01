//! The constants and lists both servers and the browser must agree on, read from the TypeScript
//! source: a value one side writes, the other must read.

use clyra_domain::{AuditEventType, RESERVED_URL_KEYS, SubscriptionReason, WorkflowStateType};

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

/// The quoted keys of a `const NAME = { "a": …, "b": … }`, `[ "a", "b" ]` or `new Set([ "a" ])` in a
/// TypeScript file, one per line.
fn typescript_list(file: &str, start: &str) -> Vec<String> {
    let path = format!(
        "{}/../../../packages/domain/src/{file}",
        env!("CARGO_MANIFEST_DIR")
    );
    let text = std::fs::read_to_string(&path).expect("the TypeScript domain package is there");
    let from = text.find(start).expect("the list is in the file");
    let body = &text[from..];
    let end = body
        .find("] as const")
        .or_else(|| body.find("} as const"))
        .or_else(|| body.find("]);"))
        .expect("list end");
    body[..end]
        .lines()
        .skip(1)
        .filter_map(|line| {
            let line = line.trim();
            let rest = line.strip_prefix('"')?;
            let key = &rest[..rest.find('"')?];
            Some(key.to_owned())
        })
        .collect()
}

#[test]
fn knows_every_audit_event_type_the_typescript_domain_has_in_the_same_order() {
    let ours: Vec<&str> = AuditEventType::ALL.iter().map(|t| t.as_str()).collect();
    assert_eq!(
        ours,
        typescript_list("audit/audit.ts", "AUDIT_EVENT_TYPES = {")
    );
}

#[test]
fn knows_every_subscription_reason_the_typescript_domain_has() {
    let ours: Vec<&str> = SubscriptionReason::ALL.iter().map(|r| r.as_str()).collect();
    assert_eq!(
        ours,
        typescript_list("notification/notification.ts", "SUBSCRIPTION_REASONS = [")
    );
}

#[test]
fn knows_every_kind_of_status_the_typescript_domain_has_in_the_same_order() {
    let ours: Vec<&str> = WorkflowStateType::ALL.iter().map(|t| t.as_str()).collect();
    assert_eq!(
        ours,
        typescript_list("issue/issue.ts", "WORKFLOW_STATE_TYPES = [")
    );
}

#[test]
fn reads_back_every_audit_event_type_it_writes() {
    for t in AuditEventType::ALL {
        assert_eq!(AuditEventType::parse(t.as_str()), Some(*t));
    }
    assert_eq!(AuditEventType::parse("user.teleported"), None);
}

#[test]
fn hides_only_sign_in_events_behind_the_sign_in_toggle() {
    let hidden: Vec<&str> = AuditEventType::ALL
        .iter()
        .filter(|t| t.is_sign_in())
        .map(|t| t.as_str())
        .collect();
    assert_eq!(hidden, ["user.login", "user.logout", "session.revoked"]);
}

#[test]
fn limits_sub_team_depth_as_the_typescript_domain_does() {
    let file = "domain/src/team-hierarchy/team-hierarchy.ts";
    assert_eq!(
        i64::from(clyra_domain::COMMUNITY_MAX_TEAM_DEPTH),
        ts_number(file, "COMMUNITY_MAX_TEAM_DEPTH")
    );
    assert_eq!(
        i64::from(clyra_domain::MAX_TEAM_DEPTH),
        ts_number(file, "MAX_TEAM_DEPTH")
    );
}

#[test]
fn reserves_the_same_workspace_urls_as_the_web_form() {
    assert_eq!(
        RESERVED_URL_KEYS,
        typescript_list("onboarding/onboarding.ts", "RESERVED_URL_KEYS = new Set([")
    );
}

#[test]
fn announces_invitation_changes_on_the_same_channel() {
    let path = format!(
        "{}/../../../packages/domain/src/sync-protocol/sync-protocol.ts",
        env!("CARGO_MANIFEST_DIR")
    );
    let text = std::fs::read_to_string(&path).expect("the TypeScript sync protocol");
    let declared = format!(
        "INVITATIONS_CHANNEL = \"{}\"",
        clyra_domain::INVITATIONS_CHANNEL
    );
    assert!(text.contains(&declared), "{declared} not in {path}");
}
