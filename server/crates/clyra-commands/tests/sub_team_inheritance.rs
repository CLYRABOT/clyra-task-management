//! What a sub-team shares with its parent: statuses when it inherits them, the parent's labels
//! and cycles, and what it keeps of them when it goes back to the top level. Needs
//! `DATABASE_URL`.

use clyra_commands::{
    CommandError, InheritanceInput, Patch, SetParentInput, effective_states_team, label_team_ids,
    set_team_inheritance, set_team_parent,
};
use clyra_testing::{FreshDatabase, Synced, TeamSetup, World, a_world};
use serde_json::{Value, json};
use uuid::Uuid;

/// Product, and Mobile under it, with an issue in Mobile's Backlog.
struct Given {
    db: FreshDatabase,
    w: World,
    product: Uuid,
    mobile: Uuid,
    issue: Uuid,
}

async fn a_parent_with_a_sub_team() -> Option<Given> {
    let db = FreshDatabase::migrated().await?;
    let w = a_world(&db.pool(4), "Inherit").await;
    let product = w.a_team("Product", "PRD").await;
    let sub = TeamSetup {
        parent_id: Some(product),
        ..TeamSetup::default()
    };
    let mobile = w.a_team_with("Mobile", "MOB", &sub).await;
    let issue = w.an_issue(mobile, "Offline mode").await;
    Some(Given {
        db,
        w,
        product,
        mobile,
        issue,
    })
}

async fn done(g: Given) {
    g.w.pool.close().await;
    g.db.drop_now().await;
}

async fn inherit(g: &Given, input: InheritanceInput) -> Result<Value, CommandError> {
    let ctx = g.w.owner.ctx();
    set_team_inheritance(&g.w.pool, &ctx, g.w.workspace_id, g.mobile, &input).await
}

fn states(on: bool) -> InheritanceInput {
    InheritanceInput {
        inherit_states: Some(on),
        ..InheritanceInput::default()
    }
}

async fn to_the_top_level(g: &Given) -> Value {
    let input = SetParentInput {
        parent_id: Patch::Set(None),
    };
    set_team_parent(
        &g.w.pool,
        &g.w.owner.ctx(),
        g.w.workspace_id,
        g.mobile,
        &input,
    )
    .await
    .expect("top level")
}

/// The team and kind of the status an issue is in.
async fn status_of(w: &World, issue: Uuid) -> (Uuid, String) {
    sqlx::query_as(
        "select s.team_id, s.type::text from issue i join workflow_state s on s.id = i.state_id
          where i.id = $1",
    )
    .bind(issue)
    .fetch_one(&w.pool)
    .await
    .expect("the issue's status")
}

async fn a_label(w: &World, team: Uuid, name: &str) -> Uuid {
    let id = Uuid::now_v7();
    sqlx::query(
        "insert into label (id, workspace_id, team_id, name, color) values ($1, $2, $3, $4, '#ff0000')",
    )
    .bind(id)
    .bind(w.workspace_id)
    .bind(team)
    .bind(name)
    .execute(&w.pool)
    .await
    .expect("a label");
    id
}

async fn label_issue(w: &World, issue: Uuid, label: Uuid) {
    sqlx::query(
        "insert into issue_label (id, workspace_id, issue_id, label_id) values ($1, $2, $3, $4)",
    )
    .bind(Uuid::now_v7())
    .bind(w.workspace_id)
    .bind(issue)
    .bind(label)
    .execute(&w.pool)
    .await
    .expect("labelled");
}

/// The names and owning teams of an issue's labels.
async fn labels_on(w: &World, issue: Uuid) -> Vec<(String, Option<Uuid>)> {
    sqlx::query_as(
        "select l.name, l.team_id from issue_label il join label l on l.id = il.label_id
          where il.issue_id = $1 order by l.name",
    )
    .bind(issue)
    .fetch_all(&w.pool)
    .await
    .expect("the issue's labels")
}

/// A cycle of `team` running around today, completed when `completed` says so.
async fn a_cycle(w: &World, team: Uuid, number: i32, completed: bool) -> Uuid {
    let id = Uuid::now_v7();
    sqlx::query(
        "insert into cycle (id, workspace_id, team_id, number, starts_on, ends_on, completed_at)
         values ($1, $2, $3, $4, current_date - 3, current_date + 4,
                 case when $5 then now() end)",
    )
    .bind(id)
    .bind(w.workspace_id)
    .bind(team)
    .bind(number)
    .bind(completed)
    .execute(&w.pool)
    .await
    .expect("a cycle");
    id
}

async fn in_cycle(w: &World, issue: Uuid, cycle: Uuid) {
    sqlx::query("update issue set cycle_id = $2 where id = $1")
        .bind(issue)
        .bind(cycle)
        .execute(&w.pool)
        .await
        .expect("in the cycle");
}

async fn cycle_of(w: &World, issue: Uuid) -> Option<Uuid> {
    sqlx::query_scalar("select cycle_id from issue where id = $1")
        .bind(issue)
        .fetch_one(&w.pool)
        .await
        .expect("the issue")
}

