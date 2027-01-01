//! Tidying labels: archiving them (groups with their labels), merging several into one, and
//! turning a label into a group. Needs `DATABASE_URL`.

use clyra_commands::{
    CommandError, LabelArchiveInput, LabelInput, LabelMergeInput, LabelsMerged, Patch,
    archive_label, convert_label_to_group, create_label, merge_labels,
};
use clyra_domain::{Role, TeamMemberRole};
use clyra_testing::{FreshDatabase, Person, Synced, World, a_world, outcome};
use serde_json::{Value, json};
use uuid::Uuid;

/// A workspace with Engineering and Design, and Mate, a plain member on Engineering.
struct Given {
    db: FreshDatabase,
    w: World,
    mate: Person,
    eng: Uuid,
    design: Uuid,
}

async fn a_workspace() -> Option<Given> {
    let db = FreshDatabase::migrated().await?;
    let w = a_world(&db.pool(4), "Tidy").await;
    let mate = w.a_person("Mate", Role::Member).await;
    let eng = w.a_team("Engineering", "ENG").await;
    let design = w.a_team("Design", "DES").await;
    w.add_to_team(eng, &mate, TeamMemberRole::Member).await;
    Some(Given {
        db,
        w,
        mate,
        eng,
        design,
    })
}

async fn done(g: Given) {
    g.w.pool.close().await;
    g.db.drop_now().await;
}

/// A label the owner made: workspace-wide unless a team is given, in `group` if one is.
async fn label(g: &Given, name: &str, team: Option<Uuid>, group: Option<Uuid>) -> Uuid {
    let input = LabelInput {
        id: Uuid::now_v7().to_string(),
        team_id: Patch::Set(team.map(|t| t.to_string())),
        name: name.to_owned(),
        color: "#4f46e5".to_owned(),
        parent_id: group.map(|p| p.to_string()),
        ..LabelInput::default()
    };
    let made = create_label(&g.w.pool, &g.w.owner.ctx(), g.w.workspace_id, &input)
        .await
        .expect("a label");
    serde_json::from_value(made["id"].clone()).expect("its id")
}

async fn group(g: &Given, name: &str) -> Uuid {
    let input = LabelInput {
        id: Uuid::now_v7().to_string(),
        team_id: Patch::Set(None),
        name: name.to_owned(),
        color: "#4f46e5".to_owned(),
        is_group: Some(true),
        ..LabelInput::default()
    };
    let made = create_label(&g.w.pool, &g.w.owner.ctx(), g.w.workspace_id, &input)
        .await
        .expect("a group");
    serde_json::from_value(made["id"].clone()).expect("its id")
}

/// An Engineering issue carrying `labels`.
async fn an_issue(g: &Given, labels: &[Uuid]) -> Uuid {
    let issue = g.w.an_issue(g.eng, "Labelled").await;
    for l in labels {
        sqlx::query(
            "insert into issue_label (id, workspace_id, issue_id, label_id) values ($1, $2, $3, $4)",
        )
        .bind(Uuid::now_v7())
        .bind(g.w.workspace_id)
        .bind(issue)
        .bind(l)
        .execute(&g.w.pool)
        .await
        .expect("labelled");
    }
    issue
}

async fn labels_of(w: &World, issue: Uuid) -> Vec<Uuid> {
    sqlx::query_scalar("select label_id from issue_label where issue_id = $1 order by label_id")
        .bind(issue)
        .fetch_all(&w.pool)
        .await
        .expect("the issue's labels")
}

async fn archived(w: &World, label: Uuid) -> bool {
    sqlx::query_scalar("select archived_at is not null from label where id = $1")
        .bind(label)
        .fetch_one(&w.pool)
        .await
        .expect("the label")
}

async fn archive(g: &Given, by: &Person, label: Uuid, on: bool) -> Result<(), CommandError> {
    let input = LabelArchiveInput { archived: on };
    archive_label(&g.w.pool, &by.ctx(), g.w.workspace_id, label, &input).await
}

