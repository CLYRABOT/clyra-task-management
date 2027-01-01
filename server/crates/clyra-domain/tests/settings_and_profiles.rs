//! Workspace settings and personal profiles as stored and as people type them: the rules of
//! `preferences.ts`, `features.ts`, `security.ts` and the profile schemas in `packages/domain`.

use clyra_domain::{
    Accent, Appearance, GitBranchFormat, LoginMethod, Preferences, TeamCreation, WorkspaceFeatures,
    WorkspaceSecurity, is_uuid, ordered_login_methods, person_name, time_zone,
};
use serde_json::json;

#[test]
fn a_person_with_no_stored_preferences_gets_the_defaults() {
    let prefs = Preferences::read(Some(&json!({})));
    assert_eq!(prefs, Preferences::default());
    assert_eq!(prefs.appearance, Appearance::System);
    assert_eq!(prefs.accent, Accent::Blue);
    assert!(prefs.full_names);
}

#[test]
fn a_stored_preference_that_no_longer_exists_falls_back_on_its_own() {
    // Given a row with a removed accent and a dark appearance
    let prefs = Preferences::read(Some(&json!({ "appearance": "dark", "accent": "mauve" })));
    // Then the accent is the default and the appearance is kept
    assert_eq!(prefs.appearance, Appearance::Dark);
    assert_eq!(prefs.accent, Accent::Blue);
}

#[test]
fn a_team_order_with_an_id_that_isnt_one_reads_as_no_order() {
    let id = "0190a1b2-c3d4-7e5f-8a9b-0c1d2e3f4a5b";
    let kept = Preferences::read(Some(&json!({ "teamOrder": [id] })));
    let dropped = Preferences::read(Some(&json!({ "teamOrder": [id, "nope"] })));
    assert_eq!(kept.team_order, vec![id.to_owned()]);
    assert_eq!(dropped.team_order, Vec::<String>::new());
}

#[test]
fn team_ids_are_checked_the_way_the_browser_checks_them() {
    assert!(is_uuid("0190A1B2-C3D4-7E5F-8A9B-0C1D2E3F4A5B"));
    assert!(is_uuid("00000000-0000-0000-0000-000000000000"));
    assert!(is_uuid("ffffffff-ffff-ffff-ffff-ffffffffffff"));
    assert!(!is_uuid("FFFFFFFF-FFFF-FFFF-FFFF-FFFFFFFFFFFF"));
    assert!(
        !is_uuid("0190a1b2-c3d4-9e5f-8a9b-0c1d2e3f4a5b"),
        "no version 9"
    );
    assert!(
        !is_uuid("0190a1b2-c3d4-7e5f-ca9b-0c1d2e3f4a5b"),
        "wrong variant"
    );
    assert!(!is_uuid("0190a1b2c3d47e5f8a9b0c1d2e3f4a5b"), "no dashes");
}

#[test]
fn a_workspace_with_no_stored_switches_has_initiatives_on_and_slas_off() {
    let features = WorkspaceFeatures::read(None);
    assert!(features.initiatives);
    assert!(!features.slas);
    assert_eq!(features.team_creation, TeamCreation::Members);
    assert_eq!(
        features.git_branch_format,
        GitBranchFormat::UsernameIdentifierTitle
    );
}

#[test]
fn stored_switches_keep_their_values_and_missing_ones_take_the_default() {
    let features = WorkspaceFeatures::read(Some(&json!({
        "initiatives": false,
        "gitBranchFormat": "identifier",
    })));
    assert!(!features.initiatives);
    assert_eq!(features.git_branch_format, GitBranchFormat::Identifier);
    assert_eq!(features.team_creation, TeamCreation::Members);
}

#[test]
fn a_malformed_switch_makes_every_switch_read_as_its_default() {
    let features = WorkspaceFeatures::read(Some(&json!({
        "initiatives": false,
        "teamCreation": "everyone",
    })));
    assert_eq!(features, WorkspaceFeatures::default());
}

#[test]
fn switches_are_stored_under_the_names_the_browser_reads() {
    let stored = WorkspaceFeatures::default().to_json();
    assert_eq!(
        stored,
        json!({
            "initiatives": true,
            "teamCreation": "members",
            "documentPublish": "editors",
            "workspaceDocumentPublish": "admins",
            "slas": false,
            "slaWorkWeek": "mon-fri",
            "slaDefaultsAdded": false,
            "gitBranchFormat": "username/identifier-title",
        })
    );
    assert_eq!(
        WorkspaceFeatures::read(Some(&stored)),
        WorkspaceFeatures::default()
    );
}

#[test]
fn allowed_sign_in_methods_are_kept_once_each_in_the_settings_order() {
    let picked = [LoginMethod::Saml, LoginMethod::Password, LoginMethod::Saml];
    assert_eq!(
        ordered_login_methods(&picked),
        vec![LoginMethod::Password, LoginMethod::Saml]
    );
}

#[test]
fn security_settings_are_stored_as_they_are_read() {
    let google_only = WorkspaceSecurity {
        allowed_login_methods: Some(vec![LoginMethod::Google]),
        admins_bypass_login_restriction: false,
    };
    let stored = google_only.to_json();
    assert_eq!(
        stored,
        json!({ "allowedLoginMethods": ["google"], "adminsBypassLoginRestriction": false })
    );
    assert_eq!(WorkspaceSecurity::read(Some(&stored)), google_only);
    assert_eq!(
        WorkspaceSecurity::default().to_json(),
        json!({ "allowedLoginMethods": null, "adminsBypassLoginRestriction": true })
    );
}

#[test]
fn a_first_or_last_name_is_trimmed_and_needs_one_to_sixty_characters() {
    assert_eq!(person_name("  Ada "), Ok("Ada".to_owned()));
    assert_eq!(person_name("   "), Err("Required"));
    assert_eq!(
        person_name(&"x".repeat(61)),
        Err("Keep it under 60 characters")
    );
    assert_eq!(person_name(&"é".repeat(60)), Ok("é".repeat(60)));
}

#[test]
fn a_time_zone_must_be_one_the_server_knows_exactly_as_sent() {
    assert_eq!(time_zone("Asia/Tashkent"), Ok("Asia/Tashkent"));
    assert_eq!(time_zone("UTC"), Ok("UTC"));
    assert_eq!(time_zone("Mars/Base"), Err("Unknown time zone".to_owned()));
    assert_eq!(time_zone(" UTC"), Err("Unknown time zone".to_owned()));
    assert_eq!(
        time_zone(""),
        Err("Too small: expected string to have >=1 characters".to_owned())
    );
    assert_eq!(
        time_zone(&"x".repeat(65)),
        Err("Too big: expected string to have <=64 characters".to_owned())
    );
}