fn refusal<T>(result: &Result<T, CommandError>) -> &str {
    match result {
        Err(CommandError::Refused { message, .. }) => message,
        _ => panic!("not a refusal"),
    }
}

mod statuses {
    use super::*;

    #[tokio::test]
    async fn a_sub_team_uses_its_own_statuses_until_it_inherits() {
        let Some(g) = a_parent_with_a_sub_team().await else {
            return;
        };
        assert_eq!(status_of(&g.w, g.issue).await, (g.mobile, "backlog".into()));
        done(g).await;
    }

    #[tokio::test]
    async fn moves_its_issues_to_the_parents_status_of_the_same_kind_when_it_starts_inheriting() {
        let Some(g) = a_parent_with_a_sub_team().await else {
            return;
        };
        let team = inherit(&g, states(true)).await.expect("inherits");
        assert_eq!(team["inheritStates"], json!(true));
        assert_eq!(
            status_of(&g.w, g.issue).await,
            (g.product, "backlog".into())
        );
        let mut conn = g.w.pool.acquire().await.expect("a connection");
        let used = effective_states_team(&mut conn, g.mobile).await;
        assert_eq!(used.expect("the states team"), g.product);
        drop(conn);
        done(g).await;
    }

    #[tokio::test]
    async fn brings_its_issues_back_to_its_own_statuses_when_it_stops() {
        let Some(g) = a_parent_with_a_sub_team().await else {
            return;
        };
        inherit(&g, states(true)).await.expect("inherits");
        inherit(&g, states(false)).await.expect("stops");
        assert_eq!(status_of(&g.w, g.issue).await, (g.mobile, "backlog".into()));
        done(g).await;
    }

    #[tokio::test]
    async fn leaves_statuses_alone_when_only_estimates_are_inherited() {
        let Some(g) = a_parent_with_a_sub_team().await else {
            return;
        };
        let estimates = InheritanceInput {
            inherit_estimates: Some(true),
            ..InheritanceInput::default()
        };
        let team = inherit(&g, estimates).await.expect("inherits estimates");
        assert_eq!(team["inheritEstimates"], json!(true));
        assert_eq!(team["inheritStates"], json!(false));
        assert_eq!(status_of(&g.w, g.issue).await, (g.mobile, "backlog".into()));
        done(g).await;
    }

    #[tokio::test]
    async fn refuses_inheritance_for_a_top_level_team() {
        let Some(g) = a_parent_with_a_sub_team().await else {
            return;
        };
        let ctx = g.w.owner.ctx();
        let on = states(true);
        let top = set_team_inheritance(&g.w.pool, &ctx, g.w.workspace_id, g.product, &on).await;
        assert_eq!(refusal(&top), "Only sub-teams inherit from a parent");
        done(g).await;
    }

    #[tokio::test]
    async fn syncs_only_what_changed_to_the_team_and_audits_it() {
        let Some(g) = a_parent_with_a_sub_team().await else {
            return;
        };
        let head = g.w.sync_head().await;
        let both = InheritanceInput {
            inherit_states: Some(true),
            inherit_estimates: Some(false),
        };
        inherit(&g, both).await.expect("inherits");
        let synced = g.w.synced_since(head).await;
        let team: Vec<&Synced> = synced.iter().filter(|s| s.model == "team").collect();
        assert_eq!(team.len(), 1);
        assert_eq!(team[0].data, Some(json!({ "inheritStates": true })));
        assert_eq!(team[0].groups, [format!("team:{}", g.mobile)]);
        let issue: Vec<&Synced> = synced.iter().filter(|s| s.model == "issue").collect();
        assert_eq!(issue.len(), 1);
        assert_eq!(issue[0].groups, [format!("team:{}", g.mobile)]);
        let audited: Value = sqlx::query_scalar(
            "select metadata from audit_entry
              where workspace_id = $1 and type = 'team.updated' order by created_at desc limit 1",
        )
        .bind(g.w.workspace_id)
        .fetch_one(&g.w.pool)
        .await
        .expect("the audit entry");
        assert_eq!(
            audited,
            json!({
                "teamId": g.mobile,
                "from": { "inheritStates": false },
                "to": { "inheritStates": true },
            })
        );
        done(g).await;
    }

    #[tokio::test]
    async fn changes_nothing_when_asked_for_what_it_already_has() {
        let Some(g) = a_parent_with_a_sub_team().await else {
            return;
        };
        let head = g.w.sync_head().await;
        inherit(&g, states(false)).await.expect("unchanged");
        assert_eq!(g.w.synced_since(head).await, Vec::<Synced>::new());
        done(g).await;
    }
}

#[tokio::test]
async fn offers_the_parents_labels_to_a_sub_team() {
    let Some(g) = a_parent_with_a_sub_team().await else {
        return;
    };
    let mut conn = g.w.pool.acquire().await.expect("a connection");
    let teams = label_team_ids(&mut conn, g.mobile)
        .await
        .expect("the teams");
    assert_eq!(teams, vec![g.mobile, g.product]);
    drop(conn);
    done(g).await;
}

