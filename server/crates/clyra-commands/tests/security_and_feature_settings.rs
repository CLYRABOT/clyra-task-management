//! Workspace security and feature settings: who may sign in, the admins' exemption, the feature
//! switches, and the audit trail of every change. Needs `DATABASE_URL`.

use clyra_commands::{
    CommandContext, CommandError, FeaturesPatch, Patch, SecurityPatch, Who, groups, load_actor,
    security_settings, update_security_settings, update_workspace_features,
};
use clyra_domain::{GitBranchFormat, LoginMethod, Role, TeamCreation, WorkspaceSecurity};
use clyra_testing::{FreshDatabase, Person, Synced, World, a_world, outcome};
use serde_json::{Value, json};

async fn a_workspace() -> Option<(FreshDatabase, World, Person)> {
    let db = FreshDatabase::migrated().await?;
    let w = a_world(&db.pool(4), "Secure").await;
    let admin = w.a_person("Admin", Role::Admin).await;
    Some((db, w, admin))
}

async fn done(db: FreshDatabase, w: World) {
    w.pool.close().await;
    db.drop_now().await;
}

fn refusal<T>(result: &Result<T, CommandError>) -> (Option<&str>, &str) {
    match result {
        Err(CommandError::Refused { field, message, .. }) => (field.as_deref(), message),
        _ => panic!("not a refusal"),
    }
}

/// `who` in a session they signed into with `method`.
fn signed_in(who: &Person, method: &str) -> CommandContext {
    CommandContext::new(who.signed_in_with(method))
}

fn methods(list: &[&str]) -> SecurityPatch {
    SecurityPatch {
        allowed_login_methods: Patch::Set(Some(list.iter().map(|m| (*m).to_owned()).collect())),
        ..SecurityPatch::default()
    }
}

fn no_exemption() -> SecurityPatch {
    SecurityPatch {
        admins_bypass_login_restriction: Some(false),
        ..SecurityPatch::default()
    }
}

async fn secure(
    w: &World,
    ctx: &CommandContext,
    patch: &SecurityPatch,
) -> Result<WorkspaceSecurity, CommandError> {
    update_security_settings(&w.pool, ctx, w.workspace_id, patch).await
}

/// Whether `who`, signed in as `who` says, may enter the workspace.
async fn access(w: &World, who: Who) -> &'static str {
    let mut conn = w.pool.acquire().await.expect("a connection");
    outcome(&load_actor(&mut conn, w.workspace_id, &who).await)
}

async fn audited(w: &World, event: &str) -> Vec<Value> {
    sqlx::query_scalar(
        "select metadata from audit_entry where workspace_id = $1 and type = $2 order by id",
    )
    .bind(w.workspace_id)
    .bind(event)
    .fetch_all(&w.pool)
    .await
    .expect("the audit log")
}

mod sign_in_methods {
    use super::*;

    #[tokio::test]
    async fn allows_every_method_by_default_with_admins_exempt() {
        let Some((db, w, _)) = a_workspace().await else {
            return;
        };
        let mut conn = w.pool.acquire().await.expect("a connection");
        let settings =
            security_settings(&mut conn, &signed_in(&w.owner, "password"), w.workspace_id).await;
        drop(conn);
        assert_eq!(
            settings.expect("the settings"),
            WorkspaceSecurity::default()
        );
        done(db, w).await;
    }

    #[tokio::test]
    async fn are_hidden_from_members() {
        let Some((db, w, _)) = a_workspace().await else {
            return;
        };
        let member = w.a_person("Member", Role::Member).await;
        let mut conn = w.pool.acquire().await.expect("a connection");
        let read =
            security_settings(&mut conn, &signed_in(&member, "google"), w.workspace_id).await;
        drop(conn);
        assert_eq!(outcome(&read), "forbidden");
        let change = secure(&w, &signed_in(&member, "google"), &methods(&["google"])).await;
        assert_eq!(outcome(&change), "forbidden");
        done(db, w).await;
    }

