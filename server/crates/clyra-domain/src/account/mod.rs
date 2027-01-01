//! Accounts and invitations as people type them (`account.ts` and `onboarding.ts` in
//! `packages/domain`): usernames, email addresses and the roles an invitation can give.

use crate::onboarding::{Refusal, js_len, js_trim};
use crate::shared::string_enum;

/// The shortest and longest `@username`.
pub const USERNAME_MIN: usize = 2;
pub const USERNAME_MAX: usize = 32;

/// A `@username`: 2 to 32 lowercase letters, digits, dots, dashes and underscores. Returned
/// trimmed and lowercased.
pub fn username(raw: &str) -> Result<String, Refusal> {
    let name = js_trim(raw).to_lowercase();
    if js_len(&name) < USERNAME_MIN {
        return Err("At least 2 characters");
    }
    if js_len(&name) > USERNAME_MAX {
        return Err("At most 32 characters");
    }
    let allowed = |b: u8| b.is_ascii_lowercase() || b.is_ascii_digit() || b"._-".contains(&b);
    if !name.bytes().all(allowed) {
        return Err("Lowercase letters, numbers, dots, dashes and underscores only");
    }
    Ok(name)
}

/// Whether an address passes Zod's `z.email()`: a dot-separated local part of letters, digits
/// and `_'+-` (not ending in `'`), then a domain of labels and a top-level name of two or more
/// letters. Nothing is trimmed.
pub fn is_email(s: &str) -> bool {
    let Some((local, domain)) = s.split_once('@') else {
        return false;
    };
    let local_char = |c: char| c.is_ascii_alphanumeric() || "_'+-".contains(c);
    let local_ok = local
        .split('.')
        .all(|part| !part.is_empty() && part.chars().all(local_char))
        && !local.ends_with('\'');
    let labels: Vec<&str> = domain.split('.').collect();
    let Some((tld, above)) = labels.split_last() else {
        return false;
    };
    let label_ok = |l: &&str| {
        l.chars().next().is_some_and(|c| c.is_ascii_alphanumeric())
            && l.chars().all(|c| c.is_ascii_alphanumeric() || c == '-')
    };
    local_ok
        && !above.is_empty()
        && above.iter().all(label_ok)
        && tld.len() >= 2
        && tld.chars().all(|c| c.is_ascii_alphabetic())
}

string_enum!(
    /// The role an invitation gives. Nobody is invited as an owner.
    InviteRole {
        Admin = "admin",
        Member = "member",
        Guest = "guest",
    }
);

/// Zod's own message for a list with too few items.
pub fn too_few_items(min: usize) -> String {
    format!("Too small: expected array to have >={min} items")
}

/// Zod's own message for a list with too many items.
pub fn too_many_items(max: usize) -> String {
    format!("Too big: expected array to have <={max} items")
}
