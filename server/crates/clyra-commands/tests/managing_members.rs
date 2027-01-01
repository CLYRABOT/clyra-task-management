//! Managing workspace members: roles, suspending, letting back in, leaving, and the last active
//! owner. Needs `DATABASE_URL`.

use clyra_commands::{
    CommandError, change_member_role, groups, leave_workspace, list_members, load_actor,
    suspend_member, unsuspend_member,
};
use clyra_domain::Role;
use clyra_testing::{FreshDatabase, Person, World, a_world, outcome};
use serde_json::json;

async fn a_workspace() -> Option<(FreshDatabase, World, Person)> {
    let db = FreshDatabase::migrated().await?;
    let w = a_world(&db.pool(4), "Members").await;
    let admin = w.a_person("Admin", Role::Admin).await;
    Some((db, w, admin))
}

async fn done(db: FreshDatabase, w: World) {
    w.pool.close().await;
    db.drop_now().await;
}

fn message<T>(result: &Result<T, CommandError>) -> &str {
    match result {
        Err(CommandError::Refused { message, .. }) => message,
        _ => panic!("not a refusal"),
    }
}

/// How the workspace sees someone now: their role, or the refusal an outsider gets.
async fn role_of(w: &World, who: &Person) -> Result<Role, CommandError> {
    let mut conn = w.pool.acquire().await.expect("a connection");
    load_actor(&mut conn, w.workspace_id, &who.who())
        .await
        .map(|a| a.role)
}

async fn suspend(w: &World, by: &Person, who: &Person) -> Result<(), CommandError> {
    suspend_member(&w.pool, &by.ctx(), w.workspace_id, who.id)
        .await
        .map(drop)
}

async fn set_role(w: &World, by: &Person, who: &Person, role: &str) -> Result<(), CommandError> {
    change_member_role(&w.pool, &by.ctx(), w.workspace_id, who.id, role)
        .await
        .map(drop)
}

mod a_suspended_member {
    use super::*;

    #[tokio::test]
    async fn is_treated_as_an_outsider() {
        let Some((db, w, admin)) = a_workspace().await else {
            return;
        };
        let bob = w.a_person("Bob", Role::Member).await;
        suspend(&w, &admin, &bob).await.expect("suspended");
        assert_eq!(outcome(&role_of(&w, &bob).await), "not_found");
        done(db, w).await;
    }

    #[tokio::test]
    async fn shows_teammates_the_new_status_and_tells_the_members_sessions_to_recheck() {
        let Some((db, w, admin)) = a_workspace().await else {
            return;
        };
        let bob = w.a_person("Bob", Role::Member).await;
        let head = w.sync_head().await;
        suspend(&w, &admin, &bob).await.expect("suspended");
        let synced = w.synced_since(head).await;
        let kinds: Vec<(&str, &str)> = synced
            .iter()
            .map(|s| (s.model.as_str(), s.action.as_str()))
            .collect();
        assert_eq!(kinds, [("user", "U"), ("group", "G")]);
        assert_eq!(synced[0].groups, [groups::workspace(w.workspace_id)]);
        assert_eq!(synced[0].data, Some(json!({ "status": "suspended" })));
        assert_eq!(synced[1].groups, [groups::user(bob.id)]);
        done(db, w).await;
    }

    #[tokio::test]
    async fn comes_back_with_their_role_when_unsuspended() {
        let Some((db, w, admin)) = a_workspace().await else {
            return;
        };
        let back = w.a_person("Back", Role::Member).await;
        suspend(&w, &admin, &back).await.expect("suspended");
        unsuspend_member(&w.pool, &admin.ctx(), w.workspace_id, back.id)
            .await
            .expect("back");
        assert_eq!(role_of(&w, &back).await.ok(), Some(Role::Member));
        done(db, w).await;
    }

    #[tokio::test]
    async fn is_suspended_once_however_often_it_is_asked() {
        let Some((db, w, admin)) = a_workspace().await else {
            return;
        };
        let bob = w.a_person("Bob", Role::Member).await;
        suspend(&w, &admin, &bob).await.expect("suspended");
        let head = w.sync_head().await;
        assert_eq!(outcome(&suspend(&w, &admin, &bob).await), "ok");
        assert_eq!(w.synced_since(head).await, vec![]);
        done(db, w).await;
    }
}

