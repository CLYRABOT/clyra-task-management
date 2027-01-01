//! Putting a team under another one and taking it out again: the tree's limits, the members a
//! parent must already have, private parents, and what the move syncs. Needs `DATABASE_URL`.

use clyra_commands::{CommandError, Patch, SetParentInput, set_team_parent};
use clyra_domain::{Role, TeamMemberRole};
use clyra_testing::{FreshDatabase, Person, Synced, TeamSetup, World, a_world, outcome};
use serde_json::{Value, json};
use uuid::Uuid;

/// Two top-level teams the owner made: Web and Docs.
struct Given {
    db: FreshDatabase,
    w: World,
    web: Uuid,
    docs: Uuid,
}

async fn two_teams() -> Option<Given> {
    let db = FreshDatabase::migrated().await?;
    let w = a_world(&db.pool(4), "Tree").await;
    let web = w.a_team("Web", "WEB").await;
    let docs = w.a_team("Docs", "DOC").await;
    Some(Given { db, w, web, docs })
}

async fn done(g: Given) {
    g.w.pool.close().await;
    g.db.drop_now().await;
}

fn under(parent: Option<Uuid>) -> SetParentInput {
    SetParentInput {
        parent_id: Patch::Set(parent.map(|p| p.to_string())),
    }
}

async fn place(
    w: &World,
    by: &Person,
    team: Uuid,
    parent: Option<Uuid>,
) -> Result<Value, CommandError> {
    set_team_parent(&w.pool, &by.ctx(), w.workspace_id, team, &under(parent)).await
}

fn refusal<T>(result: &Result<T, CommandError>) -> (&str, Option<&str>) {
    match result {
        Err(CommandError::Refused { message, field, .. }) => (message, field.as_deref()),
        _ => panic!("not a refusal"),
    }
}

async fn parent_of(w: &World, team: Uuid) -> Option<Uuid> {
    sqlx::query_scalar("select parent_id from team where id = $1")
        .bind(team)
        .fetch_one(&w.pool)
        .await
        .expect("the team")
}

async fn audited(w: &World) -> Vec<Value> {
    sqlx::query_scalar(
        "select metadata from audit_entry
          where workspace_id = $1 and type = 'team.updated' order by created_at",
    )
    .bind(w.workspace_id)
    .fetch_all(&w.pool)
    .await
    .expect("the audit log")
}

mod the_tree {
    use super::*;

    #[tokio::test]
    async fn puts_a_team_under_another_one() {
        let Some(g) = two_teams().await else {
            return;
        };
        let team = place(&g.w, &g.w.owner, g.docs, Some(g.web))
            .await
            .expect("placed");
        assert_eq!(team["parentId"], json!(g.web));
        assert_eq!(parent_of(&g.w, g.docs).await, Some(g.web));
        done(g).await;
    }

    #[tokio::test]
    async fn moves_a_sub_team_back_to_the_top_level() {
        let Some(g) = two_teams().await else {
            return;
        };
        place(&g.w, &g.w.owner, g.docs, Some(g.web))
            .await
            .expect("placed");
        let team = place(&g.w, &g.w.owner, g.docs, None)
            .await
            .expect("top level");
        assert_eq!(team["parentId"], Value::Null);
        assert_eq!(parent_of(&g.w, g.docs).await, None);
        done(g).await;
    }

    #[tokio::test]
    async fn refuses_a_team_as_its_own_parent() {
        let Some(g) = two_teams().await else {
            return;
        };
        let own = place(&g.w, &g.w.owner, g.web, Some(g.web)).await;
        assert_eq!(
            refusal(&own),
            ("A team can't be its own parent", Some("parentId"))
        );
        done(g).await;
    }

    #[tokio::test]
    async fn refuses_putting_a_team_under_one_of_its_own_sub_teams() {
        let Some(g) = two_teams().await else {
            return;
        };
        place(&g.w, &g.w.owner, g.docs, Some(g.web))
            .await
            .expect("placed");
        let looped = place(&g.w, &g.w.owner, g.web, Some(g.docs)).await;
        assert_eq!(
            refusal(&looped).0,
            "A team can't sit under one of its own sub-teams"
        );
        done(g).await;
    }

