//! Making a team private or public: who keeps access, the cleanup of assignments and
//! subscriptions, the owner it always keeps, and the sub-team rules. Needs `DATABASE_URL`.

use clyra_commands::{CommandError, VisibilityInput, load_actor, set_team_visibility};
use clyra_domain::{Role, TeamMemberRole};
use clyra_testing::{FreshDatabase, Person, Synced, TeamSetup, World, a_world, outcome};
use serde_json::{Value, json};
use uuid::Uuid;

/// A workspace where Ada made a public team that Bob isn't on, with an issue assigned to Bob
/// that he is subscribed to.
struct Given {
    db: FreshDatabase,
    w: World,
    ada: Person,
    bob: Person,
    team: Uuid,
    issue: Uuid,
}

async fn adas_team_with_bobs_issue() -> Option<Given> {
    let db = FreshDatabase::migrated().await?;
    let w = a_world(&db.pool(4), "Privacy").await;
    let ada = w.a_person("Ada", Role::Member).await;
    let bob = w.a_person("Bob", Role::Member).await;
    let team = w.a_team_by("Vision", "VIS", &ada).await;
    let issue = w.an_issue(team, "Bob's task").await;
    sqlx::query("update issue set assignee_id = $2 where id = $1")
        .bind(issue)
        .bind(bob.id)
        .execute(&w.pool)
        .await
        .expect("assigned");
    subscribe(&w, &bob, issue).await;
    Some(Given {
        db,
        w,
        ada,
        bob,
        team,
        issue,
    })
}

async fn subscribe(w: &World, who: &Person, issue: Uuid) {
    sqlx::query(
        "insert into subscription (id, workspace_id, user_id, issue_id, reason)
         values ($1, $2, $3, $4, 'assignee')",
    )
    .bind(Uuid::now_v7())
    .bind(w.workspace_id)
    .bind(who.id)
    .bind(issue)
    .execute(&w.pool)
    .await
    .expect("subscribed");
}

async fn done(g: Given) {
    g.w.pool.close().await;
    g.db.drop_now().await;
}

async fn set(w: &World, by: &Person, team: Uuid, private: bool) -> Result<Value, CommandError> {
    set_team_visibility(
        &w.pool,
        &by.ctx(),
        w.workspace_id,
        team,
        VisibilityInput { private },
    )
    .await
}

fn refusal<T>(result: &Result<T, CommandError>) -> &str {
    match result {
        Err(CommandError::Refused { message, .. }) => message,
        _ => panic!("not a refusal"),
    }
}

async fn sees(w: &World, who: &Person, team: Uuid) -> bool {
    let mut conn = w.pool.acquire().await.expect("a connection");
    let actor = load_actor(&mut conn, w.workspace_id, &who.who())
        .await
        .expect("a member");
    actor.sees_team(team)
}

async fn subscribed(w: &World, who: &Person, issue: Uuid) -> bool {
    sqlx::query_scalar(
        "select exists (select 1 from subscription where issue_id = $1 and user_id = $2)",
    )
    .bind(issue)
    .bind(who.id)
    .fetch_one(&w.pool)
    .await
    .expect("subscriptions")
}

async fn team_role(w: &World, who: &Person, team: Uuid) -> Option<String> {
    sqlx::query_scalar(
        "select role::text from team_member where team_id = $1 and principal_id = $2",
    )
    .bind(team)
    .bind(who.id)
    .fetch_optional(&w.pool)
    .await
    .expect("team members")
}

#[tokio::test]
async fn refuses_members_who_dont_own_the_team() {
    let Some(g) = adas_team_with_bobs_issue().await else {
        return;
    };
    assert_eq!(outcome(&set(&g.w, &g.bob, g.team, true).await), "forbidden");
    done(g).await;
}

#[tokio::test]
async fn lets_the_teams_owner_make_it_private() {
    let Some(g) = adas_team_with_bobs_issue().await else {
        return;
    };
    assert_eq!(outcome(&set(&g.w, &g.ada, g.team, true).await), "ok");
    done(g).await;
}

