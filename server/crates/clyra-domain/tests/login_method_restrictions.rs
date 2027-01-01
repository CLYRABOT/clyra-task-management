//! Workspace login restrictions: the cases of packages/domain login-method-restrictions.test.ts.

use clyra_domain::{LoginMethod, Role, WorkspaceSecurity, login_method_allowed};
use serde_json::json;

fn google_only() -> WorkspaceSecurity {
    WorkspaceSecurity::read(Some(&json!({ "allowedLoginMethods": ["google"] })))
}

#[test]
fn allows_every_login_method_in_a_workspace_that_set_no_restriction() {
    let open = WorkspaceSecurity::read(None);
    assert_eq!(
        open,
        WorkspaceSecurity {
            allowed_login_methods: None,
            admins_bypass_login_restriction: true
        }
    );
    assert!(login_method_allowed(&open, Role::Member, None));
}

#[test]
fn lets_a_member_in_who_signed_in_with_an_allowed_method() {
    assert!(login_method_allowed(
        &google_only(),
        Role::Member,
        Some(LoginMethod::Google)
    ));
}

#[test]
fn refuses_a_member_who_signed_in_another_way() {
    assert!(!login_method_allowed(
        &google_only(),
        Role::Member,
        Some(LoginMethod::Password)
    ));
}

#[test]
fn refuses_a_member_whose_sign_in_method_is_unknown() {
    assert!(!login_method_allowed(&google_only(), Role::Member, None));
}

#[test]
fn never_locks_out_the_workspace_owner() {
    assert!(login_method_allowed(
        &google_only(),
        Role::Owner,
        Some(LoginMethod::Password)
    ));
}

#[test]
fn never_locks_out_a_directly_invited_guest() {
    assert!(login_method_allowed(
        &google_only(),
        Role::Guest,
        Some(LoginMethod::Password)
    ));
}

#[test]
fn lets_admins_bypass_the_restriction_by_default() {
    assert!(login_method_allowed(
        &google_only(),
        Role::Admin,
        Some(LoginMethod::Password)
    ));
}

#[test]
fn holds_admins_to_the_restriction_when_the_bypass_is_turned_off() {
    let strict = WorkspaceSecurity {
        admins_bypass_login_restriction: false,
        ..google_only()
    };
    assert!(!login_method_allowed(
        &strict,
        Role::Admin,
        Some(LoginMethod::Password)
    ));
}

#[test]
fn treats_a_corrupt_stored_restriction_no_methods_at_all_as_no_restriction() {
    let read = WorkspaceSecurity::read(Some(&json!({ "allowedLoginMethods": [] })));
    assert_eq!(read.allowed_login_methods, None);
}

#[test]
fn treats_a_restriction_naming_an_unknown_method_as_no_restriction() {
    let read = WorkspaceSecurity::read(Some(&json!({ "allowedLoginMethods": ["google", "fax"] })));
    assert_eq!(read, WorkspaceSecurity::default());
}