mod who_may_manage_whom {
    use super::*;

    #[tokio::test]
    async fn refuses_members_suspending_anyone() {
        let Some((db, w, admin)) = a_workspace().await else {
            return;
        };
        let carol = w.a_person("Carol", Role::Member).await;
        let suspended = suspend(&w, &carol, &admin).await;
        assert_eq!(outcome(&suspended), "forbidden");
        assert_eq!(
            message(&suspended),
            "Only owners and admins can manage members"
        );
        done(db, w).await;
    }

    #[tokio::test]
    async fn refuses_admins_suspending_an_owner() {
        let Some((db, w, admin)) = a_workspace().await else {
            return;
        };
        let suspended = suspend(&w, &admin, &w.owner).await;
        assert_eq!(outcome(&suspended), "forbidden");
        assert_eq!(
            message(&suspended),
            "Only an owner can change another owner"
        );
        done(db, w).await;
    }

    #[tokio::test]
    async fn refuses_admins_making_someone_an_owner() {
        let Some((db, w, admin)) = a_workspace().await else {
            return;
        };
        let carol = w.a_person("Carol", Role::Member).await;
        let promoted = set_role(&w, &admin, &carol, "owner").await;
        assert_eq!(outcome(&promoted), "forbidden");
        assert_eq!(
            message(&promoted),
            "Only an owner can make someone an owner"
        );
        done(db, w).await;
    }

    #[tokio::test]
    async fn refuses_suspending_yourself() {
        let Some((db, w, admin)) = a_workspace().await else {
            return;
        };
        let suspended = suspend(&w, &admin, &admin).await;
        assert_eq!(outcome(&suspended), "validation");
        assert_eq!(
            message(&suspended),
            "Use Leave workspace to remove yourself"
        );
        done(db, w).await;
    }

    #[tokio::test]
    async fn refuses_a_role_that_does_not_exist() {
        let Some((db, w, admin)) = a_workspace().await else {
            return;
        };
        let carol = w.a_person("Carol", Role::Member).await;
        let changed = set_role(&w, &admin, &carol, "boss").await;
        assert_eq!(outcome(&changed), "validation");
        done(db, w).await;
    }

    #[tokio::test]
    async fn lets_admins_make_a_member_a_guest_and_records_it() {
        let Some((db, w, admin)) = a_workspace().await else {
            return;
        };
        let carol = w.a_person("Carol", Role::Member).await;
        set_role(&w, &admin, &carol, "guest")
            .await
            .expect("a guest");
        assert_eq!(role_of(&w, &carol).await.ok(), Some(Role::Guest));
        let metadata: serde_json::Value = sqlx::query_scalar(
            "select metadata from audit_entry where workspace_id = $1 and type = 'member.role_changed'",
        )
        .bind(w.workspace_id)
        .fetch_one(&w.pool)
        .await
        .expect("an entry");
        assert_eq!(
            metadata,
            json!({ "principalId": carol.id, "from": "member", "to": "guest" })
        );
        done(db, w).await;
    }
}

mod the_last_active_owner {
    use super::*;

    #[tokio::test]
    async fn cannot_be_demoted() {
        let Some((db, w, _)) = a_workspace().await else {
            return;
        };
        let demoted = set_role(&w, &w.owner, &w.owner, "admin").await;
        assert_eq!(outcome(&demoted), "conflict");
        assert_eq!(
            message(&demoted),
            "The workspace needs at least one active owner"
        );
        done(db, w).await;
    }

    #[tokio::test]
    async fn cannot_leave() {
        let Some((db, w, _)) = a_workspace().await else {
            return;
        };
        let left = leave_workspace(&w.pool, &w.owner.ctx(), w.workspace_id).await;
        assert_eq!(outcome(&left), "conflict");
        assert_eq!(
            message(&left),
            "You're the only owner. Make someone else an owner before you leave."
        );
        done(db, w).await;
    }

