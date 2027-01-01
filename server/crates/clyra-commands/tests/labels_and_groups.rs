//! Labels: workspace labels and a team's own, names unique per scope, label groups one level
//! deep, changing and deleting labels, and how much each is used. Needs `DATABASE_URL`.

use clyra_commands::{
    CommandError, LabelArchiveInput, LabelInput, LabelPatch, Patch, archive_label, create_label,
    delete_label, label_usage, update_label,
};
use clyra_domain::{Role, TeamMemberRole};
use clyra_testing::{FreshDatabase, Person, Synced, TeamSetup, World, a_world, outcome};
use serde_json::{Value, json};
use uuid::Uuid;

/// A workspace with the Engineering team and a plain member, Mate, on it.
struct Given {
    db: FreshDatabase,
    w: World,
    mate: Person,
    eng: Uuid,
}

async fn a_workspace() -> Option<Given> {
    let db = FreshDatabase::migrated().await?;
    let w = a_world(&db.pool(4), "Labels").await;
    let mate = w.a_person("Mate", Role::Member).await;
    let eng = w.a_team("Engineering", "ENG").await;
    w.add_to_team(eng, &mate, TeamMemberRole::Member).await;
    Some(Given { db, w, mate, eng })
}

async fn done(g: Given) {
    g.w.pool.close().await;
    g.db.drop_now().await;
}

fn a_label(name: &str, team: Option<Uuid>) -> LabelInput {
    LabelInput {
        id: Uuid::now_v7().to_string(),
        team_id: Patch::Set(team.map(|t| t.to_string())),
        name: name.to_owned(),
        color: "#5E6AD2".to_owned(),
        ..LabelInput::default()
    }
}

fn in_group(name: &str, group: Uuid) -> LabelInput {
    LabelInput {
        parent_id: Some(group.to_string()),
        ..a_label(name, None)
    }
}

fn a_group(name: &str) -> LabelInput {
    LabelInput {
        is_group: Some(true),
        ..a_label(name, None)
    }
}

async fn create(g: &Given, by: &Person, input: &LabelInput) -> Result<Value, CommandError> {
    create_label(&g.w.pool, &by.ctx(), g.w.workspace_id, input).await
}

async fn made(g: &Given, input: &LabelInput) -> Uuid {
    let owner = g.w.owner.clone();
    let label = create(g, &owner, input).await.expect("a label");
    serde_json::from_value(label["id"].clone()).expect("its id")
}

async fn change(g: &Given, label: Uuid, patch: &LabelPatch) -> Result<Value, CommandError> {
    update_label(&g.w.pool, &g.w.owner.ctx(), g.w.workspace_id, label, patch).await
}

fn regroup(group: Option<Uuid>) -> LabelPatch {
    LabelPatch {
        parent_id: Patch::Set(group.map(|p| p.to_string())),
        ..LabelPatch::default()
    }
}

