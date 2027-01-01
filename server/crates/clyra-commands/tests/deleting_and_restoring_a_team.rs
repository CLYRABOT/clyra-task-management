//! Deleting and restoring a team: confirming with its key, the last team, sub-teams, who may
//! restore it, the restore window, the prune, and the admins' team list. Needs `DATABASE_URL`.

use clyra_commands::{
    CommandError, DeleteTeamInput, delete_team, list_workspace_teams, load_actor,
    purge_deleted_teams, restore_team,
};
use clyra_domain::{Role, TeamMemberRole};
use clyra_testing::{FreshDatabase, Person, TeamSetup, World, a_world, outcome};
use serde_json::{Value, json};
use uuid::Uuid;

async fn a_workspace() -> Option<(FreshDatabase, World)> {
    let db = FreshDatabase::migrated().await?;
    let w = a_world(&db.pool(4), "Deleting").await;
    w.a_team("Engineering", "ENG").await;
    Some((db, w))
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

fn typed(key: &str) -> DeleteTeamInput {
    DeleteTeamInput {
        confirm_key: key.to_owned(),
    }
}

async fn delete(w: &World, by: &Person, team: Uuid, key: &str) -> Result<(), CommandError> {
    delete_team(&w.pool, &by.ctx(), w.workspace_id, team, &typed(key)).await
}

async fn restore(w: &World, by: &Person, team: Uuid) -> Result<Value, CommandError> {
    restore_team(&w.pool, &by.ctx(), w.workspace_id, team).await
}

async fn sees(w: &World, who: &Person, team: Uuid) -> bool {
    let mut conn = w.pool.acquire().await.expect("a connection");
    let actor = load_actor(&mut conn, w.workspace_id, &who.who())
        .await
        .expect("a member");
    actor.sees_team(team)
}

async fn admin_list(w: &World, by: &Person) -> Result<Vec<Value>, CommandError> {
    let mut conn = w.pool.acquire().await.expect("a connection");
    list_workspace_teams(&mut conn, &by.ctx(), w.workspace_id).await
}

async fn deleted_days_ago(w: &World, team: Uuid, days: i32) {
    sqlx::query("update team set deleted_at = now() - make_interval(days => $2) where id = $1")
        .bind(team)
        .bind(days)
        .execute(&w.pool)
        .await
        .expect("backdated");
}

mod deleting {
    use super::*;

    #[tokio::test]
    async fn keeps_the_workspaces_last_team() {
        // Given a workspace with a single team
        let Some(db) = FreshDatabase::migrated().await else {
            return;
        };
        let w = a_world(&db.pool(4), "Solo").await;
        let only = w.a_team("Engineering", "ENG").await;
        let teams: i64 = sqlx::query_scalar("select count(*) from team where workspace_id = $1")
            .bind(w.workspace_id)
            .fetch_one(&w.pool)
            .await
            .expect("the teams");
        assert_eq!(teams, 1);
        // Then it can't be deleted
        let del = delete(&w, &w.owner, only, "ENG").await;
        assert_eq!(outcome(&del), "conflict");
        assert_eq!(refusal(&del).1, "A workspace needs at least one team");
        done(db, w).await;
    }

    #[tokio::test]
    async fn needs_the_teams_key_typed_to_confirm() {
        let Some((db, w)) = a_workspace().await else {
            return;
        };
        let ops = w.a_team("Ops", "OPS").await;
        let del = delete(&w, &w.owner, ops, "ENG").await;
        assert_eq!(refusal(&del), (Some("confirmKey"), "Type OPS to confirm"));
        done(db, w).await;
    }

    #[tokio::test]
    async fn accepts_the_key_in_any_case_with_spaces_around_it() {
        let Some((db, w)) = a_workspace().await else {
            return;
        };
        let tmp = w.a_team("Temp", "TMP").await;
        assert_eq!(outcome(&delete(&w, &w.owner, tmp, " tmp ").await), "ok");
        done(db, w).await;
    }

    #[tokio::test]
    async fn refuses_members() {
        let Some((db, w)) = a_workspace().await else {
            return;
        };
        let member = w.a_person("Member", Role::Member).await;
        let ops = w.a_team("Ops", "OPZ").await;
        assert_eq!(outcome(&delete(&w, &member, ops, "OPZ").await), "forbidden");
        done(db, w).await;
    }

    #[tokio::test]
    async fn lets_the_teams_owner_delete_it() {
        let Some((db, w)) = a_workspace().await else {
            return;
        };
        let member = w.a_person("Member", Role::Member).await;
        let theirs = w.a_team_by("Theirs", "THR", &member).await;
        assert_eq!(outcome(&delete(&w, &member, theirs, "THR").await), "ok");
        done(db, w).await;
    }

    #[tokio::test]
    async fn can_delete_a_retired_team() {
        let Some((db, w)) = a_workspace().await else {
            return;
        };
        let old = w.a_team("Old", "OLD").await;
        w.retire(old).await;
        assert_eq!(outcome(&delete(&w, &w.owner, old, "OLD").await), "ok");
        done(db, w).await;
    }

    #[tokio::test]
    async fn refuses_a_parent_until_its_sub_teams_are_moved_or_deleted() {
        let Some((db, w)) = a_workspace().await else {
            return;
        };
        let parent = w.a_team("Platform", "PLT").await;
        let setup = TeamSetup {
            parent_id: Some(parent),
            ..TeamSetup::default()
        };
        w.a_team_with("Web", "WEB", &setup).await;
        w.a_team_with("Api", "API", &setup).await;
        let del = delete(&w, &w.owner, parent, "PLT").await;
        assert_eq!(outcome(&del), "conflict");
        assert_eq!(
            refusal(&del).1,
            "Move or delete its sub-teams (Api, Web) before you delete it"
        );
        done(db, w).await;
    }

    #[tokio::test]
    async fn treats_a_team_deleted_already_as_missing() {
        let Some((db, w)) = a_workspace().await else {
            return;
        };
        let tmp = w.a_team("Temp", "TMP").await;
        delete(&w, &w.owner, tmp, "TMP").await.expect("deleted");
        assert_eq!(
            outcome(&delete(&w, &w.owner, tmp, "TMP").await),
            "not_found"
        );
        done(db, w).await;
    }
}

mod a_deleted_team {
    use super::*;

    /// A team with an issue, deleted by the owner; `Member` is in the workspace.
    async fn deleted() -> Option<(FreshDatabase, World, Uuid, Person, i64)> {
        let (db, w) = a_workspace().await?;
        let member = w.a_person("Member", Role::Member).await;
        let tmp = w.a_team("Temp", "TMP").await;
        w.an_issue(tmp, "Left behind").await;
        let head = w.sync_head().await;
        delete(&w, &w.owner, tmp, "tmp").await.expect("deleted");
        Some((db, w, tmp, member, head))
    }

    #[tokio::test]
    async fn is_gone_for_members_and_admins_alike() {
        let Some((db, w, tmp, member, _)) = deleted().await else {
            return;
        };
        assert!(!sees(&w, &member, tmp).await);
        assert!(!sees(&w, &w.owner, tmp).await);
        done(db, w).await;
    }

    #[tokio::test]
    async fn is_still_listed_to_admins_marked_deleted() {
        let Some((db, w, tmp, _, _)) = deleted().await else {
            return;
        };
        let teams = admin_list(&w, &w.owner).await.expect("the teams");
        let listed = teams
            .iter()
            .find(|t| t["id"] == json!(tmp))
            .expect("listed");
        assert!(listed["deletedAt"].is_string());
        assert_eq!(listed["issueCount"], json!(1));
        done(db, w).await;
    }

    #[tokio::test]
    async fn tells_everyones_apps_to_recheck_access_so_it_leaves_them() {
        let Some((db, w, tmp, member, head)) = deleted().await else {
            return;
        };
        let regrouped: Vec<Vec<String>> = w
            .synced_since(head)
            .await
            .into_iter()
            .filter(|s| s.model_id == tmp && s.action == "G")
            .map(|s| s.groups)
            .collect();
        assert!(regrouped.contains(&vec![format!("user:{}", member.id)]));
        assert!(regrouped.contains(&vec![format!("user:{}", w.owner.id)]));
        done(db, w).await;
    }

    #[tokio::test]
    async fn is_recorded_in_the_audit_log() {
        let Some((db, w, tmp, _, _)) = deleted().await else {
            return;
        };
        let entries: Vec<Value> = sqlx::query_scalar(
            "select metadata from audit_entry where workspace_id = $1 and type = 'team.deleted'",
        )
        .bind(w.workspace_id)
        .fetch_all(&w.pool)
        .await
        .expect("the audit log");
        assert_eq!(
            entries,
            [json!({ "teamId": tmp, "key": "TMP", "name": "Temp" })]
        );
        done(db, w).await;
    }

    #[tokio::test]
    async fn cant_be_restored_by_members() {
        let Some((db, w, tmp, member, _)) = deleted().await else {
            return;
        };
        let back = restore(&w, &member, tmp).await;
        assert_eq!(
            refusal(&back),
            (None, "Only admins and the team's owners can restore it")
        );
        done(db, w).await;
    }

    #[tokio::test]
    async fn comes_back_with_its_key_when_an_admin_restores_it_and_members_see_it_again() {
        let Some((db, w, tmp, member, _)) = deleted().await else {
            return;
        };
        let back = restore(&w, &w.owner, tmp).await.expect("restored");
        assert_eq!(back["key"], json!("TMP"));
        assert!(sees(&w, &member, tmp).await);
        done(db, w).await;
    }

    #[tokio::test]
    async fn can_be_restored_by_its_owners() {
        let Some((db, w, tmp, member, _)) = deleted().await else {
            return;
        };
        w.add_to_team(tmp, &member, TeamMemberRole::Owner).await;
        assert_eq!(outcome(&restore(&w, &member, tmp).await), "ok");
        done(db, w).await;
    }
}

mod after_the_restore_window {
    use super::*;

    async fn deleted_long_ago() -> Option<(FreshDatabase, World, Uuid)> {
        let (db, w) = a_workspace().await?;
        let old = w.a_team("Old", "OLD").await;
        delete(&w, &w.owner, old, "OLD").await.expect("deleted");
        deleted_days_ago(&w, old, 31).await;
        Some((db, w, old))
    }

    #[tokio::test]
    async fn refuses_a_restore() {
        let Some((db, w, old)) = deleted_long_ago().await else {
            return;
        };
        let back = restore(&w, &w.owner, old).await;
        assert_eq!(
            refusal(&back),
            (None, "This team was deleted too long ago to restore")
        );
        done(db, w).await;
    }

    #[tokio::test]
    async fn lets_the_prune_purge_the_team_for_good() {
        let Some((db, w, old)) = deleted_long_ago().await else {
            return;
        };
        let purged = purge_deleted_teams(&w.pool, None, Some(w.workspace_id))
            .await
            .expect("pruned");
        assert_eq!(purged, 1);
        let left: i64 = sqlx::query_scalar("select count(*) from team where id = $1")
            .bind(old)
            .fetch_one(&w.pool)
            .await
            .expect("the teams");
        assert_eq!(left, 0);
        done(db, w).await;
    }

    #[tokio::test]
    async fn the_prune_keeps_teams_still_inside_the_window() {
        let Some((db, w, _)) = deleted_long_ago().await else {
            return;
        };
        let recent = w.a_team("Recent", "RCT").await;
        delete(&w, &w.owner, recent, "RCT").await.expect("deleted");
        deleted_days_ago(&w, recent, 29).await;
        let purged = purge_deleted_teams(&w.pool, None, Some(w.workspace_id))
            .await
            .expect("pruned");
        assert_eq!(purged, 1);
        assert_eq!(outcome(&restore(&w, &w.owner, recent).await), "ok");
        done(db, w).await;
    }

    #[tokio::test]
    async fn the_prune_tells_people_to_drop_favorites_of_the_purged_team() {
        let Some((db, w, old)) = deleted_long_ago().await else {
            return;
        };
        let favorite = Uuid::now_v7();
        sqlx::query(
            "insert into favorite (id, workspace_id, user_id, kind, team_id, view, sort_order)
             values ($1, $2, $3, 'team_issues', $4, 'all', 0)",
        )
        .bind(favorite)
        .bind(w.workspace_id)
        .bind(w.owner.id)
        .bind(old)
        .execute(&w.pool)
        .await
        .expect("a favorite");
        let head = w.sync_head().await;
        purge_deleted_teams(&w.pool, None, Some(w.workspace_id))
            .await
            .expect("pruned");
        let synced = w.synced_since(head).await;
        assert_eq!(synced.len(), 1);
        assert_eq!(synced[0].model_id, favorite);
        assert_eq!(
            (synced[0].model.as_str(), synced[0].action.as_str()),
            ("favorite", "D")
        );
        assert_eq!(synced[0].groups, [format!("user:{}", w.owner.id)]);
        done(db, w).await;
    }
}

mod the_admins_team_list {
    use super::*;

    #[tokio::test]
    async fn shows_members_owners_and_issues_and_whether_the_admin_is_on_each_team() {
        let Some((db, w)) = a_workspace().await else {
            return;
        };
        let member = w.a_person("Member", Role::Member).await;
        let ops = w.a_team_by("Ops", "OPS", &member).await;
        w.an_issue(ops, "First").await;
        w.an_issue(ops, "Second").await;
        let teams = admin_list(&w, &w.owner).await.expect("the teams");
        let listed = teams
            .iter()
            .find(|t| t["id"] == json!(ops))
            .expect("listed");
        assert_eq!(listed["memberCount"], json!(1));
        assert_eq!(listed["issueCount"], json!(2));
        assert_eq!(listed["ownerIds"], json!([member.id]));
        assert_eq!(listed["joined"], json!(false));
        assert_eq!(listed["deletedAt"], Value::Null);
        done(db, w).await;
    }

    #[tokio::test]
    async fn includes_private_teams_the_admin_isnt_on() {
        let Some((db, w)) = a_workspace().await else {
            return;
        };
        let admin = w.a_person("Admin", Role::Admin).await;
        let setup = TeamSetup {
            private: true,
            ..TeamSetup::default()
        };
        let hidden = w.a_team_with("Hidden", "HID", &setup).await;
        let teams = admin_list(&w, &admin).await.expect("the teams");
        assert!(teams.iter().any(|t| t["id"] == json!(hidden)));
        done(db, w).await;
    }

    #[tokio::test]
    async fn is_for_owners_and_admins_only() {
        let Some((db, w)) = a_workspace().await else {
            return;
        };
        let member = w.a_person("Member", Role::Member).await;
        assert_eq!(outcome(&admin_list(&w, &member).await), "forbidden");
        done(db, w).await;
    }
}