async fn merge(
    g: &Given,
    by: &Person,
    target: Uuid,
    sources: &[Uuid],
) -> Result<LabelsMerged, CommandError> {
    let input = LabelMergeInput {
        source_ids: sources.iter().map(Uuid::to_string).collect(),
    };
    merge_labels(&g.w.pool, &by.ctx(), g.w.workspace_id, target, &input).await
}

async fn convert(g: &Given, label: Uuid) -> Result<Value, CommandError> {
    convert_label_to_group(&g.w.pool, &g.w.owner.ctx(), g.w.workspace_id, label).await
}

fn refusal<T>(result: &Result<T, CommandError>) -> (&str, Option<&str>) {
    match result {
        Err(CommandError::Refused { message, field, .. }) => (message, field.as_deref()),
        _ => panic!("not a refusal"),
    }
}

mod archiving {
    use super::*;

    #[tokio::test]
    async fn marks_the_label_archived_and_syncs_when() {
        let Some(g) = a_workspace().await else {
            return;
        };
        let bug = label(&g, "Bug", None, None).await;
        let head = g.w.sync_head().await;
        let owner = g.w.owner.clone();
        archive(&g, &owner, bug, true).await.expect("archived");
        assert!(archived(&g.w, bug).await);
        let synced = g.w.synced_since(head).await;
        assert_eq!(synced.len(), 1);
        assert!(synced[0].data.as_ref().expect("data")["archivedAt"].is_string());
        done(g).await;
    }

    #[tokio::test]
    async fn keeps_an_archived_label_on_the_issues_that_have_it() {
        let Some(g) = a_workspace().await else {
            return;
        };
        let crash = label(&g, "Crash", None, None).await;
        let kept = an_issue(&g, &[crash]).await;
        let owner = g.w.owner.clone();
        archive(&g, &owner, crash, true).await.expect("archived");
        assert_eq!(labels_of(&g.w, kept).await, [crash]);
        done(g).await;
    }

    #[tokio::test]
    async fn archives_a_group_together_with_its_labels() {
        let Some(g) = a_workspace().await else {
            return;
        };
        let area = group(&g, "Area").await;
        let front = label(&g, "Frontend", None, Some(area)).await;
        let back = label(&g, "Backend", None, Some(area)).await;
        let owner = g.w.owner.clone();
        archive(&g, &owner, area, true).await.expect("archived");
        for id in [area, front, back] {
            assert!(archived(&g.w, id).await);
        }
        done(g).await;
    }

    #[tokio::test]
    async fn brings_back_the_group_of_a_restored_label_but_not_its_siblings() {
        let Some(g) = a_workspace().await else {
            return;
        };
        let surface = group(&g, "Surface").await;
        let web = label(&g, "Web", None, Some(surface)).await;
        let mobile = label(&g, "Mobile", None, Some(surface)).await;
        let owner = g.w.owner.clone();
        archive(&g, &owner, surface, true).await.expect("archived");
        archive(&g, &owner, web, false).await.expect("restored");
        assert!(!archived(&g.w, web).await);
        assert!(!archived(&g.w, surface).await);
        assert!(archived(&g.w, mobile).await);
        done(g).await;
    }

    #[tokio::test]
    async fn changes_nothing_for_a_label_already_archived() {
        let Some(g) = a_workspace().await else {
            return;
        };
        let bug = label(&g, "Bug", None, None).await;
        let owner = g.w.owner.clone();
        archive(&g, &owner, bug, true).await.expect("archived");
        let head = g.w.sync_head().await;
        archive(&g, &owner, bug, true).await.expect("again");
        assert_eq!(g.w.synced_since(head).await, Vec::<Synced>::new());
        done(g).await;
    }

