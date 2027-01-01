//! A team's pinned links and whose cycle schedule it follows: the rules of `team-resource.ts`,
//! `team-hierarchy.ts` and `cycle.ts` in `packages/domain`.

use clyra_domain::{CyclingTeam, cycles_team_id, link_title, today_in, web_link};
use jiff::Timestamp;
use uuid::Uuid;

#[test]
fn a_link_without_a_scheme_gets_https() {
    assert_eq!(
        web_link("  docs.example.com/runbook "),
        Ok("https://docs.example.com/runbook".to_owned())
    );
}

#[test]
fn a_link_with_a_web_scheme_is_kept_as_typed() {
    assert_eq!(web_link("HTTP://X.org"), Ok("HTTP://X.org".to_owned()));
    assert_eq!(
        web_link("docs.example.com/a b"),
        Ok("https://docs.example.com/a b".to_owned())
    );
}

#[test]
fn a_link_a_browser_wouldnt_open_as_a_web_page_is_refused() {
    let refused = Err("Enter a web address, like https://example.com");
    assert_eq!(web_link("javascript:alert(1)"), refused);
    assert_eq!(web_link("ftp://x.org"), refused);
    assert_eq!(web_link("localhost:3000"), refused, "reads as a scheme");
    assert_eq!(web_link("https://"), refused);
    assert_eq!(web_link("exa mple.com"), refused);
}

#[test]
fn a_link_must_be_there_and_not_too_long() {
    assert_eq!(web_link("   "), Err("Enter a link"));
    assert_eq!(web_link(&"x".repeat(2049)), Err("That link is too long"));
}

#[test]
fn a_links_label_is_trimmed_and_dropped_when_empty() {
    assert_eq!(
        link_title(Some("  Runbook ")),
        Ok(Some("Runbook".to_owned()))
    );
    assert_eq!(link_title(Some("   ")), Ok(None));
    assert_eq!(link_title(None), Ok(None));
    assert_eq!(
        link_title(Some(&"x".repeat(121))),
        Err("At most 120 characters")
    );
}

fn team(parent: Option<Uuid>, cycles: bool) -> CyclingTeam {
    CyclingTeam {
        id: Uuid::now_v7(),
        parent_id: parent,
        cycles_enabled: cycles,
    }
}

#[test]
fn a_sub_team_follows_the_topmost_team_above_it_that_runs_cycles() {
    let top = team(None, true);
    let middle = team(Some(top.id), true);
    let leaf = team(Some(middle.id), false);
    let teams = [top, middle, leaf];
    assert_eq!(cycles_team_id(&teams, leaf.id), top.id);
    assert_eq!(cycles_team_id(&teams, middle.id), top.id);
}

#[test]
fn a_team_with_no_cycling_team_above_it_keeps_its_own_schedule() {
    let top = team(None, false);
    let leaf = team(Some(top.id), true);
    assert_eq!(cycles_team_id(&[top, leaf], leaf.id), leaf.id);
}

#[test]
fn today_is_the_date_in_the_teams_own_time_zone() {
    let late_in_utc: Timestamp = "2027-01-01T22:30:00Z".parse().expect("a time");
    assert_eq!(today_in("UTC", late_in_utc), "2027-01-01");
    assert_eq!(today_in("Asia/Tashkent", late_in_utc), "2027-01-02");
    assert_eq!(today_in("America/New_York", late_in_utc), "2027-01-01");
    assert_eq!(today_in("+05:00", late_in_utc), "2027-01-02");
    assert_eq!(today_in("-05:30", late_in_utc), "2027-01-01");
}

#[test]
fn an_unknown_time_zone_counts_as_utc() {
    let late_in_utc: Timestamp = "2027-01-01T22:30:00Z".parse().expect("a time");
    assert_eq!(today_in("Mars/Base", late_in_utc), "2027-01-01");
}