    /// A second owner was made, then the first left.
    async fn handed_over() -> Option<(FreshDatabase, World, Person)> {
        let (db, w, second) = a_workspace().await?;
        set_role(&w, &w.owner, &second, "owner")
            .await
            .expect("a second owner");
        leave_workspace(&w.pool, &w.owner.ctx(), w.workspace_id)
            .await
            .expect("the first left");
        Some((db, w, second))
    }

    #[tokio::test]
    async fn is_the_second_owner_once_the_first_left_who_cannot_step_down() {
        let Some((db, w, second)) = handed_over().await else {
            return;
        };
        let demoted = set_role(&w, &second, &second, "member").await;
        assert_eq!(outcome(&demoted), "conflict");
        done(db, w).await;
    }

    #[tokio::test]
    async fn still_cannot_suspend_themselves() {
        let Some((db, w, second)) = handed_over().await else {
            return;
        };
        assert_eq!(outcome(&suspend(&w, &second, &second).await), "validation");
        done(db, w).await;
    }

    #[tokio::test]
    async fn may_let_the_owner_who_left_back_in() {
        let Some((db, w, second)) = handed_over().await else {
            return;
        };
        unsuspend_member(&w.pool, &second.ctx(), w.workspace_id, w.owner.id)
            .await
            .expect("back");
        assert_eq!(role_of(&w, &w.owner).await.ok(), Some(Role::Owner));
        done(db, w).await;
    }

    #[tokio::test]
    async fn does_not_count_a_suspended_owner_as_the_other_owner() {
        let Some((db, w, second)) = a_workspace().await else {
            return;
        };
        set_role(&w, &w.owner, &second, "owner")
            .await
            .expect("a second owner");
        suspend(&w, &w.owner, &second).await.expect("suspended");
        assert_eq!(
            outcome(&set_role(&w, &w.owner, &w.owner, "admin").await),
            "conflict"
        );
        done(db, w).await;
    }
}

mod leaving {
    use super::*;

    #[tokio::test]
    async fn suspends_your_own_membership_and_records_that_you_left() {
        let Some((db, w, _)) = a_workspace().await else {
            return;
        };
        let dan = w.a_person("Dan", Role::Member).await;
        leave_workspace(&w.pool, &dan.ctx(), w.workspace_id)
            .await
            .expect("left");
        assert_eq!(outcome(&role_of(&w, &dan).await), "not_found");
        let kinds: Vec<String> =
            sqlx::query_scalar("select type from audit_entry where workspace_id = $1")
                .bind(w.workspace_id)
                .fetch_all(&w.pool)
                .await
                .expect("the audit log");
        assert!(kinds.contains(&"member.left".to_owned()));
        done(db, w).await;
    }

    #[tokio::test]
    async fn shows_admins_the_member_as_suspended_in_the_list() {
        let Some((db, w, _)) = a_workspace().await else {
            return;
        };
        let dan = w.a_person("Dan", Role::Member).await;
        leave_workspace(&w.pool, &dan.ctx(), w.workspace_id)
            .await
            .expect("left");
        let mut conn = w.pool.acquire().await.expect("a connection");
        let list = list_members(&mut conn, &w.owner.ctx(), w.workspace_id)
            .await
            .expect("the list");
        let row = list.iter().find(|m| m.principal_id == dan.id).expect("Dan");
        assert_eq!(row.status, "suspended");
        assert!(row.suspended_at.is_some());
        let names: Vec<&str> = list.iter().map(|m| m.name.as_str()).collect();
        assert_eq!(names, ["Admin", "Dan", "Owner"]);
        drop(conn);
        done(db, w).await;
    }
}

#[tokio::test]
async fn refuses_the_member_list_to_members() {
    let Some((db, w, _)) = a_workspace().await else {
        return;
    };
    let eve = w.a_person("Eve", Role::Member).await;
    let mut conn = w.pool.acquire().await.expect("a connection");
    let list = list_members(&mut conn, &eve.ctx(), w.workspace_id).await;
    assert_eq!(outcome(&list), "forbidden");
    drop(conn);
    done(db, w).await;
}
