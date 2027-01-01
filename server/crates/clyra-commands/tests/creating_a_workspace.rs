//! Creating a workspace: its URL, its first member, and what syncs. Needs `DATABASE_URL`.

use clyra_commands::{
    CommandError, WorkspaceInput, check_url_key, create_workspace, groups, load_actor,
};
use clyra_domain::Role;
use clyra_testing::{FreshDatabase, World, a_world, outcome};

async fn a_workspace() -> Option<(FreshDatabase, World)> {
    let db = FreshDatabase::migrated().await?;
    let world = a_world(&db.pool(4), "Acme").await;
    Some((db, world))
}

async fn done(db: FreshDatabase, w: World) {
    w.pool.close().await;
    db.drop_now().await;
}

fn refusal<T>(result: &Result<T, CommandError>) -> (&str, Option<&str>) {
    match result {
        Err(CommandError::Refused { message, field, .. }) => (message, field.as_deref()),
        _ => panic!("not a refusal"),
    }
}

fn input(name: &str, url_key: &str) -> WorkspaceInput {
    WorkspaceInput {
        name: name.to_owned(),
        url_key: url_key.to_owned(),
        logo_url: None,
    }
}

#[tokio::test]
async fn makes_its_creator_the_owner_and_first_member() {
    let Some((db, w)) = a_workspace().await else {
        return;
    };
    let ada = w.an_outsider("Ada").await;
    let created = create_workspace(&w.pool, &ada.ctx(), &input(" Ada's Lab ", "Adas-Lab"))
        .await
        .expect("created");
    assert_eq!(created.name, "Ada's Lab");
    assert_eq!(created.url_key, "adas-lab");
    let mut conn = w.pool.acquire().await.expect("a connection");
    let actor = load_actor(&mut conn, created.id, &ada.who())
        .await
        .expect("a member");
    assert_eq!(actor.role, Role::Owner);
    drop(conn);
    done(db, w).await;
}

#[tokio::test]
async fn syncs_the_workspace_and_its_owner_to_everyone_in_it() {
    let Some((db, w)) = a_workspace().await else {
        return;
    };
    // The world's own workspace was made by the command: its log starts with these two.
    let synced = w.synced_since(0).await;
    let rows: Vec<(&str, &str)> = synced
        .iter()
        .map(|s| (s.model.as_str(), s.action.as_str()))
        .collect();
    assert_eq!(rows, [("workspace", "I"), ("user", "I")]);
    assert!(
        synced
            .iter()
            .all(|s| s.groups == [groups::workspace(w.workspace_id)])
    );
    let owner = synced[1].data.as_ref().expect("the owner");
    assert_eq!(owner["role"], "owner");
    assert_eq!(owner["name"], "Owner");
    done(db, w).await;
}

#[tokio::test]
async fn refuses_a_url_another_workspace_has() {
    let Some((db, w)) = a_workspace().await else {
        return;
    };
    let ada = w.an_outsider("Ada").await;
    create_workspace(&w.pool, &ada.ctx(), &input("Lab", "lab"))
        .await
        .expect("the first");
    let again = create_workspace(&w.pool, &ada.ctx(), &input("Lab two", "LAB")).await;
    assert_eq!(outcome(&again), "conflict");
    assert_eq!(
        refusal(&again),
        ("That URL is already taken", Some("urlKey"))
    );
    done(db, w).await;
}

#[tokio::test]
async fn refuses_a_reserved_url_or_a_short_name_naming_the_field() {
    let Some((db, w)) = a_workspace().await else {
        return;
    };
    let ada = w.an_outsider("Ada").await;
    let reserved = create_workspace(&w.pool, &ada.ctx(), &input("Lab", "settings")).await;
    assert_eq!(refusal(&reserved), ("This URL is reserved", Some("urlKey")));
    let short = create_workspace(&w.pool, &ada.ctx(), &input("L", "lab")).await;
    assert_eq!(refusal(&short), ("At least 2 characters", Some("name")));
    done(db, w).await;
}

#[tokio::test]
async fn says_a_free_url_is_available_as_it_will_be_stored() {
    let Some((db, w)) = a_workspace().await else {
        return;
    };
    let mut conn = w.pool.acquire().await.expect("a connection");
    let check = check_url_key(&mut conn, " Fresh-Start ")
        .await
        .expect("checked");
    assert!(check.available);
    assert_eq!(check.key.as_deref(), Some("fresh-start"));
    drop(conn);
    done(db, w).await;
}

#[tokio::test]
async fn suggests_the_next_free_numbered_url_when_one_is_taken() {
    let Some((db, w)) = a_workspace().await else {
        return;
    };
    let ada = w.an_outsider("Ada").await;
    for key in ["studio", "studio-2"] {
        create_workspace(&w.pool, &ada.ctx(), &input("Studio", key))
            .await
            .expect("created");
    }
    let mut conn = w.pool.acquire().await.expect("a connection");
    let check = check_url_key(&mut conn, "studio").await.expect("checked");
    assert!(!check.available);
    assert_eq!(check.reason.as_deref(), Some("Already taken"));
    assert_eq!(check.suggestion.as_deref(), Some("studio-3"));
    drop(conn);
    done(db, w).await;
}

#[tokio::test]
async fn explains_why_a_url_can_never_be_used() {
    let Some((db, w)) = a_workspace().await else {
        return;
    };
    let mut conn = w.pool.acquire().await.expect("a connection");
    let check = check_url_key(&mut conn, "a--b").await.expect("checked");
    assert!(!check.available);
    assert_eq!(
        check.reason.as_deref(),
        Some("Lowercase letters, numbers and single dashes only")
    );
    assert_eq!(check.suggestion, None);
    drop(conn);
    done(db, w).await;
}