    #[tokio::test]
    async fn refuses_a_sub_team_of_a_sub_team_in_the_community_edition() {
        let Some(g) = two_teams().await else {
            return;
        };
        place(&g.w, &g.w.owner, g.docs, Some(g.web))
            .await
            .expect("placed");
        let api = g.w.a_team("API", "API").await;
        let deeper = place(&g.w, &g.w.owner, api, Some(g.docs)).await;
        assert_eq!(
            refusal(&deeper),
            (
                "Sub-teams can't have sub-teams of their own",
                Some("parentId")
            )
        );
        done(g).await;
    }

    #[tokio::test]
    async fn refuses_a_retired_parent() {
        let Some(g) = two_teams().await else {
            return;
        };
        g.w.retire(g.web).await;
        let retired = place(&g.w, &g.w.owner, g.docs, Some(g.web)).await;
        assert_eq!(refusal(&retired), ("Team is retired", None));
        done(g).await;
    }

    #[tokio::test]
    async fn refuses_moving_a_retired_team() {
        let Some(g) = two_teams().await else {
            return;
        };
        g.w.retire(g.docs).await;
        let retired = place(&g.w, &g.w.owner, g.docs, Some(g.web)).await;
        assert_eq!(outcome(&retired), "conflict");
        done(g).await;
    }

    #[tokio::test]
    async fn needs_the_parent_or_null_and_a_real_id() {
        let Some(g) = two_teams().await else {
            return;
        };
        let ctx = g.w.owner.ctx();
        let missing = SetParentInput::default();
        let left_out = set_team_parent(&g.w.pool, &ctx, g.w.workspace_id, g.docs, &missing).await;
        assert_eq!(
            refusal(&left_out),
            (
                "Invalid input: expected string, received undefined",
                Some("parentId")
            )
        );
        let bad = SetParentInput {
            parent_id: Patch::Set(Some("web".to_owned())),
        };
        let bad = set_team_parent(&g.w.pool, &ctx, g.w.workspace_id, g.docs, &bad).await;
        assert_eq!(refusal(&bad), ("Invalid UUID", Some("parentId")));
        done(g).await;
    }
}

mod who_may_move_a_team {
    use super::*;

    #[tokio::test]
    async fn needs_to_own_both_teams() {
        let Some(g) = two_teams().await else {
            return;
        };
        // Mate owns Docs and is a plain member of Web.
        let mate = g.w.a_person("Mate", Role::Member).await;
        g.w.add_to_team(g.docs, &mate, TeamMemberRole::Owner).await;
        g.w.add_to_team(g.web, &mate, TeamMemberRole::Member).await;
        let under_web = place(&g.w, &mate, g.docs, Some(g.web)).await;
        assert_eq!(outcome(&under_web), "forbidden");
        let under_docs = place(&g.w, &mate, g.web, Some(g.docs)).await;
        assert_eq!(outcome(&under_docs), "forbidden");
        sqlx::query(
            "update team_member set role = 'owner' where team_id = $1 and principal_id = $2",
        )
        .bind(g.web)
        .bind(mate.id)
        .execute(&g.w.pool)
        .await
        .expect("an owner of Web");
        let owning_both = place(&g.w, &mate, g.docs, Some(g.web)).await;
        assert_eq!(outcome(&owning_both), "ok");
        done(g).await;
    }
}

mod members {
    use super::*;

    #[tokio::test]
    async fn refuses_a_parent_a_member_isnt_on() {
        let Some(g) = two_teams().await else {
            return;
        };
        let mate = g.w.a_person("Mate", Role::Member).await;
        g.w.add_to_team(g.docs, &mate, TeamMemberRole::Member).await;
        let moved = place(&g.w, &g.w.owner, g.docs, Some(g.web)).await;
        assert_eq!(outcome(&moved), "conflict");
        assert_eq!(
            refusal(&moved),
            (
                "1 member isn't on Web; add them there first",
                Some("parentId")
            )
        );
        assert_eq!(parent_of(&g.w, g.docs).await, None);
        done(g).await;
    }

    #[tokio::test]
    async fn counts_every_member_who_isnt_on_the_parent() {
        let Some(g) = two_teams().await else {
            return;
        };
        for name in ["Mate", "Kit"] {
            let p = g.w.a_person(name, Role::Member).await;
            g.w.add_to_team(g.docs, &p, TeamMemberRole::Member).await;
        }
        let moved = place(&g.w, &g.w.owner, g.docs, Some(g.web)).await;
        assert_eq!(
            refusal(&moved).0,
            "2 members aren't on Web; add them there first"
        );
        done(g).await;
    }