mod when_an_admin_who_isnt_on_the_team_makes_it_private {
    use super::*;

    async fn made_private() -> Option<(Given, Value, i64)> {
        let g = adas_team_with_bobs_issue().await?;
        let head = g.w.sync_head().await;
        let team = set(&g.w, &g.w.owner, g.team, true).await.expect("private");
        Some((g, team, head))
    }

    #[tokio::test]
    async fn makes_the_team_private_and_invite_only() {
        let Some((g, team, _)) = made_private().await else {
            return;
        };
        assert_eq!(team["private"], json!(true));
        assert_eq!(team["joinPolicy"], json!("invite"));
        done(g).await;
    }

    #[tokio::test]
    async fn unassigns_people_who_arent_on_the_team_and_records_it_in_the_history() {
        let Some((g, _, _)) = made_private().await else {
            return;
        };
        let assignee: Option<Uuid> =
            sqlx::query_scalar("select assignee_id from issue where id = $1")
                .bind(g.issue)
                .fetch_one(&g.w.pool)
                .await
                .expect("the issue");
        assert_eq!(assignee, None);
        let history: Vec<Value> =
            sqlx::query_scalar("select changes from issue_history where issue_id = $1")
                .bind(g.issue)
                .fetch_all(&g.w.pool)
                .await
                .expect("the history");
        assert!(history.contains(&json!({ "assigneeId": { "from": g.bob.id, "to": null } })));
        done(g).await;
    }

    #[tokio::test]
    async fn unsubscribes_people_who_arent_on_the_team() {
        let Some((g, _, _)) = made_private().await else {
            return;
        };
        assert!(!subscribed(&g.w, &g.bob, g.issue).await);
        done(g).await;
    }

    #[tokio::test]
    async fn hides_the_team_from_people_who_arent_on_it() {
        let Some((g, _, _)) = made_private().await else {
            return;
        };
        assert!(!sees(&g.w, &g.bob, g.team).await);
        assert!(sees(&g.w, &g.ada, g.team).await);
        done(g).await;
    }

    #[tokio::test]
    async fn makes_the_admin_a_team_owner_so_the_team_isnt_closed_to_them() {
        let Some((g, _, _)) = made_private().await else {
            return;
        };
        assert_eq!(
            team_role(&g.w, &g.w.owner, g.team).await.as_deref(),
            Some("owner")
        );
        assert!(sees(&g.w, &g.w.owner, g.team).await);
        done(g).await;
    }

    #[tokio::test]
    async fn tells_everyones_apps_to_recheck_access_and_the_teams_members_what_changed() {
        let Some((g, _, head)) = made_private().await else {
            return;
        };
        let synced = g.w.synced_since(head).await;
        let team_update: Vec<&Synced> = synced
            .iter()
            .filter(|s| s.model == "team" && s.action == "U")
            .collect();
        assert_eq!(team_update.len(), 1);
        assert_eq!(
            team_update[0].data,
            Some(json!({ "private": true, "joinPolicy": "invite" }))
        );
        let regrouped: Vec<&Vec<String>> = synced
            .iter()
            .filter(|s| s.model_id == g.team && s.action == "G")
            .map(|s| &s.groups)
            .collect();
        assert!(regrouped.contains(&&vec![format!("user:{}", g.bob.id)]));
        done(g).await;
    }

    #[tokio::test]
    async fn is_audited_and_announced_to_the_workers() {
        let Some((g, _, _)) = made_private().await else {
            return;
        };
        let audited: Vec<Value> = sqlx::query_scalar(
            "select metadata from audit_entry
              where workspace_id = $1 and type = 'team.visibility_changed'",
        )
        .bind(g.w.workspace_id)
        .fetch_all(&g.w.pool)
        .await
        .expect("the audit log");
        assert_eq!(audited, [json!({ "teamId": g.team, "private": true })]);
        assert!(g.w.events().await.contains(&(
            "team.visibility_changed".to_owned(),
            json!({ "teamId": g.team, "private": true })
        )));
        done(g).await;
    }
}