    #[tokio::test]
    async fn refuses_an_empty_list() {
        let Some((db, w, _)) = a_workspace().await else {
            return;
        };
        let change = secure(&w, &signed_in(&w.owner, "password"), &methods(&[])).await;
        assert_eq!(
            refusal(&change),
            (
                Some("allowedLoginMethods"),
                "Allow at least one sign-in method"
            )
        );
        done(db, w).await;
    }

    #[tokio::test]
    async fn refuses_a_method_that_doesnt_exist_naming_its_place() {
        let Some((db, w, _)) = a_workspace().await else {
            return;
        };
        let change = secure(&w, &w.owner.ctx(), &methods(&["google", "fax"])).await;
        assert_eq!(
            refusal(&change),
            (
                Some("allowedLoginMethods.1"),
                "Invalid option: expected one of \"password\"|\"email\"|\"google\"|\"passkey\"|\"oidc\"|\"saml\""
            )
        );
        done(db, w).await;
    }

    #[tokio::test]
    async fn keeps_each_method_once_in_the_order_settings_list_them() {
        let Some((db, w, _)) = a_workspace().await else {
            return;
        };
        let saved = secure(&w, &w.owner.ctx(), &methods(&["saml", "password", "saml"]))
            .await
            .expect("saved");
        assert_eq!(
            saved.allowed_login_methods,
            Some(vec![LoginMethod::Password, LoginMethod::Saml])
        );
        done(db, w).await;
    }

    #[tokio::test]
    async fn can_be_opened_to_every_method_again() {
        let Some((db, w, _)) = a_workspace().await else {
            return;
        };
        secure(&w, &w.owner.ctx(), &methods(&["google"]))
            .await
            .expect("google only");
        let open = SecurityPatch {
            allowed_login_methods: Patch::Set(None),
            ..SecurityPatch::default()
        };
        let saved = secure(&w, &w.owner.ctx(), &open).await.expect("saved");
        assert_eq!(saved.allowed_login_methods, None);
        let member = w.a_person("Member", Role::Member).await;
        assert_eq!(access(&w, member.signed_in_with("password")).await, "ok");
        done(db, w).await;
    }
}

mod when_only_google_is_allowed {
    use super::*;

    async fn google_only() -> Option<(FreshDatabase, World, Person)> {
        let (db, w, admin) = a_workspace().await?;
        secure(&w, &signed_in(&w.owner, "password"), &methods(&["google"]))
            .await
            .expect("google only");
        Some((db, w, admin))
    }

    #[tokio::test]
    async fn refuses_members_who_signed_in_another_way_or_whose_method_is_unknown() {
        let Some((db, w, _)) = google_only().await else {
            return;
        };
        let member = w.a_person("Member", Role::Member).await;
        assert_eq!(
            access(&w, member.signed_in_with("password")).await,
            "login_method_not_allowed"
        );
        assert_eq!(
            access(&w, Who::session(member.id, None)).await,
            "login_method_not_allowed"
        );
        done(db, w).await;
    }

    #[tokio::test]
    async fn lets_members_in_who_signed_in_with_google() {
        let Some((db, w, _)) = google_only().await else {
            return;
        };
        let member = w.a_person("Member", Role::Member).await;
        assert_eq!(access(&w, member.signed_in_with("google")).await, "ok");
        done(db, w).await;
    }

    #[tokio::test]
    async fn never_refuses_owners_guests_or_exempt_admins() {
        let Some((db, w, admin)) = google_only().await else {
            return;
        };
        let guest = w.a_person("Guest", Role::Guest).await;
        assert_eq!(access(&w, w.owner.signed_in_with("password")).await, "ok");
        assert_eq!(access(&w, guest.signed_in_with("password")).await, "ok");
        assert_eq!(access(&w, admin.signed_in_with("password")).await, "ok");
        done(db, w).await;
    }

    #[tokio::test]
    async fn doesnt_apply_to_jobs_and_internal_checks_which_have_no_session() {
        let Some((db, w, _)) = google_only().await else {
            return;
        };
        let member = w.a_person("Member", Role::Member).await;
        assert_eq!(access(&w, member.who()).await, "ok");
        done(db, w).await;
    }

