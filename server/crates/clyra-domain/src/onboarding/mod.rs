//! Workspace and team basics as people type them (`onboarding.ts` in `packages/domain`): each
//! rule trims and normalizes the value, or gives the first message the Zod schema would, so the
//! browser and both servers refuse the same input with the same words.

/// URLs a workspace can't take: they are the app's own paths.
pub const RESERVED_URL_KEYS: &[&str] = &[
    "admin",
    "api",
    "app",
    "assets",
    "auth",
    "billing",
    "dashboard",
    "docs",
    "healthz",
    "help",
    "invite",
    "join",
    "login",
    "logout",
    "new",
    "onboarding",
    "readyz",
    "settings",
    "signup",
    "static",
    "support",
    "sync",
    "uploads",
    "www",
];

/// A refused value: the message a person sees.
pub type Refusal = &'static str;

/// JavaScript's `String.prototype.trim`, which Zod's `.trim()` runs: Unicode white space and the
/// byte order mark, but not NEL (U+0085).
pub fn js_trim(s: &str) -> &str {
    s.trim_matches(|c: char| c == '\u{feff}' || (c.is_whitespace() && c != '\u{85}'))
}

/// A string's length as JavaScript counts it (UTF-16 code units), which Zod's `min`/`max` check.
pub fn js_len(s: &str) -> usize {
    s.encode_utf16().count()
}

/// The first `max` UTF-16 units of a string, as JavaScript's `slice` cuts it (never splitting a
/// character).
pub fn js_slice(s: &str, max: usize) -> &str {
    let mut units = 0;
    for (i, c) in s.char_indices() {
        units += c.len_utf16();
        if units > max {
            return &s[..i];
        }
    }
    s
}

/// Zod's own message for a string that is too short, when a schema gives none.
pub fn too_small(min: usize) -> String {
    format!("Too small: expected string to have >={min} characters")
}

/// Zod's own message for a string that is too long, when a schema gives none.
pub fn too_big(max: usize) -> String {
    format!("Too big: expected string to have <={max} characters")
}

/// A name of `min` to `max` characters after trimming.
pub(crate) fn sized(
    raw: &str,
    min: usize,
    max: usize,
    short: Refusal,
    long: Refusal,
) -> Result<String, Refusal> {
    let s = js_trim(raw);
    if js_len(s) < min {
        return Err(short);
    }
    if js_len(s) > max {
        return Err(long);
    }
    Ok(s.to_owned())
}

/// A workspace name: 2 to 64 characters.
pub fn workspace_name(raw: &str) -> Result<String, Refusal> {
    sized(raw, 2, 64, "At least 2 characters", "At most 64 characters")
}

/// A team name: 2 to 48 characters.
pub fn team_name(raw: &str) -> Result<String, Refusal> {
    sized(raw, 2, 48, "At least 2 characters", "At most 48 characters")
}

/// A person's first or last name: 1 to 60 characters after trimming.
pub fn person_name(raw: &str) -> Result<String, Refusal> {
    sized(raw, 1, 60, "Required", "Keep it under 60 characters")
}

/// A time zone as a browser reports it: 1 to 64 characters naming one this server knows. It is
/// not trimmed, so a stray space makes it unknown, as it does for `Intl`.
pub fn time_zone(raw: &str) -> Result<&str, String> {
    if js_len(raw) < 1 {
        return Err(too_small(1));
    }
    if js_len(raw) > 64 {
        return Err(too_big(64));
    }
    if !is_time_zone(raw) {
        return Err("Unknown time zone".to_owned());
    }
    Ok(raw)
}

/// A workspace URL (`acme` in `/acme/...`): 3 to 32 lowercase letters, digits and single dashes,
/// not one of the app's own paths. Returned lowercased.
pub fn url_key(raw: &str) -> Result<String, Refusal> {
    let key = js_trim(raw).to_lowercase();
    if js_len(&key) < 3 {
        return Err("At least 3 characters");
    }
    if js_len(&key) > 32 {
        return Err("At most 32 characters");
    }
    let well_formed = key.split('-').all(|part| {
        !part.is_empty()
            && part
                .bytes()
                .all(|b| b.is_ascii_lowercase() || b.is_ascii_digit())
    });
    if !well_formed {
        return Err("Lowercase letters, numbers and single dashes only");
    }
    if RESERVED_URL_KEYS.contains(&key.as_str()) {
        return Err("This URL is reserved");
    }
    Ok(key)
}

/// A team key (`ENG` in `ENG-12`): 2 to 5 letters or digits, starting with a letter. Returned
/// uppercased.
pub fn team_key(raw: &str) -> Result<String, Refusal> {
    let key = js_trim(raw).to_uppercase();
    let bytes = key.as_bytes();
    let ok = (2..=5).contains(&bytes.len())
        && bytes[0].is_ascii_uppercase()
        && bytes[1..]
            .iter()
            .all(|b| b.is_ascii_uppercase() || b.is_ascii_digit());
    if ok {
        Ok(key)
    } else {
        Err("2–5 letters or digits, starting with a letter")
    }
}

/// A color as `#rrggbb`, either case. Returned as given.
pub fn hex_color(raw: &str) -> Result<String, Refusal> {
    let ok =
        raw.len() == 7 && raw.starts_with('#') && raw[1..].bytes().all(|b| b.is_ascii_hexdigit());
    if ok {
        Ok(raw.to_owned())
    } else {
        Err("Use a hex color like #4f46e5")
    }
}

/// Whether a time zone is one the browser knows, as `Intl.DateTimeFormat` decides: an IANA name
/// in any case (`Europe/Berlin`, `utc`) or a UTC offset (`+05:00`, `-0330`, `+05`).
pub fn is_time_zone(value: &str) -> bool {
    is_utc_offset(value) || jiff::tz::TimeZone::get(value).is_ok()
}

/// The zone a name or UTC offset (`+05:00`) stands for, or None when it's unknown.
pub(crate) fn time_zone_of(value: &str) -> Option<jiff::tz::TimeZone> {
    if is_utc_offset(value) {
        let sign: i32 = if value.starts_with('-') { -1 } else { 1 };
        let digits: String = value[1..].chars().filter(char::is_ascii_digit).collect();
        let (hours, minutes) = digits.split_at(2);
        let minutes = if minutes.is_empty() { "0" } else { minutes };
        let seconds =
            sign * (hours.parse::<i32>().ok()? * 3600 + minutes.parse::<i32>().ok()? * 60);
        return jiff::tz::Offset::from_seconds(seconds)
            .ok()
            .map(jiff::tz::TimeZone::fixed);
    }
    jiff::tz::TimeZone::get(value).ok()
}

fn is_utc_offset(value: &str) -> bool {
    let Some(rest) = value.strip_prefix(['+', '-']) else {
        return false;
    };
    let digits = |s: &str| s.len() == 2 && s.bytes().all(|b| b.is_ascii_digit());
    let (hours, minutes) = match rest.len() {
        2 => (rest, "00"),
        4 => rest.split_at(2),
        5 if rest.as_bytes()[2] == b':' => (&rest[..2], &rest[3..]),
        _ => return false,
    };
    digits(hours)
        && digits(minutes)
        && hours.parse::<u8>().is_ok_and(|h| h <= 23)
        && minutes.parse::<u8>().is_ok_and(|m| m <= 59)
}