#[tokio::test]
async fn keeps_the_teams_own_members_assigned_and_subscribed() {
    let Some(g) = adas_team_with_bobs_issue().await else {
        return;
    };
    let mine = g.w.an_issue(g.team, "Ada's task").await;
    sqlx::query("update issue set assignee_id = $2 where id = $1")
        .bind(mine)
        .bind(g.ada.id)
        .execute(&g.w.pool)
        .await
        .expect("assigned");
    subscribe(&g.w, &g.ada, mine).await;
    set(&g.w, &g.ada, g.team, true).await.expect("private");
    let assignee: Option<Uuid> = sqlx::query_scalar("select assignee_id from issue where id = $1")
        .bind(mine)
        .fetch_one(&g.w.pool)
        .await
        .expect("the issue");
    assert_eq!(assignee, Some(g.ada.id));
    assert!(subscribed(&g.w, &g.ada, mine).await);
    done(g).await;
}

#[tokio::test]
async fn promotes_a_team_member_who_makes_it_private_to_owner() {
    let Some(g) = adas_team_with_bobs_issue().await else {
        return;
    };
    let admin = g.w.a_person("Admin", Role::Admin).await;
    g.w.add_to_team(g.team, &admin, TeamMemberRole::Member)
        .await;
    set(&g.w, &admin, g.team, true).await.expect("private");
    assert_eq!(
        team_role(&g.w, &admin, g.team).await.as_deref(),
        Some("owner")
    );
    done(g).await;
}

#[tokio::test]
async fn gives_members_access_again_when_the_team_is_made_public_but_not_guests() {
    let Some(g) = adas_team_with_bobs_issue().await else {
        return;
    };
    let guest = g.w.a_person("Guest", Role::Guest).await;
    set(&g.w, &g.w.owner, g.team, true).await.expect("private");
    set(&g.w, &g.ada, g.team, false).await.expect("public");
    assert!(sees(&g.w, &g.bob, g.team).await);
    assert!(!sees(&g.w, &guest, g.team).await);
    done(g).await;
}

#[tokio::test]
async fn changes_nothing_when_the_team_already_is_what_was_asked() {
    let Some(g) = adas_team_with_bobs_issue().await else {
        return;
    };
    let head = g.w.sync_head().await;
    let team = set(&g.w, &g.ada, g.team, false).await.expect("unchanged");
    assert_eq!(team["private"], json!(false));
    assert_eq!(g.w.synced_since(head).await, Vec::<Synced>::new());
    assert_eq!(g.w.events().await, Vec::<(String, Value)>::new());
    done(g).await;
}

mod sub_teams {
    use super::*;

    #[tokio::test]
    async fn stay_private_under_a_private_parent() {
        let Some(g) = adas_team_with_bobs_issue().await else {
            return;
        };
        // The sub-team is made by the workspace owner, who joins the parent first.
        g.w.add_to_team(g.team, &g.w.owner, TeamMemberRole::Member)
            .await;
        set(&g.w, &g.ada, g.team, true).await.expect("private");
        let setup = TeamSetup {
            private: true,
            parent_id: Some(g.team),
            ..TeamSetup::default()
        };
        let sub = g.w.a_team_with("Lens", "LNS", &setup).await;
        let public = set(&g.w, &g.w.owner, sub, false).await;
        assert_eq!(
            refusal(&public),
            "Its parent team is private, so this team stays private"
        );
        done(g).await;
    }

    #[tokio::test]
    async fn must_be_private_before_their_parent_can_be() {
        let Some(g) = adas_team_with_bobs_issue().await else {
            return;
        };
        // The sub-team is made by the workspace owner, who joins the parent first.
        g.w.add_to_team(g.team, &g.w.owner, TeamMemberRole::Member)
            .await;
        let setup = TeamSetup {
            parent_id: Some(g.team),
            ..TeamSetup::default()
        };
        g.w.a_team_with("Lens", "LNS", &setup).await;
        let private = set(&g.w, &g.ada, g.team, true).await;
        assert_eq!(refusal(&private), "Make its sub-teams private first");
        done(g).await;
    }
}
