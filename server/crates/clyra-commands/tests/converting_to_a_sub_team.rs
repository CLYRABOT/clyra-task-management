//! Converting a team into a sub-team: the dry run, what blocks it, and the conversion's members,
//! statuses, labels and cycles. Needs `DATABASE_URL`.

use std::collections::BTreeMap;

use clyra_commands::{
    CommandError, ConvertInput, Converted, SubTeamPlan, convert_to_sub_team,
    plan_sub_team_conversion,
};
use clyra_domain::{Role, TeamMemberRole};
use clyra_testing::{FreshDatabase, Person, TeamSetup, World, a_world, outcome};
use serde_json::json;
use uuid::Uuid;

/// Platform (the new parent) and Infra (the team being converted). Mate is on Infra but not on
/// Platform; Infra's labels "bug" and "Ops" clash with Platform's "Bug" and "Ops"; an issue
/// labelled "bug" sits in Infra's running cycle; both teams run cycles.
struct Given {
    db: FreshDatabase,
    w: World,
    mate: Person,
    platform: Uuid,
    infra: Uuid,
    issue: Uuid,
    platform_bug: Uuid,
    infra_bug: Uuid,
    infra_ops: Uuid,
    platform_cycle: Uuid,
}

async fn a_label(w: &World, team: Uuid, name: &str) -> Uuid {
    let id = Uuid::now_v7();
    sqlx::query(
        "insert into label (id, workspace_id, team_id, name, color) values ($1, $2, $3, $4, '#123456')",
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

/// A cycle of `team` from `from` days to `to` days around today (UTC).
async fn a_cycle(w: &World, team: Uuid, number: i32, from: i32, to: i32) -> Uuid {
    let id = Uuid::now_v7();
    sqlx::query(
        "insert into cycle (id, workspace_id, team_id, number, starts_on, ends_on)
         values ($1, $2, $3, $4, (now() at time zone 'UTC')::date + $5,
                 (now() at time zone 'UTC')::date + $6)",
    )
    .bind(id)
    .bind(w.workspace_id)
    .bind(team)
    .bind(number)
    .bind(from)
    .bind(to)
    .execute(&w.pool)
    .await
    .expect("a cycle");
    id
}

async fn runs_cycles(w: &World, team: Uuid) {
    sqlx::query("update team set cycles_enabled = true, time_zone = 'UTC' where id = $1")
        .bind(team)
        .execute(&w.pool)
        .await
        .expect("cycles on");
}

async fn given() -> Option<Given> {
    let db = FreshDatabase::migrated().await?;
    let w = a_world(&db.pool(4), "Convert").await;
    let mate = w.a_person("Mate", Role::Member).await;
    let platform = w.a_team("Platform", "PLT").await;
    let infra = w.a_team("Infra", "INF").await;
    w.add_to_team(infra, &mate, TeamMemberRole::Member).await;
    let platform_bug = a_label(&w, platform, "Bug").await;
    let infra_bug = a_label(&w, infra, "bug").await;
    a_label(&w, platform, "Ops").await;
    let infra_ops = a_label(&w, infra, "Ops").await;
    let issue = w.an_issue(infra, "Flaky deploys").await;
    sqlx::query(
        "insert into issue_label (id, workspace_id, issue_id, label_id) values ($1, $2, $3, $4)",
    )
    .bind(Uuid::now_v7())
    .bind(w.workspace_id)
    .bind(issue)
    .bind(infra_bug)
    .execute(&w.pool)
    .await
    .expect("labelled");
    runs_cycles(&w, infra).await;
    runs_cycles(&w, platform).await;
    let running = a_cycle(&w, infra, 1, -3, 4).await;
    a_cycle(&w, infra, 2, 7, 14).await;
    let platform_cycle = a_cycle(&w, platform, 1, -2, 5).await;
    sqlx::query("update issue set cycle_id = $2 where id = $1")
        .bind(issue)
        .bind(running)
        .execute(&w.pool)
        .await
        .expect("in the cycle");
    Some(Given {
        db,
        w,
        mate,
        platform,
        infra,
        issue,
        platform_bug,
        infra_bug,
        infra_ops,
        platform_cycle,
    })
}

async fn done(g: Given) {
    g.w.pool.close().await;
    g.db.drop_now().await;
}

async fn plan(
    g: &Given,
    by: &Person,
    team: Uuid,
    parent: Uuid,
) -> Result<SubTeamPlan, CommandError> {
    plan_sub_team_conversion(&g.w.pool, &by.ctx(), g.w.workspace_id, team, parent).await
}

fn choices(g: &Given) -> ConvertInput {
    ConvertInput {
        parent_id: g.platform.to_string(),
        inherit_states: true,
        labels: BTreeMap::from([
            (g.infra_bug.to_string(), "merge".to_owned()),
            (g.infra_ops.to_string(), "rename".to_owned()),
        ]),
        add_members: true,
        ..ConvertInput::default()
    }
}

async fn convert(g: &Given, input: &ConvertInput) -> Result<Converted, CommandError> {
    convert_to_sub_team(
        &g.w.pool,
        &g.w.owner.ctx(),
        g.w.workspace_id,
        g.infra,
        input,
    )
    .await
}

async fn converted() -> Option<(Given, Converted)> {
    let g = given().await?;
    let done = convert(&g, &choices(&g)).await.expect("converted");
    Some((g, done))
}

fn refusal<T>(result: &Result<T, CommandError>) -> (Option<&str>, &str) {
    match result {
        Err(CommandError::Refused { field, message, .. }) => (field.as_deref(), message),
        _ => panic!("not a refusal"),
    }
}

mod the_plan {
    use super::*;

    #[tokio::test]
    async fn finds_nothing_that_blocks_the_conversion() {
        let Some(g) = given().await else {
            return;
        };
        let p = plan(&g, &g.w.owner, g.infra, g.platform)
            .await
            .expect("a plan");
        assert_eq!(p.blockers, Vec::<String>::new());
        done(g).await;
    }

    #[tokio::test]
    async fn lists_the_members_who_arent_on_the_parent_yet() {
        let Some(g) = given().await else {
            return;
        };
        let p = plan(&g, &g.w.owner, g.infra, g.platform)
            .await
            .expect("a plan");
        let missing: Vec<Uuid> = p.missing_members.iter().map(|m| m.principal_id).collect();
        assert_eq!(missing, [g.mate.id]);
        done(g).await;
    }

    #[tokio::test]
    async fn lists_the_labels_whose_names_clash_with_the_parents_ignoring_case() {
        let Some(g) = given().await else {
            return;
        };
        let p = plan(&g, &g.w.owner, g.infra, g.platform)
            .await
            .expect("a plan");
        let mut clashing: Vec<Uuid> = p.labels.iter().map(|l| l.id).collect();
        clashing.sort();
        let mut expected = vec![g.infra_bug, g.infra_ops];
        expected.sort();
        assert_eq!(clashing, expected);
        let bug = p.labels.iter().find(|l| l.id == g.infra_bug).expect("bug");
        assert_eq!((bug.parent_label_id, bug.issue_count), (g.platform_bug, 1));
        done(g).await;
    }

    #[tokio::test]
    async fn suggests_the_parents_status_of_the_same_kind_for_each_of_the_teams() {
        let Some(g) = given().await else {
            return;
        };
        let p = plan(&g, &g.w.owner, g.infra, g.platform)
            .await
            .expect("a plan");
        for s in &p.states {
            let suggested = p
                .parent_states
                .iter()
                .find(|ps| ps.id.to_string() == s.suggested_id)
                .expect("a suggestion");
            assert_eq!(suggested.kind, s.kind);
        }
        done(g).await;
    }

    #[tokio::test]
    async fn lists_the_teams_open_cycles_and_the_parent_cycle_their_issues_go_to() {
        let Some(g) = given().await else {
            return;
        };
        let p = plan(&g, &g.w.owner, g.infra, g.platform)
            .await
            .expect("a plan");
        let cycles = p.cycles.expect("the parent runs cycles");
        assert_eq!(cycles.open.len(), 2);
        assert_eq!(cycles.open[0].issue_count, Some(1));
        assert_eq!(cycles.target.map(|t| t.id), Some(g.platform_cycle));
        done(g).await;
    }

    #[tokio::test]
    async fn changes_nothing() {
        let Some(g) = given().await else {
            return;
        };
        let head = g.w.sync_head().await;
        plan(&g, &g.w.owner, g.infra, g.platform)
            .await
            .expect("a plan");
        let parent: Option<Uuid> = sqlx::query_scalar("select parent_id from team where id = $1")
            .bind(g.infra)
            .fetch_one(&g.w.pool)
            .await
            .expect("the team");
        assert_eq!(parent, None);
        assert_eq!(g.w.sync_head().await, head);
        done(g).await;
    }

    #[tokio::test]
    async fn is_refused_to_members_who_cant_manage_both_teams() {
        let Some(g) = given().await else {
            return;
        };
        assert_eq!(
            outcome(&plan(&g, &g.mate, g.infra, g.platform).await),
            "forbidden"
        );
        done(g).await;
    }

    #[tokio::test]
    async fn blocks_a_private_parent_over_a_public_team() {
        let Some(g) = given().await else {
            return;
        };
        let setup = TeamSetup {
            private: true,
            ..TeamSetup::default()
        };
        let vault = g.w.a_team_with("Vault", "VLT", &setup).await;
        let p = plan(&g, &g.w.owner, g.infra, vault).await.expect("a plan");
        assert_eq!(
            p.blockers,
            ["Vault is private: make Infra private first (Access settings)"]
        );
        done(g).await;
    }
}

mod converting {
    use super::*;

    #[tokio::test]
    async fn is_refused_until_the_missing_members_are_dealt_with() {
        let Some(g) = given().await else {
            return;
        };
        let input = ConvertInput {
            add_members: false,
            ..choices(&g)
        };
        let result = convert(&g, &input).await;
        assert_eq!(
            refusal(&result),
            (Some("addMembers"), "1 member(s) aren't on Platform")
        );
        done(g).await;
    }

    #[tokio::test]
    async fn puts_the_team_under_the_parent_inheriting_statuses_without_its_own_cycles() {
        let Some((g, done_)) = converted().await else {
            return;
        };
        assert_eq!(done_.team["parentId"], json!(g.platform));
        assert_eq!(done_.team["inheritStates"], json!(true));
        assert_eq!(done_.team["cyclesEnabled"], json!(false));
        assert_eq!((done_.members_added, done_.labels_merged), (1, 1));
        assert_eq!((done_.issues_remapped, done_.cycles_folded), (1, 2));
        done(g).await;
    }

    #[tokio::test]
    async fn adds_the_missing_members_to_the_parent() {
        let Some((g, _)) = converted().await else {
            return;
        };
        let on_parent: bool = sqlx::query_scalar(
            "select exists (select 1 from team_member where team_id = $1 and principal_id = $2)",
        )
        .bind(g.platform)
        .bind(g.mate.id)
        .fetch_one(&g.w.pool)
        .await
        .expect("team members");
        assert!(on_parent);
        done(g).await;
    }

    #[tokio::test]
    async fn moves_its_issues_onto_the_parents_statuses() {
        let Some((g, _)) = converted().await else {
            return;
        };
        let owner: Uuid = sqlx::query_scalar(
            "select w.team_id from issue i join workflow_state w on w.id = i.state_id
              where i.id = $1",
        )
        .bind(g.issue)
        .fetch_one(&g.w.pool)
        .await
        .expect("the issue");
        assert_eq!(owner, g.platform);
        done(g).await;
    }

    #[tokio::test]
    async fn moves_its_issues_into_the_parents_cycle_the_plan_named() {
        let Some((g, _)) = converted().await else {
            return;
        };
        let cycle: Option<Uuid> = sqlx::query_scalar("select cycle_id from issue where id = $1")
            .bind(g.issue)
            .fetch_one(&g.w.pool)
            .await
            .expect("the issue");
        assert_eq!(cycle, Some(g.platform_cycle));
        done(g).await;
    }

    #[tokio::test]
    async fn closes_the_running_cycle_and_drops_the_upcoming_one() {
        let Some((g, _)) = converted().await else {
            return;
        };
        let cycles: Vec<(i32, bool, bool)> = sqlx::query_as(
            "select number, completed_at is not null, ends_on = (now() at time zone 'UTC')::date
               from cycle where team_id = $1 order by number",
        )
        .bind(g.infra)
        .fetch_all(&g.w.pool)
        .await
        .expect("the cycles");
        assert_eq!(cycles, [(1, true, true)]);
        done(g).await;
    }

    #[tokio::test]
    async fn replaces_a_merged_label_on_its_issues_with_the_parents_label() {
        let Some((g, _)) = converted().await else {
            return;
        };
        let on_issue: Vec<Uuid> =
            sqlx::query_scalar("select label_id from issue_label where issue_id = $1")
                .bind(g.issue)
                .fetch_all(&g.w.pool)
                .await
                .expect("the labels");
        assert_eq!(on_issue, [g.platform_bug]);
        done(g).await;
    }

    #[tokio::test]
    async fn renames_a_kept_clashing_label_with_the_teams_key() {
        let Some((g, _)) = converted().await else {
            return;
        };
        let name: String = sqlx::query_scalar("select name from label where id = $1")
            .bind(g.infra_ops)
            .fetch_one(&g.w.pool)
            .await
            .expect("the label");
        assert_eq!(name, "Ops (INF)");
        done(g).await;
    }

    #[tokio::test]
    async fn is_blocked_for_a_team_already_under_that_parent() {
        let Some((g, _)) = converted().await else {
            return;
        };
        let again = plan(&g, &g.w.owner, g.infra, g.platform)
            .await
            .expect("a plan");
        assert_eq!(again.blockers[0], "Infra is already under Platform");
        let retry = convert(&g, &choices(&g)).await;
        assert_eq!(refusal(&retry), (None, "Infra is already under Platform"));
        done(g).await;
    }

    #[tokio::test]
    async fn refuses_a_label_choice_that_doesnt_exist() {
        let Some(g) = given().await else {
            return;
        };
        let input = ConvertInput {
            labels: BTreeMap::from([(g.infra_bug.to_string(), "keep".to_owned())]),
            ..choices(&g)
        };
        let result = convert(&g, &input).await;
        assert_eq!(
            refusal(&result),
            (
                Some(format!("labels.{}", g.infra_bug).as_str()),
                "Invalid option: expected one of \"merge\"|\"rename\""
            )
        );
        done(g).await;
    }

    #[tokio::test]
    async fn refuses_a_status_that_isnt_the_parents() {
        let Some(g) = given().await else {
            return;
        };
        let own: (Uuid, String) = sqlx::query_as(
            "select id, name from workflow_state where team_id = $1 order by position limit 1",
        )
        .bind(g.infra)
        .fetch_one(&g.w.pool)
        .await
        .expect("a state");
        let input = ConvertInput {
            state_map: BTreeMap::from([(own.0.to_string(), own.0.to_string())]),
            ..choices(&g)
        };
        let result = convert(&g, &input).await;
        assert_eq!(
            refusal(&result),
            (
                None,
                format!("Pick a Platform status for {}", own.1).as_str()
            )
        );
        done(g).await;
    }
}
