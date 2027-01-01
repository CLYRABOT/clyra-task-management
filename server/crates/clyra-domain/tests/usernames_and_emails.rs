//! Usernames, email addresses and invitation roles are refused with the words the web form shows.

use clyra_domain::{InviteRole, Role, is_email, username};

#[test]
fn lowercases_and_trims_a_typed_username() {
    assert_eq!(username("  Ada.L_ovelace-1 "), Ok("ada.l_ovelace-1".into()));
}

#[test]
fn needs_a_username_of_two_to_thirty_two_characters() {
    assert_eq!(username(" X "), Err("At least 2 characters"));
    assert_eq!(username(&"a".repeat(33)), Err("At most 32 characters"));
}

#[test]
fn refuses_a_username_with_spaces_or_symbols() {
    let message = Err("Lowercase letters, numbers, dots, dashes and underscores only");
    assert_eq!(username("ada lovelace"), message);
    assert_eq!(username("ada@home"), message);
    assert_eq!(username("adé"), message);
}

#[test]
fn accepts_ordinary_addresses() {
    for email in [
        "ada@example.com",
        "Ada.Lovelace+clyra@mail.example.co",
        "o'brien@example.ie",
        "a_b-c@sub-domain.example.org",
    ] {
        assert!(is_email(email), "{email}");
    }
}

#[test]
fn refuses_what_is_not_an_address() {
    for email in [
        "not an email",
        "ada@",
        "@example.com",
        "ada@example",
        "ada@example.c",
        "ada..lovelace@example.com",
        ".ada@example.com",
        "ada.@example.com",
        "ada'@example.com",
        "ada@-example.com",
        "ada@exa_mple.com",
        "ada@b@example.com",
        " ada@example.com",
        "ada@example.123",
    ] {
        assert!(!is_email(email), "{email}");
    }
}

#[test]
fn never_invites_anyone_as_an_owner() {
    assert_eq!(
        InviteRole::parse_input("owner"),
        Err(r#"Invalid option: expected one of "admin"|"member"|"guest""#.to_owned())
    );
    assert_eq!(InviteRole::parse_input("guest"), Ok(InviteRole::Guest));
}

#[test]
fn names_every_workspace_role_when_one_is_unknown() {
    assert_eq!(
        Role::parse_input("boss"),
        Err(r#"Invalid option: expected one of "owner"|"admin"|"member"|"guest""#.to_owned())
    );
}
