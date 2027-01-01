//! Links, issues and projects pinned to a team's home page (`team-resource.ts` in
//! `packages/domain`), as people type them.

use crate::onboarding::{Refusal, js_len, js_trim};
use crate::shared::string_enum;

string_enum!(
    /// What a pin points at.
    TeamResourceKind {
        Link = "link",
        Issue = "issue",
        Project = "project",
    }
);

/// How many things one team may pin: the home page is a short list, not a bookmark manager.
pub const MAX_TEAM_RESOURCES: usize = 50;

/// Zod's message for a pin that names no kind it knows.
pub const UNKNOWN_RESOURCE_KIND: &str =
    "Invalid discriminator value. Expected 'link' | 'issue' | 'project'";

fn has_scheme(s: &str) -> bool {
    let Some((scheme, _)) = s.split_once(':') else {
        return false;
    };
    let mut chars = scheme.chars();
    chars.next().is_some_and(|c| c.is_ascii_alphabetic())
        && chars.all(|c| c.is_ascii_alphanumeric() || "+.-".contains(c))
}

/// A web link as typed: trimmed, `https://` added when it names no scheme, and refused unless a
/// browser would open it as an http(s) page. Stored as typed otherwise, not normalized.
pub fn web_link(raw: &str) -> Result<String, Refusal> {
    let s = js_trim(raw);
    if js_len(s) < 1 {
        return Err("Enter a link");
    }
    if js_len(s) > 2048 {
        return Err("That link is too long");
    }
    let link = if has_scheme(s) {
        s.to_owned()
    } else {
        format!("https://{s}")
    };
    match url::Url::parse(&link) {
        Ok(u) if matches!(u.scheme(), "http" | "https") => Ok(link),
        _ => Err("Enter a web address, like https://example.com"),
    }
}

/// A link's optional label: trimmed, at most 120 characters, and none when empty.
pub fn link_title(raw: Option<&str>) -> Result<Option<String>, Refusal> {
    let Some(title) = raw.map(js_trim) else {
        return Ok(None);
    };
    if js_len(title) > 120 {
        return Err("At most 120 characters");
    }
    Ok((!title.is_empty()).then(|| title.to_owned()))
}
