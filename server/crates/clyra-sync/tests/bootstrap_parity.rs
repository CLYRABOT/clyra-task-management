//! Rust sends what Node sends (plan 09 R2.1): one workspace built by the real Node commands
//! (`packages/sync/scripts/bootstrap-fixture.ts`), and for each person the Rust bootstrap and
//! batches must equal the Node ones, line for line. Row order within a model isn't part of the
//! contract (clients key rows by id), so each model's lines are compared as a sorted list.
//!
//! Needs `DATABASE_URL` (skipped without) and `node` on the PATH.

use std::collections::BTreeMap;

use clyra_commands::{SignIn, Who, load_actor};
use clyra_db::migrate;
use clyra_sync::{Batch, Scope, batch, bootstrap};
use clyra_testing::FreshDatabase;
use serde_json::Value;
use uuid::Uuid;

/// Lines grouped by model, each model's rows sorted; the meta line with its groups sorted.
fn normalized(lines: &[Value]) -> BTreeMap<String, Vec<String>> {
    let mut by_model: BTreeMap<String, Vec<String>> = BTreeMap::new();
    for line in lines {
        if let Some(meta) = line.get("meta") {
            let mut meta = meta.clone();
            if let Some(groups) = meta.get_mut("groups").and_then(Value::as_array_mut) {
                groups.sort_by_key(ToString::to_string);
            }
            by_model
                .entry("meta".into())
                .or_default()
                .push(meta.to_string());
        } else {
            let model = line["m"].as_str().expect("a model name").to_owned();
            by_model
                .entry(model)
                .or_default()
                .push(line["d"].to_string());
        }
    }
    for rows in by_model.values_mut() {
        rows.sort();
    }
    by_model
}

fn uuid(v: &Value) -> Uuid {
    v.as_str()
        .and_then(|s| Uuid::parse_str(s).ok())
        .expect("a uuid")
}

async fn rust_bootstrap(
    pool: &sqlx::PgPool,
    ws: Uuid,
    who: Uuid,
    teams: Option<Vec<Uuid>>,
) -> Vec<Value> {
    let mut chunks = bootstrap(pool, ws, who, &SignIn::Unchecked, Scope { teams })
        .await
        .expect("bootstrap starts");
    let mut body = Vec::new();
    while let Some(chunk) = chunks.recv().await {
        body.extend_from_slice(&chunk.expect("no failure mid-stream"));
    }
    let text = String::from_utf8(body).expect("utf-8");
    assert!(text.ends_with('\n'), "every line ends with a newline");
    text.lines()
        .map(|l| serde_json::from_str(l).expect("each line is JSON"))
        .collect()
}

#[tokio::test]
async fn sends_each_person_what_the_node_server_sends() {
    let Some(db) = FreshDatabase::create().await else {
        return;
    };
    migrate(&db.url).await.expect("migrates");
    let script = concat!(
        env!("CARGO_MANIFEST_DIR"),
        "/../../../packages/sync/scripts/bootstrap-fixture.ts"
    );
    let Ok(out) = std::process::Command::new("node")
        .arg(script)
        .env("DATABASE_URL", &db.url)
        .output()
    else {
        eprintln!("node is not on the PATH: skipping the parity case");
        db.drop_now().await;
        return;
    };
    assert!(
        out.status.success(),
        "fixture: {}",
        String::from_utf8_lossy(&out.stderr)
    );
    let fixture: Value = serde_json::from_slice(&out.stdout).expect("fixture JSON");
    let ws = uuid(&fixture["workspaceId"]);
    let pool = clyra_db::connect(&db.url, 2).expect("pool");

    let cases = fixture["cases"].as_array().expect("cases");
    assert!(
        cases.len() >= 5,
        "the fixture covers owner, member, guest and partial cases"
    );
    for case in cases {
        let name = case["name"].as_str().unwrap_or("?");
        let teams = case
            .get("teams")
            .and_then(Value::as_array)
            .map(|t| t.iter().map(uuid).collect());
        let rust = rust_bootstrap(&pool, ws, uuid(&case["who"]), teams).await;
        let node = case["lines"].as_array().expect("lines");
        assert!(
            rust.last().and_then(|l| l.get("meta")).is_some(),
            "{name}: the meta line comes last"
        );
        let (rust, node) = (normalized(&rust), normalized(node));
        assert_eq!(
            rust.keys().collect::<Vec<_>>(),
            node.keys().collect::<Vec<_>>(),
            "{name}: the same models"
        );
        for (model, rows) in &node {
            assert_eq!(&rust[model], rows, "{name}: {model} rows differ");
        }
    }

    for entry in fixture["batches"].as_array().expect("batches") {
        let q = &entry["query"];
        let what = match q["model"].as_str() {
            Some("issue_history") => Batch::IssueHistory(uuid(&q["issueId"])),
            Some("project_history") => Batch::ProjectHistory(uuid(&q["projectId"])),
            Some("closed_issues") => Batch::ClosedIssues(uuid(&q["teamId"])),
            other => panic!("unknown batch {other:?}"),
        };
        let mut conn = pool.acquire().await.expect("connection");
        let actor = load_actor(&mut conn, ws, &Who::principal(uuid(&entry["who"])))
            .await
            .expect("a member");
        let rust: Vec<Value> = batch(&mut conn, &actor, what)
            .await
            .expect("batch")
            .iter()
            .map(|l| serde_json::from_str(l).expect("JSON"))
            .collect();
        // History order is part of the contract (oldest first); closed issues are a set.
        let node = entry["lines"].as_array().expect("lines");
        if matches!(what, Batch::ClosedIssues(_)) {
            assert_eq!(normalized(&rust), normalized(node), "{what:?}");
        } else {
            assert_eq!(&rust, node, "{what:?}");
        }
    }
    pool.close().await;
    db.drop_now().await;
}