    #[tokio::test]
    async fn refuses_a_member_archiving_a_workspace_label() {
        let Some(g) = a_workspace().await else {
            return;
        };
        let bug = label(&g, "Bug", None, None).await;
        let mate = g.mate.clone();
        assert_eq!(outcome(&archive(&g, &mate, bug, true).await), "forbidden");
        done(g).await;
    }
}

mod merging {
    use super::*;

    #[tokio::test]
    async fn moves_the_sources_issues_to_the_target_once_each_and_deletes_the_sources() {
        let Some(g) = a_workspace().await else {
            return;
        };
        let target = label(&g, "Defect", None, None).await;
        let report = label(&g, "Bug report", None, None).await;
        let fix = label(&g, "Bugfix", Some(g.eng), None).await;
        let both = an_issue(&g, &[target, report]).await;
        let two = an_issue(&g, &[report, fix]).await;
        let none = an_issue(&g, &[]).await;
        let owner = g.w.owner.clone();
        // The target in its own source list is ignored.
        let result = merge(&g, &owner, target, &[report, fix, target])
            .await
            .expect("merged");
        assert_eq!(
            result,
            LabelsMerged {
                merged: 2,
                issues_relabelled: 2
            }
        );
        assert_eq!(labels_of(&g.w, both).await, [target]);
        assert_eq!(labels_of(&g.w, two).await, [target]);
        assert_eq!(labels_of(&g.w, none).await, Vec::<Uuid>::new());
        let left: i64 = sqlx::query_scalar("select count(*) from label where id = any($1)")
            .bind([report, fix])
            .fetch_one(&g.w.pool)
            .await
            .expect("the sources");
        assert_eq!(left, 0);
        done(g).await;
    }

    #[tokio::test]
    async fn syncs_the_relabelled_issues_to_their_team_and_the_deleted_labels_to_their_scope() {
        let Some(g) = a_workspace().await else {
            return;
        };
        let target = label(&g, "Defect", None, None).await;
        let fix = label(&g, "Bugfix", Some(g.eng), None).await;
        an_issue(&g, &[fix]).await;
        let head = g.w.sync_head().await;
        let owner = g.w.owner.clone();
        merge(&g, &owner, target, &[fix]).await.expect("merged");
        let synced: Vec<(String, String, Vec<String>)> =
            g.w.synced_since(head)
                .await
                .into_iter()
                .map(|s| (s.model, s.action, s.groups))
                .collect();
        let team = vec![format!("team:{}", g.eng)];
        assert_eq!(
            synced,
            [
                ("issue_label".to_owned(), "D".to_owned(), team.clone()),
                ("issue_label".to_owned(), "I".to_owned(), team.clone()),
                ("label".to_owned(), "D".to_owned(), team),
            ]
        );
        done(g).await;
    }

    #[tokio::test]
    async fn refuses_merging_one_teams_label_into_anothers() {
        let Some(g) = a_workspace().await else {
            return;
        };
        let eng_only = label(&g, "Eng only", Some(g.eng), None).await;
        let design_only = label(&g, "Design only", Some(g.design), None).await;
        let owner = g.w.owner.clone();
        assert_eq!(
            refusal(&merge(&g, &owner, eng_only, &[design_only]).await),
            (
                "Merge into a workspace label or a label of the same team",
                Some("sourceIds")
            )
        );
        done(g).await;
    }

    #[tokio::test]
    async fn refuses_merging_into_a_group() {
        let Some(g) = a_workspace().await else {
            return;
        };
        let eng_label = label(&g, "Into a group", Some(g.eng), None).await;
        let kind = group(&g, "Kind").await;
        let owner = g.w.owner.clone();
        assert_eq!(
            refusal(&merge(&g, &owner, kind, &[eng_label]).await).0,
            "Label groups can't be merged"
        );
        done(g).await;
    }