mod back_to_the_top_level {
    use super::*;

    #[tokio::test]
    async fn stops_it_inheriting() {
        let Some(g) = a_parent_with_a_sub_team().await else {
            return;
        };
        let both = InheritanceInput {
            inherit_states: Some(true),
            inherit_estimates: Some(true),
        };
        inherit(&g, both).await.expect("inherits");
        let team = to_the_top_level(&g).await;
        assert_eq!(team["inheritStates"], json!(false));
        assert_eq!(team["inheritEstimates"], json!(false));
        done(g).await;
    }

    #[tokio::test]
    async fn brings_its_issues_back_to_its_own_statuses() {
        let Some(g) = a_parent_with_a_sub_team().await else {
            return;
        };
        inherit(&g, states(true)).await.expect("inherits");
        to_the_top_level(&g).await;
        assert_eq!(status_of(&g.w, g.issue).await, (g.mobile, "backlog".into()));
        done(g).await;
    }

    #[tokio::test]
    async fn gives_the_team_its_own_copy_of_a_parent_label_its_issues_use() {
        let Some(g) = a_parent_with_a_sub_team().await else {
            return;
        };
        let pager = a_label(&g.w, g.product, "Pager").await;
        label_issue(&g.w, g.issue, pager).await;
        let head = g.w.sync_head().await;
        to_the_top_level(&g).await;
        assert_eq!(
            labels_on(&g.w, g.issue).await,
            [("Pager".to_owned(), Some(g.mobile))]
        );
        let parents: Option<Uuid> = sqlx::query_scalar("select team_id from label where id = $1")
            .bind(pager)
            .fetch_one(&g.w.pool)
            .await
            .expect("the parent's label");
        assert_eq!(parents, Some(g.product));
        let label_inserts: Vec<Synced> =
            g.w.synced_since(head)
                .await
                .into_iter()
                .filter(|s| s.model == "label" && s.action == "I")
                .collect();
        assert_eq!(label_inserts.len(), 1);
        assert_eq!(label_inserts[0].groups, [format!("team:{}", g.mobile)]);
        done(g).await;
    }

    #[tokio::test]
    async fn reuses_a_team_label_of_the_same_name_instead_of_copying() {
        let Some(g) = a_parent_with_a_sub_team().await else {
            return;
        };
        let pager = a_label(&g.w, g.product, "Pager").await;
        let own = a_label(&g.w, g.mobile, "pager").await;
        label_issue(&g.w, g.issue, pager).await;
        to_the_top_level(&g).await;
        let on_issue: Vec<Uuid> =
            sqlx::query_scalar("select label_id from issue_label where issue_id = $1")
                .bind(g.issue)
                .fetch_all(&g.w.pool)
                .await
                .expect("the issue's labels");
        assert_eq!(on_issue, [own]);
        let labels: i64 = sqlx::query_scalar("select count(*) from label where team_id = $1")
            .bind(g.mobile)
            .fetch_one(&g.w.pool)
            .await
            .expect("the team's labels");
        assert_eq!(labels, 1);
        done(g).await;
    }

    #[tokio::test]
    async fn keeps_workspace_labels_on_its_issues() {
        let Some(g) = a_parent_with_a_sub_team().await else {
            return;
        };
        let id = Uuid::now_v7();
        sqlx::query(
            "insert into label (id, workspace_id, name, color) values ($1, $2, 'Customer', '#00ff00')",
        )
        .bind(id)
        .bind(g.w.workspace_id)
        .execute(&g.w.pool)
        .await
        .expect("a workspace label");
        label_issue(&g.w, g.issue, id).await;
        to_the_top_level(&g).await;
        assert_eq!(
            labels_on(&g.w, g.issue).await,
            [("Customer".to_owned(), None)]
        );
        done(g).await;
    }

    #[tokio::test]
    async fn takes_its_issues_out_of_the_parents_open_cycles() {
        let Some(g) = a_parent_with_a_sub_team().await else {
            return;
        };
        sqlx::query("update team set cycles_enabled = true where id = $1")
            .bind(g.product)
            .execute(&g.w.pool)
            .await
            .expect("cycles on");
        let cycle = a_cycle(&g.w, g.product, 1, false).await;
        in_cycle(&g.w, g.issue, cycle).await;
        to_the_top_level(&g).await;
        assert_eq!(cycle_of(&g.w, g.issue).await, None);
        done(g).await;
    }

    #[tokio::test]
    async fn keeps_a_completed_parent_cycle_in_its_issues_history() {
        let Some(g) = a_parent_with_a_sub_team().await else {
            return;
        };
        let cycle = a_cycle(&g.w, g.product, 1, true).await;
        in_cycle(&g.w, g.issue, cycle).await;
        to_the_top_level(&g).await;
        assert_eq!(cycle_of(&g.w, g.issue).await, Some(cycle));
        done(g).await;
    }
}
