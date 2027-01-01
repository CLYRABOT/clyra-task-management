//! Workspace URLs, names and team keys are refused with the words the web form shows.

use clyra_domain::{hex_color, is_time_zone, team_key, team_name, url_key, workspace_name};

#[test]
fn accepts_a_lowercase_url() {
    assert_eq!(url_key("acme"), Ok("acme".into()));
}

#[test]
fn lowercases_a_url_typed_with_capitals_and_spaces() {
    assert_eq!(url_key("  Acme-Inc "), Ok("acme-inc".into()));
}

#[test]
fn refuses_a_url_shorter_than_three_characters() {
    assert_eq!(url_key("ab"), Err("At least 3 characters"));
}

#[test]
fn refuses_a_url_longer_than_thirty_two_characters() {
    assert_eq!(url_key(&"a".repeat(33)), Err("At most 32 characters"));
}

#[test]
fn refuses_a_reserved_url_such_as_api() {
    assert_eq!(url_key("api"), Err("This URL is reserved"));
}

#[test]
fn refuses_a_url_with_two_dashes_in_a_row_or_a_dash_at_an_end() {
    let message = Err("Lowercase letters, numbers and single dashes only");
    assert_eq!(url_key("a--b"), message);
    assert_eq!(url_key("-acme"), message);
    assert_eq!(url_key("acme-"), message);
    assert_eq!(url_key("acmé"), message);
}

#[test]
fn trims_a_workspace_name_and_needs_two_to_sixty_four_characters() {
    assert_eq!(workspace_name("  Acme "), Ok("Acme".into()));
    assert_eq!(workspace_name(" A "), Err("At least 2 characters"));
    assert_eq!(
        workspace_name(&"a".repeat(65)),
        Err("At most 64 characters")
    );
}

#[test]
fn counts_characters_the_way_the_browser_does() {
    // An emoji is two UTF-16 units in JavaScript, so on its own it is long enough for a name.
    assert_eq!(team_name("🚀"), Ok("🚀".into()));
    assert_eq!(team_name(&"é".repeat(48)), Ok("é".repeat(48)));
}

#[test]
fn needs_a_team_name_of_two_to_forty_eight_characters() {
    assert_eq!(team_name("E"), Err("At least 2 characters"));
    assert_eq!(team_name(&"a".repeat(49)), Err("At most 48 characters"));
}

#[test]
fn uppercases_a_typed_team_key() {
    assert_eq!(team_key(" eng "), Ok("ENG".into()));
}

#[test]
fn refuses_a_team_key_starting_with_a_digit_or_longer_than_five() {
    let message = Err("2–5 letters or digits, starting with a letter");
    assert_eq!(team_key("1AB"), message);
    assert_eq!(team_key("TOOLONG"), message);
    assert_eq!(team_key("E"), message);
    assert_eq!(team_key("E-1"), message);
}

#[test]
fn takes_a_hex_color_in_either_case() {
    assert_eq!(hex_color("#ABCdef"), Ok("#ABCdef".into()));
    assert_eq!(hex_color("red"), Err("Use a hex color like #4f46e5"));
    assert_eq!(hex_color("#abcd"), Err("Use a hex color like #4f46e5"));
}

#[test]
fn knows_the_time_zones_a_browser_knows() {
    for zone in [
        "Asia/Tashkent",
        "asia/tashkent",
        "UTC",
        "EST",
        "+05:00",
        "-0330",
        "+05",
    ] {
        assert!(is_time_zone(zone), "{zone}");
    }
}

#[test]
fn refuses_a_time_zone_nobody_has_heard_of() {
    for zone in ["Mars/Base", "", "+25:00", "+5", "05:00"] {
        assert!(!is_time_zone(zone), "{zone}");
    }
}