    #[tokio::test]
    async fn refuses_merging_into_an_archived_label() {
        let Some(g) = a_workspace().await else {
            return;
        };
        let old = label(&g, "Old", None, None).await;
        let new = label(&g, "New", None, None).await;
        let owner = g.w.owner.clone();
        archive(&g, &owner, old, true).await.expect("archived");
        assert_eq!(
            refusal(&merge(&g, &owner, old, &[new]).await),
            ("Unarchive \"Old\" before merging into it", None)
        );
        done(g).await;
    }

    #[tokio::test]
    async fn refuses_a_merge_that_would_give_an_issue_two_labels_of_one_group() {
        let Some(g) = a_workspace().await else {
            return;
        };
        let priority = group(&g, "Priority").await;
        let high = label(&g, "High", None, Some(priority)).await;
        let low = label(&g, "Low", None, Some(priority)).await;
        let urgent = label(&g, "Urgent", None, None).await;
        an_issue(&g, &[low, urgent]).await;
        let owner = g.w.owner.clone();
        let merging = merge(&g, &owner, high, &[urgent]).await;
        assert_eq!(outcome(&merging), "conflict");
        assert_eq!(
            refusal(&merging).0,
            "Some issues already have another label from \"High\"'s group"
        );
        done(g).await;
    }

    #[tokio::test]
    async fn refuses_a_member_merging_workspace_labels() {
        let Some(g) = a_workspace().await else {
            return;
        };
        let a = label(&g, "A", None, None).await;
        let b = label(&g, "B", None, None).await;
        let mate = g.mate.clone();
        assert_eq!(outcome(&merge(&g, &mate, a, &[b]).await), "forbidden");
        done(g).await;
    }

    #[tokio::test]
    async fn needs_at_least_one_other_label_that_exists() {
        let Some(g) = a_workspace().await else {
            return;
        };
        let a = label(&g, "A", None, None).await;
        let owner = g.w.owner.clone();
        assert_eq!(
            refusal(&merge(&g, &owner, a, &[]).await),
            ("Pick labels to merge", Some("sourceIds"))
        );
        assert_eq!(
            refusal(&merge(&g, &owner, a, &[a]).await),
            ("Pick at least one other label to merge", Some("sourceIds"))
        );
        let missing = merge(&g, &owner, a, &[Uuid::now_v7()]).await;
        assert_eq!(refusal(&missing), ("Label not found", None));
        done(g).await;
    }
}

mod converting_to_a_group {
    use super::*;

    #[tokio::test]
    async fn turns_an_unused_label_into_a_group() {
        let Some(g) = a_workspace().await else {
            return;
        };
        let platform = label(&g, "Platform", None, None).await;
        let head = g.w.sync_head().await;
        let converted = convert(&g, platform).await.expect("converted");
        assert_eq!(converted["isGroup"], json!(true));
        let synced = g.w.synced_since(head).await;
        assert_eq!(synced[0].data, Some(json!({ "isGroup": true })));
        done(g).await;
    }

    #[tokio::test]
    async fn refuses_a_label_that_is_on_issues() {
        let Some(g) = a_workspace().await else {
            return;
        };
        let ops = label(&g, "Ops", None, None).await;
        an_issue(&g, &[ops]).await;
        assert_eq!(
            refusal(&convert(&g, ops).await),
            (
                "\"Ops\" is on 1 issue. Merge it into another label first, or remove it from them.",
                None
            )
        );
        done(g).await;
    }

    #[tokio::test]
    async fn refuses_a_label_that_sits_in_a_group_or_is_archived() {
        let Some(g) = a_workspace().await else {
            return;
        };
        let tier = group(&g, "Tier").await;
        let child = label(&g, "Child", None, Some(tier)).await;
        assert_eq!(
            refusal(&convert(&g, child).await).0,
            "Move the label out of its group first"
        );
        let old = label(&g, "Old", None, None).await;
        let owner = g.w.owner.clone();
        archive(&g, &owner, old, true).await.expect("archived");
        assert_eq!(
            refusal(&convert(&g, old).await).0,
            "Unarchive the label first"
        );
        done(g).await;
    }
}