    #[tokio::test]
    async fn lets_a_member_on_the_parent_come_along() {
        let Some(g) = two_teams().await else {
            return;
        };
        let mate = g.w.a_person("Mate", Role::Member).await;
        g.w.add_to_team(g.docs, &mate, TeamMemberRole::Member).await;
        g.w.add_to_team(g.web, &mate, TeamMemberRole::Member).await;
        let moved = place(&g.w, &g.w.owner, g.docs, Some(g.web)).await;
        assert_eq!(outcome(&moved), "ok");
        done(g).await;
    }

    #[tokio::test]
    async fn doesnt_ask_guests_to_be_on_the_parent() {
        let Some(g) = two_teams().await else {
            return;
        };
        let guest = g.w.a_person("Guest", Role::Guest).await;
        g.w.add_to_team(g.docs, &guest, TeamMemberRole::Member)
            .await;
        let moved = place(&g.w, &g.w.owner, g.docs, Some(g.web)).await;
        assert_eq!(outcome(&moved), "ok");
        done(g).await;
    }
}

mod private_parents {
    use super::*;

    #[tokio::test]
    async fn refuses_a_public_team_under_a_private_parent() {
        let Some(g) = two_teams().await else {
            return;
        };
        let private = TeamSetup {
            private: true,
            ..TeamSetup::default()
        };
        let security = g.w.a_team_with("Security", "SEC", &private).await;
        let moved = place(&g.w, &g.w.owner, g.docs, Some(security)).await;
        assert_eq!(
            refusal(&moved),
            (
                "Security is private, so make this team private first",
                Some("parentId")
            )
        );
        done(g).await;
    }

    #[tokio::test]
    async fn tells_everyones_apps_when_a_restricted_sub_team_changes_parent() {
        let Some(g) = two_teams().await else {
            return;
        };
        let private = TeamSetup {
            private: true,
            ..TeamSetup::default()
        };
        let security = g.w.a_team_with("Security", "SEC", &private).await;
        let audit = g.w.a_team_with("Audit", "AUD", &private).await;
        let restricted = TeamSetup {
            private: true,
            parent_id: Some(security),
            restricted_sub_team: true,
            ..TeamSetup::default()
        };
        let red = g.w.a_team_with("Red team", "RED", &restricted).await;
        let mate = g.w.a_person("Mate", Role::Member).await;
        let head = g.w.sync_head().await;
        place(&g.w, &g.w.owner, red, Some(audit))
            .await
            .expect("moved");
        let regrouped: Vec<Vec<String>> =
            g.w.synced_since(head)
                .await
                .into_iter()
                .filter(|s| s.model_id == red && s.action == "G")
                .map(|s| s.groups)
                .collect();
        assert!(regrouped.contains(&vec![format!("user:{}", mate.id)]));
        assert!(regrouped.contains(&vec![format!("user:{}", g.w.owner.id)]));
        done(g).await;
    }
}

mod what_it_records {
    use super::*;

    #[tokio::test]
    async fn syncs_the_new_parent_to_the_team_and_audits_the_move() {
        let Some(g) = two_teams().await else {
            return;
        };
        let head = g.w.sync_head().await;
        place(&g.w, &g.w.owner, g.docs, Some(g.web))
            .await
            .expect("placed");
        let synced: Vec<Synced> =
            g.w.synced_since(head)
                .await
                .into_iter()
                .filter(|s| s.model == "team")
                .collect();
        assert_eq!(synced.len(), 1);
        assert_eq!(synced[0].groups, [format!("team:{}", g.docs)]);
        assert_eq!(
            synced[0].data,
            Some(json!({ "parentId": g.web, "inheritStates": false, "inheritEstimates": false }))
        );
        assert_eq!(
            audited(&g.w).await.last(),
            Some(&json!({
                "teamId": g.docs,
                "from": { "parentId": null },
                "to": { "parentId": g.web },
            }))
        );
        done(g).await;
    }

    #[tokio::test]
    async fn changes_nothing_when_the_team_is_already_there() {
        let Some(g) = two_teams().await else {
            return;
        };
        let audits = audited(&g.w).await.len();
        let head = g.w.sync_head().await;
        let team = place(&g.w, &g.w.owner, g.docs, None)
            .await
            .expect("unchanged");
        assert_eq!(team["parentId"], Value::Null);
        assert_eq!(g.w.synced_since(head).await, Vec::<Synced>::new());
        assert_eq!(audited(&g.w).await.len(), audits);
        done(g).await;
    }
}