    #[tokio::test]
    async fn refuses_an_admin_removing_their_own_exemption_so_they_cant_lock_themselves_out() {
        let Some((db, w, admin)) = google_only().await else {
            return;
        };
        let change = secure(&w, &signed_in(&admin, "password"), &no_exemption()).await;
        assert_eq!(
            refusal(&change),
            (
                Some("allowedLoginMethods"),
                "These settings would sign you out. Allow the method you signed in with first."
            )
        );
        done(db, w).await;
    }

    #[tokio::test]
    async fn lets_an_admin_who_signed_in_with_google_remove_the_exemption() {
        let Some((db, w, admin)) = google_only().await else {
            return;
        };
        let change = secure(&w, &signed_in(&admin, "google"), &no_exemption()).await;
        assert_eq!(outcome(&change), "ok");
        done(db, w).await;
    }

    #[tokio::test]
    async fn refuses_admins_who_signed_in_another_way_once_the_owner_removes_their_exemption() {
        let Some((db, w, admin)) = google_only().await else {
            return;
        };
        secure(&w, &signed_in(&w.owner, "password"), &no_exemption())
            .await
            .expect("no exemption");
        assert_eq!(
            access(&w, admin.signed_in_with("password")).await,
            "login_method_not_allowed"
        );
        done(db, w).await;
    }

    #[tokio::test]
    async fn records_each_change_with_what_it_was_and_what_it_became() {
        let Some((db, w, _)) = google_only().await else {
            return;
        };
        secure(&w, &w.owner.ctx(), &no_exemption())
            .await
            .expect("no exemption");
        assert_eq!(
            audited(&w, "security.settings_changed").await,
            [
                json!({ "from": { "allowedLoginMethods": null }, "to": { "allowedLoginMethods": ["google"] } }),
                json!({
                    "from": { "adminsBypassLoginRestriction": true },
                    "to": { "adminsBypassLoginRestriction": false },
                }),
            ]
        );
        done(db, w).await;
    }
}

mod a_security_change {
    use super::*;

    #[tokio::test]
    async fn tells_every_open_connection_of_the_workspace_to_recheck_its_access() {
        let Some((db, w, _)) = a_workspace().await else {
            return;
        };
        let head = w.sync_head().await;
        secure(&w, &w.owner.ctx(), &methods(&["google"]))
            .await
            .expect("google only");
        let synced = w.synced_since(head).await;
        assert_eq!(synced.len(), 1);
        assert_eq!(
            (synced[0].model.as_str(), synced[0].action.as_str()),
            ("group", "G")
        );
        assert_eq!(synced[0].groups, [groups::workspace(w.workspace_id)]);
        assert_eq!(synced[0].data, Some(json!({ "reason": "security" })));
        done(db, w).await;
    }

    #[tokio::test]
    async fn that_changes_nothing_is_neither_audited_nor_synced() {
        let Some((db, w, _)) = a_workspace().await else {
            return;
        };
        let head = w.sync_head().await;
        let same = SecurityPatch {
            admins_bypass_login_restriction: Some(true),
            ..SecurityPatch::default()
        };
        secure(&w, &w.owner.ctx(), &same).await.expect("saved");
        assert_eq!(w.synced_since(head).await, Vec::<Synced>::new());
        assert_eq!(
            audited(&w, "security.settings_changed").await,
            Vec::<Value>::new()
        );
        done(db, w).await;
    }
}

mod feature_switches {
    use super::*;

    fn initiatives(on: bool) -> FeaturesPatch {
        FeaturesPatch {
            initiatives: Some(on),
            ..FeaturesPatch::default()
        }
    }

    fn branch_format(format: &str) -> FeaturesPatch {
        FeaturesPatch {
            git_branch_format: Some(format.to_owned()),
            ..FeaturesPatch::default()
        }
    }

    #[tokio::test]
    async fn refuses_members_turning_a_feature_off() {
        let Some((db, w, _)) = a_workspace().await else {
            return;
        };
        let member = w.a_person("Member", Role::Member).await;
        let change =
            update_workspace_features(&w.pool, &member.ctx(), w.workspace_id, &initiatives(false))
                .await;
        assert_eq!(outcome(&change), "forbidden");
        done(db, w).await;
    }