async fn parent_of(w: &World, label: Uuid) -> Option<Uuid> {
    sqlx::query_scalar("select parent_id from label where id = $1")
        .bind(label)
        .fetch_one(&w.pool)
        .await
        .expect("the label")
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

fn refusal<T>(result: &Result<T, CommandError>) -> (&str, Option<&str>) {
    match result {
        Err(CommandError::Refused { message, field, .. }) => (message, field.as_deref()),
        _ => panic!("not a refusal"),
    }
}

mod creating {
    use super::*;

    #[tokio::test]
    async fn makes_a_workspace_label_for_every_team_and_syncs_it_workspace_wide() {
        let Some(g) = a_workspace().await else {
            return;
        };
        let head = g.w.sync_head().await;
        let owner = g.w.owner.clone();
        let bug = create(&g, &owner, &a_label(" Bug ", None))
            .await
            .expect("made");
        assert_eq!(
            (&bug["name"], &bug["color"], &bug["teamId"]),
            (&json!("Bug"), &json!("#5e6ad2"), &Value::Null)
        );
        let synced = g.w.synced_since(head).await;
        assert_eq!(synced.len(), 1);
        assert_eq!(synced[0].groups, [format!("ws:{}", g.w.workspace_id)]);
        assert_eq!(synced[0].data.as_ref(), Some(&bug));
        done(g).await;
    }

    #[tokio::test]
    async fn makes_a_team_label_that_syncs_to_the_team() {
        let Some(g) = a_workspace().await else {
            return;
        };
        let head = g.w.sync_head().await;
        let mate = g.mate.clone();
        create(&g, &mate, &a_label("Flaky", Some(g.eng)))
            .await
            .expect("made by a member");
        let synced = g.w.synced_since(head).await;
        assert_eq!(synced[0].groups, [format!("team:{}", g.eng)]);
        done(g).await;
    }

    #[tokio::test]
    async fn leaves_workspace_labels_to_admins() {
        let Some(g) = a_workspace().await else {
            return;
        };
        let mate = g.mate.clone();
        let member = create(&g, &mate, &a_label("Customer", None)).await;
        assert_eq!(outcome(&member), "forbidden");
        done(g).await;
    }

    #[tokio::test]
    async fn refuses_a_name_its_scope_already_has_whatever_the_case() {
        let Some(g) = a_workspace().await else {
            return;
        };
        made(&g, &a_label("Bug", None)).await;
        let owner = g.w.owner.clone();
        let twice = create(&g, &owner, &a_label("BUG", None)).await;
        assert_eq!(outcome(&twice), "conflict");
        assert_eq!(
            refusal(&twice),
            ("A label with this name exists", Some("name"))
        );
        let team_one = create(&g, &owner, &a_label("Bug", Some(g.eng))).await;
        assert_eq!(outcome(&team_one), "ok");
        done(g).await;
    }

    #[tokio::test]
    async fn needs_the_team_or_null_a_name_and_a_short_description() {
        let Some(g) = a_workspace().await else {
            return;
        };
        let owner = g.w.owner.clone();
        let unscoped = LabelInput {
            team_id: Patch::Keep,
            ..a_label("Bug", None)
        };
        assert_eq!(
            refusal(&create(&g, &owner, &unscoped).await),
            (
                "Invalid input: expected string, received undefined",
                Some("teamId")
            )
        );
        assert_eq!(
            refusal(&create(&g, &owner, &a_label("  ", None)).await),
            ("Required", Some("name"))
        );
        let wordy = LabelInput {
            description: Some("x".repeat(256)),
            ..a_label("Bug", None)
        };
        assert_eq!(
            refusal(&create(&g, &owner, &wordy).await),
            ("At most 255 characters", Some("description"))
        );
        done(g).await;
    }
}

mod groups {
    use super::*;

    #[tokio::test]
    async fn puts_a_label_in_a_group_with_its_description() {
        let Some(g) = a_workspace().await else {
            return;
        };
        let kind = made(&g, &a_group("Type")).await;
        let input = LabelInput {
            description: Some(" Something broke ".to_owned()),
            ..in_group("Bug", kind)
        };
        let owner = g.w.owner.clone();
        let bug = create(&g, &owner, &input).await.expect("made");
        assert_eq!(
            (&bug["parentId"], &bug["description"]),
            (&json!(kind), &json!("Something broke"))
        );
        done(g).await;
    }

    #[tokio::test]
    async fn moves_a_label_into_a_group_and_out_again() {
        let Some(g) = a_workspace().await else {
            return;
        };
        let kind = made(&g, &a_group("Kind")).await;
        let loose = made(&g, &a_label("Loose", None)).await;
        change(&g, loose, &regroup(Some(kind))).await.expect("in");
        assert_eq!(parent_of(&g.w, loose).await, Some(kind));
        change(&g, loose, &regroup(None)).await.expect("out");
        assert_eq!(parent_of(&g.w, loose).await, None);
        done(g).await;
    }

    #[tokio::test]
    async fn keeps_groups_one_level_deep() {
        let Some(g) = a_workspace().await else {
            return;
        };
        let area = made(&g, &a_group("Area")).await;
        let frontend = made(&g, &in_group("Frontend", area)).await;
        let owner = g.w.owner.clone();
        let under_label = create(&g, &owner, &in_group("Nested", frontend)).await;
        assert_eq!(
            refusal(&under_label),
            ("Pick a label group", Some("parentId"))
        );
        let inner = LabelInput {
            is_group: Some(true),
            ..in_group("Inner", area)
        };
        assert_eq!(
            refusal(&create(&g, &owner, &inner).await).0,
            "A label group can't go inside another group"
        );
        done(g).await;
    }

    #[tokio::test]
    async fn refuses_a_label_as_its_own_group() {
        let Some(g) = a_workspace().await else {
            return;
        };
        let loose = made(&g, &a_label("Loose", None)).await;
        let own = change(&g, loose, &regroup(Some(loose))).await;
        assert_eq!(refusal(&own).0, "A label can't be its own group");
        done(g).await;
    }

    #[tokio::test]
    async fn refuses_an_archived_group_for_a_new_label_or_an_existing_one() {
        let Some(g) = a_workspace().await else {
            return;
        };
        let old = made(&g, &a_group("Old area")).await;
        let archive = LabelArchiveInput { archived: true };
        archive_label(&g.w.pool, &g.w.owner.ctx(), g.w.workspace_id, old, &archive)
            .await
            .expect("archived");
        let owner = g.w.owner.clone();
        let fresh = create(&g, &owner, &in_group("Under old", old)).await;
        let archived = ("This group is archived: restore it first", Some("parentId"));
        assert_eq!(refusal(&fresh), archived);
        let loose = made(&g, &a_label("Loose", None)).await;
        assert_eq!(
            refusal(&change(&g, loose, &regroup(Some(old))).await),
            archived
        );
        done(g).await;
    }

    #[tokio::test]
    async fn keeps_a_team_label_out_of_a_workspace_group() {
        let Some(g) = a_workspace().await else {
            return;
        };
        let scope = made(&g, &a_group("Scope")).await;
        let input = LabelInput {
            parent_id: Some(scope.to_string()),
            ..a_label("Team one", Some(g.eng))
        };
        let owner = g.w.owner.clone();
        assert_eq!(
            refusal(&create(&g, &owner, &input).await).0,
            "The group must belong to the same team as the label"
        );
        done(g).await;
    }
}

mod changing {
    use super::*;

    #[tokio::test]
    async fn syncs_only_what_changed_to_the_labels_scope() {
        let Some(g) = a_workspace().await else {
            return;
        };
        let bug = made(&g, &a_label("Bug", Some(g.eng))).await;
        let head = g.w.sync_head().await;
        let patch = LabelPatch {
            name: Some("Defect".to_owned()),
            color: Some("#ABCDEF".to_owned()),
            description: Patch::Set(Some("  ".to_owned())),
            ..LabelPatch::default()
        };
        let label = change(&g, bug, &patch).await.expect("changed");
        assert_eq!(label["name"], json!("Defect"));
        let synced = g.w.synced_since(head).await;
        assert_eq!(synced.len(), 1);
        assert_eq!(synced[0].groups, [format!("team:{}", g.eng)]);
        assert_eq!(
            synced[0].data,
            Some(json!({ "name": "Defect", "color": "#abcdef", "description": null }))
        );
        done(g).await;
    }

    #[tokio::test]
    async fn refuses_renaming_to_a_name_its_scope_has() {
        let Some(g) = a_workspace().await else {
            return;
        };
        made(&g, &a_label("Bug", None)).await;
        let other = made(&g, &a_label("Other", None)).await;
        let patch = LabelPatch {
            name: Some("bug".to_owned()),
            ..LabelPatch::default()
        };
        assert_eq!(
            refusal(&change(&g, other, &patch).await),
            ("A label with this name exists", Some("name"))
        );
        done(g).await;
    }

    #[tokio::test]
    async fn changes_nothing_for_an_empty_change() {
        let Some(g) = a_workspace().await else {
            return;
        };
        let bug = made(&g, &a_label("Bug", None)).await;
        let head = g.w.sync_head().await;
        change(&g, bug, &LabelPatch::default())
            .await
            .expect("unchanged");
        assert_eq!(g.w.synced_since(head).await, Vec::<Synced>::new());
        done(g).await;
    }

    #[tokio::test]
    async fn hides_a_private_teams_labels_from_people_who_arent_on_it() {
        let Some(g) = a_workspace().await else {
            return;
        };
        let private = TeamSetup {
            private: true,
            ..TeamSetup::default()
        };
        let vault = g.w.a_team_with("Vault", "VLT", &private).await;
        let secret = made(&g, &a_label("Secret", Some(vault))).await;
        let patch = LabelPatch {
            name: Some("Mine".to_owned()),
            ..LabelPatch::default()
        };
        let ctx = g.mate.ctx();
        let hidden = update_label(&g.w.pool, &ctx, g.w.workspace_id, secret, &patch).await;
        assert_eq!(outcome(&hidden), "not_found");
        done(g).await;
    }
}

mod deleting {
    use super::*;

    #[tokio::test]
    async fn takes_the_label_off_every_issue_and_tells_each_issues_team() {
        let Some(g) = a_workspace().await else {
            return;
        };
        let bug = made(&g, &a_label("Bug", None)).await;
        let issue = g.w.an_issue(g.eng, "Crash").await;
        label_issue(&g.w, issue, bug).await;
        let head = g.w.sync_head().await;
        delete_label(&g.w.pool, &g.w.owner.ctx(), g.w.workspace_id, bug)
            .await
            .expect("deleted");
        let left: i64 = sqlx::query_scalar("select count(*) from issue_label where issue_id = $1")
            .bind(issue)
            .fetch_one(&g.w.pool)
            .await
            .expect("the issue's labels");
        assert_eq!(left, 0);
        let synced: Vec<(String, String, Vec<String>)> =
            g.w.synced_since(head)
                .await
                .into_iter()
                .map(|s| (s.model, s.action, s.groups))
                .collect();
        assert_eq!(
            synced,
            [
                (
                    "issue_label".to_owned(),
                    "D".to_owned(),
                    vec![format!("team:{}", g.eng)]
                ),
                (
                    "label".to_owned(),
                    "D".to_owned(),
                    vec![format!("ws:{}", g.w.workspace_id)]
                ),
            ]
        );
        done(g).await;
    }

    #[tokio::test]
    async fn leaves_a_deleted_groups_labels_in_place_ungrouped() {
        let Some(g) = a_workspace().await else {
            return;
        };
        let size = made(&g, &a_group("Size")).await;
        let large = made(&g, &in_group("Large", size)).await;
        let head = g.w.sync_head().await;
        delete_label(&g.w.pool, &g.w.owner.ctx(), g.w.workspace_id, size)
            .await
            .expect("deleted");
        assert_eq!(parent_of(&g.w, large).await, None);
        let ungrouped: Vec<Synced> =
            g.w.synced_since(head)
                .await
                .into_iter()
                .filter(|s| s.model_id == large)
                .collect();
        assert_eq!(ungrouped.len(), 1);
        assert_eq!(ungrouped[0].data, Some(json!({ "parentId": null })));
        done(g).await;
    }
}

mod usage {
    use super::*;

    #[tokio::test]
    async fn counts_the_issues_per_label_that_the_member_can_see() {
        let Some(g) = a_workspace().await else {
            return;
        };
        let counted = made(&g, &a_label("Counted", None)).await;
        for title in ["One", "Two"] {
            let issue = g.w.an_issue(g.eng, title).await;
            label_issue(&g.w, issue, counted).await;
        }
        let gone = g.w.an_issue(g.eng, "Deleted").await;
        label_issue(&g.w, gone, counted).await;
        sqlx::query("update issue set deleted_at = now() where id = $1")
            .bind(gone)
            .execute(&g.w.pool)
            .await
            .expect("deleted");
        let private = TeamSetup {
            private: true,
            ..TeamSetup::default()
        };
        let vault = g.w.a_team_with("Vault", "VLT", &private).await;
        let secret = g.w.an_issue(vault, "Secret").await;
        label_issue(&g.w, secret, counted).await;
        let usage = label_usage(&g.w.pool, &g.mate.ctx(), g.w.workspace_id)
            .await
            .expect("the usage");
        assert_eq!(usage.issue_labels.len(), 1);
        assert_eq!(
            (usage.issue_labels[0].label_id, usage.issue_labels[0].count),
            (counted, 2)
        );
        assert!(usage.issue_labels[0].last_applied_at.is_some());
        done(g).await;
    }

    #[tokio::test]
    async fn counts_the_live_projects_that_carry_a_project_label() {
        let Some(g) = a_workspace().await else {
            return;
        };
        let q2 = Uuid::now_v7();
        sqlx::query(
            "insert into project_label (id, workspace_id, name, color) values ($1, $2, 'Q2', '#22c55e')",
        )
        .bind(q2)
        .bind(g.w.workspace_id)
        .execute(&g.w.pool)
        .await
        .expect("a project label");
        for (name, deleted) in [("Launch", false), ("Scrapped", true)] {
            let project = Uuid::now_v7();
            sqlx::query(
                "insert into project (id, workspace_id, name, deleted_at)
                 values ($1, $2, $3, case when $4 then now() end)",
            )
            .bind(project)
            .bind(g.w.workspace_id)
            .bind(name)
            .bind(deleted)
            .execute(&g.w.pool)
            .await
            .expect("a project");
            sqlx::query(
                "insert into project_team (project_id, team_id, workspace_id) values ($1, $2, $3);",
            )
            .bind(project)
            .bind(g.eng)
            .bind(g.w.workspace_id)
            .execute(&g.w.pool)
            .await
            .expect("shared with Engineering");
            sqlx::query(
                "insert into project_label_link (project_id, label_id, workspace_id) values ($1, $2, $3)",
            )
            .bind(project)
            .bind(q2)
            .bind(g.w.workspace_id)
            .execute(&g.w.pool)
            .await
            .expect("labelled");
        }
        let usage = label_usage(&g.w.pool, &g.mate.ctx(), g.w.workspace_id)
            .await
            .expect("the usage");
        assert_eq!(usage.project_labels.len(), 1);
        assert_eq!(usage.project_labels[0].count, 1);
        done(g).await;
    }
}