    #[tokio::test]
    async fn lets_admins_turn_initiatives_off_and_on_leaving_other_switches_alone() {
        let Some((db, w, admin)) = a_workspace().await else {
            return;
        };
        let off =
            update_workspace_features(&w.pool, &admin.ctx(), w.workspace_id, &initiatives(false))
                .await
                .expect("off");
        assert!(!off.initiatives);
        assert_eq!(off.team_creation, TeamCreation::Members);
        let on =
            update_workspace_features(&w.pool, &w.owner.ctx(), w.workspace_id, &initiatives(true))
                .await
                .expect("on");
        assert!(on.initiatives);
        assert_eq!(on.team_creation, TeamCreation::Members);
        done(db, w).await;
    }

    #[tokio::test]
    async fn records_a_change_with_what_it_was_and_what_it_became() {
        let Some((db, w, admin)) = a_workspace().await else {
            return;
        };
        update_workspace_features(&w.pool, &admin.ctx(), w.workspace_id, &initiatives(false))
            .await
            .expect("off");
        assert_eq!(
            audited(&w, "workspace.features_changed").await,
            [json!({ "from": { "initiatives": true }, "to": { "initiatives": false } })]
        );
        done(db, w).await;
    }

    #[tokio::test]
    async fn records_nothing_when_a_switch_is_set_to_what_it_already_is() {
        let Some((db, w, admin)) = a_workspace().await else {
            return;
        };
        update_workspace_features(&w.pool, &admin.ctx(), w.workspace_id, &initiatives(true))
            .await
            .expect("saved");
        assert_eq!(
            audited(&w, "workspace.features_changed").await,
            Vec::<Value>::new()
        );
        done(db, w).await;
    }

    #[tokio::test]
    async fn lets_admins_pick_the_git_branch_format() {
        let Some((db, w, admin)) = a_workspace().await else {
            return;
        };
        let saved = update_workspace_features(
            &w.pool,
            &admin.ctx(),
            w.workspace_id,
            &branch_format("identifier-title"),
        )
        .await
        .expect("saved");
        assert_eq!(saved.git_branch_format, GitBranchFormat::IdentifierTitle);
        done(db, w).await;
    }

    #[tokio::test]
    async fn refuses_a_branch_format_that_doesnt_exist() {
        let Some((db, w, admin)) = a_workspace().await else {
            return;
        };
        let change = update_workspace_features(
            &w.pool,
            &admin.ctx(),
            w.workspace_id,
            &branch_format("nope"),
        )
        .await;
        assert_eq!(
            refusal(&change),
            (
                Some("gitBranchFormat"),
                "Invalid option: expected one of \"username/identifier-title\"|\"identifier-title\"|\"username/identifier\"|\"identifier\""
            )
        );
        done(db, w).await;
    }

    #[tokio::test]
    async fn refuses_members_picking_the_branch_format() {
        let Some((db, w, _)) = a_workspace().await else {
            return;
        };
        let member = w.a_person("Member", Role::Member).await;
        let change = update_workspace_features(
            &w.pool,
            &member.ctx(),
            w.workspace_id,
            &branch_format("identifier"),
        )
        .await;
        assert_eq!(outcome(&change), "forbidden");
        done(db, w).await;
    }

    #[tokio::test]
    async fn keep_the_switches_that_only_other_settings_change() {
        // Given a workspace whose SLAs were turned on elsewhere
        let Some((db, w, admin)) = a_workspace().await else {
            return;
        };
        sqlx::query(r#"update workspace set features = '{"slas": true}' where id = $1"#)
            .bind(w.workspace_id)
            .execute(&w.pool)
            .await
            .expect("slas on");
        // When an admin turns initiatives off
        let saved =
            update_workspace_features(&w.pool, &admin.ctx(), w.workspace_id, &initiatives(false))
                .await
                .expect("off");
        // Then SLAs stay on
        assert!(saved.slas);
        let stored: Value = sqlx::query_scalar("select features from workspace where id = $1")
            .bind(w.workspace_id)
            .fetch_one(&w.pool)
            .await
            .expect("the switches");
        assert_eq!(stored["slas"], json!(true));
        assert_eq!(stored["initiatives"], json!(false));
        done(db, w).await;
    }
}
