//! A workspace to state business cases in (`aWorld()` in the TypeScript kit): an owner, people in
//! named roles, teams with their settings, issues, and what was synced.
//!
//! Workspaces and teams are made by the real commands, so a case sees exactly what a person
//! would. People join directly, as in the TypeScript kit: accepting an invitation would also
//! put them on every public team, which most cases don't want. Issues are written directly,
//! shaped as the Node commands write them, until issues are ported (R3.3).
//!
//! Every helper panics when the database refuses: a setup problem, which should fail the test.
#![expect(
    clippy::missing_panics_doc,
    reason = "a test kit fails the test on a setup error"
)]

use clyra_commands::{
    CommandContext, CreateTeamInput, SubAccessInput, UpdateTeamInput, Who, WorkspaceInput,
    create_team, create_workspace, set_team_sub_access, update_team,
};
use clyra_domain::{Role, TeamMemberRole, TeamPermission};
use serde_json::Value;
use sqlx::PgPool;
use uuid::Uuid;

/// Someone who can act.
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct Person {
    pub id: Uuid,
    pub name: String,
    pub email: String,
}

impl Person {
    /// This person acting without a session (the way jobs and internal calls act).
    pub fn who(&self) -> Who {
        Who::principal(self.id)
    }

    /// This person signed in with a session recorded as `method` (`email`, `google`…).
    pub fn signed_in_with(&self, method: &str) -> Who {
        Who::session(self.id, Some(method.to_owned()))
    }

    /// A command run by this person, as [`Person::who`].
    pub fn ctx(&self) -> CommandContext {
        CommandContext::new(self.who())
    }
}

/// How a team is set up. The default is a public top-level team whose settings are open to
/// members, as a new team is.
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct TeamSetup {
    pub private: bool,
    pub parent_id: Option<Uuid>,
    /// A private sub-team its parent's members may see (T21).
    pub restricted_sub_team: bool,
    pub member_manage: TeamPermission,
    pub settings_manage: TeamPermission,
}

impl Default for TeamSetup {
    fn default() -> Self {
        Self {
            private: false,
            parent_id: None,
            restricted_sub_team: false,
            member_manage: TeamPermission::Members,
            settings_manage: TeamPermission::Members,
        }
    }
}

/// One row of the sync log, as a test reads it back.
#[derive(Debug, Clone, PartialEq)]
pub struct Synced {
    pub sync_id: i64,
    pub model: String,
    pub model_id: Uuid,
    pub action: String,
    pub groups: Vec<String>,
    pub data: Option<Value>,
    pub actor_id: Option<Uuid>,
    pub client_tx_id: Option<Uuid>,
}

/// A fresh workspace owned by its first person. Every world has a unique tag, so worlds can
/// share a database.
#[derive(Debug, Clone)]
pub struct World {
    pub pool: PgPool,
    pub workspace_id: Uuid,
    pub owner: Person,
    tag: String,
}

/// A new workspace called `name`, created by "Owner".
pub async fn a_world(pool: &PgPool, name: &str) -> World {
    let tag = Uuid::now_v7().simple().to_string()[20..].to_owned();
    let owner = person(pool, "Owner", &tag).await;
    let input = WorkspaceInput {
        name: name.to_owned(),
        url_key: format!("t-{tag}"),
        logo_url: None,
    };
    let workspace = create_workspace(pool, &owner.ctx(), &input)
        .await
        .expect("a workspace");
    World {
        pool: pool.clone(),
        workspace_id: workspace.id,
        owner,
        tag,
    }
}

async fn person(pool: &PgPool, name: &str, tag: &str) -> Person {
    let id = Uuid::now_v7();
    let email = format!(
        "{}.{tag}.{}@example.com",
        name.to_lowercase()
            .replace(|c: char| !c.is_alphanumeric(), "."),
        &id.simple().to_string()[26..]
    );
    sqlx::query(
        r#"insert into "user" (id, name, username, email, email_verified) values ($1, $2, $3, $4, true)"#,
    )
    .bind(id)
    .bind(name)
    .bind(id.to_string())
    .bind(&email)
    .execute(pool)
    .await
    .expect("a user");
    sqlx::query("insert into principal (id, kind) values ($1, 'user')")
        .bind(id)
        .execute(pool)
        .await
        .expect("a principal");
    Person {
        id,
        name: name.to_owned(),
        email,
    }
}

impl World {
    /// Someone signed up who belongs to no workspace.
    pub async fn an_outsider(&self, name: &str) -> Person {
        person(&self.pool, name, &self.tag).await
    }

    /// Someone who joined this workspace with `role`.
    pub async fn a_person(&self, name: &str, role: Role) -> Person {
        let p = self.an_outsider(name).await;
        self.join(&p, role).await;
        p
    }

    async fn join(&self, p: &Person, role: Role) {
        sqlx::query(
            "insert into member (id, workspace_id, principal_id, role) values ($1, $2, $3, $4::member_role)",
        )
        .bind(Uuid::now_v7())
        .bind(self.workspace_id)
        .bind(p.id)
        .bind(role.as_str())
        .execute(&self.pool)
        .await
        .expect("a member");
    }

    /// Suspends a member: they are treated as an outsider until unsuspended.
    pub async fn suspend(&self, p: &Person) {
        sqlx::query(
            "update member set status = 'suspended', suspended_at = now()
              where workspace_id = $1 and principal_id = $2",
        )
        .bind(self.workspace_id)
        .bind(p.id)
        .execute(&self.pool)
        .await
        .expect("suspended");
    }

    /// Restricts how people may sign in to this workspace.
    pub async fn allow_only(&self, methods: &[&str], admins_bypass: bool) {
        let security = serde_json::json!({
            "allowedLoginMethods": methods,
            "adminsBypassLoginRestriction": admins_bypass,
        });
        sqlx::query("update workspace set security = $2 where id = $1")
            .bind(self.workspace_id)
            .bind(security)
            .execute(&self.pool)
            .await
            .expect("security settings");
    }

    /// A public team the owner created (so owns), with the default workflow.
    pub async fn a_team(&self, name: &str, key: &str) -> Uuid {
        self.a_team_with(name, key, &TeamSetup::default()).await
    }

    /// A public team `by` created (so owns).
    pub async fn a_team_by(&self, name: &str, key: &str, by: &Person) -> Uuid {
        self.team(name, key, &TeamSetup::default(), by).await
    }

    /// A team the owner created as `setup` says.
    pub async fn a_team_with(&self, name: &str, key: &str, setup: &TeamSetup) -> Uuid {
        self.team(name, key, setup, &self.owner).await
    }

    async fn team(&self, name: &str, key: &str, setup: &TeamSetup, by: &Person) -> Uuid {
        let input = CreateTeamInput {
            name: name.to_owned(),
            key: key.to_owned(),
            private: Some(setup.private),
            parent_id: setup.parent_id,
            ..CreateTeamInput::default()
        };
        let team = create_team(&self.pool, &by.ctx(), self.workspace_id, &input)
            .await
            .expect("a team");
        let id: Uuid = serde_json::from_value(team["id"].clone()).expect("the team's id");
        let rules = UpdateTeamInput {
            member_manage: Some(setup.member_manage.as_str().to_owned()),
            settings_manage: Some(setup.settings_manage.as_str().to_owned()),
            ..UpdateTeamInput::default()
        };
        update_team(&self.pool, &by.ctx(), self.workspace_id, id, &rules)
            .await
            .expect("the team's rules");
        if setup.restricted_sub_team {
            let access = SubAccessInput {
                sub_access: "restricted".to_owned(),
            };
            set_team_sub_access(&self.pool, &by.ctx(), self.workspace_id, id, &access)
                .await
                .expect("a restricted sub-team");
        }
        id
    }

    /// Puts someone on a team with `role`.
    pub async fn add_to_team(&self, team: Uuid, p: &Person, role: TeamMemberRole) {
        sqlx::query(
            "insert into team_member (id, team_id, principal_id, workspace_id, role)
             values ($1, $2, $3, $4, $5::team_member_role)",
        )
        .bind(Uuid::now_v7())
        .bind(team)
        .bind(p.id)
        .bind(self.workspace_id)
        .bind(role.as_str())
        .execute(&self.pool)
        .await
        .expect("a team member");
    }

    /// Retires a team (T11): readable, frozen.
    pub async fn retire(&self, team: Uuid) {
        self.set_team(team, "retired_at = now()").await;
    }

    /// Deletes a team (T10): gone for everyone until restored.
    pub async fn delete_team(&self, team: Uuid) {
        self.set_team(team, "deleted_at = now()").await;
    }

    async fn set_team(&self, team: Uuid, set: &str) {
        sqlx::query(&format!("update team set {set} where id = $1"))
            .bind(team)
            .execute(&self.pool)
            .await
            .expect("team updated");
    }

    /// An issue in `team`, created by the owner, in the team's first state.
    pub async fn an_issue(&self, team: Uuid, title: &str) -> Uuid {
        let id = Uuid::now_v7();
        sqlx::query(
            "with n as (update team set issue_seq = issue_seq + 1 where id = $3 returning issue_seq)
             insert into issue (id, workspace_id, team_id, number, title, state_id, creator_id)
             select $1, $2, $3, n.issue_seq, $4,
                    (select id from workflow_state where team_id = $3 order by position limit 1), $5
               from n",
        )
        .bind(id)
        .bind(self.workspace_id)
        .bind(team)
        .bind(title)
        .bind(self.owner.id)
        .execute(&self.pool)
        .await
        .expect("an issue");
        id
    }

    /// The workspace's latest sync id: pass it to [`World::synced_since`] to see what a step
    /// synced.
    pub async fn sync_head(&self) -> i64 {
        sqlx::query_scalar("select last_sync_id from workspace where id = $1")
            .bind(self.workspace_id)
            .fetch_one(&self.pool)
            .await
            .expect("the workspace")
    }

    /// Sync actions written after `head`, in order.
    pub async fn synced_since(&self, head: i64) -> Vec<Synced> {
        type Row = (
            i64,
            String,
            Uuid,
            String,
            Vec<String>,
            Option<Value>,
            Option<Uuid>,
            Option<Uuid>,
        );
        let rows: Vec<Row> = sqlx::query_as(
            "select sync_id, model, model_id, action::text, sync_groups, data, actor_id, client_tx_id
               from sync_action where workspace_id = $1 and sync_id > $2 order by sync_id",
        )
        .bind(self.workspace_id)
        .bind(head)
        .fetch_all(&self.pool)
        .await
        .expect("the sync log");
        rows.into_iter()
            .map(
                |(sync_id, model, model_id, action, groups, data, actor_id, client_tx_id)| Synced {
                    sync_id,
                    model,
                    model_id,
                    action,
                    groups,
                    data,
                    actor_id,
                    client_tx_id,
                },
            )
            .collect()
    }

    /// The domain events recorded for this workspace, oldest first: `(topic, payload)`.
    pub async fn events(&self) -> Vec<(String, Value)> {
        sqlx::query_as("select topic, payload from outbox where workspace_id = $1 order by id")
            .bind(self.workspace_id)
            .fetch_all(&self.pool)
            .await
            .expect("the outbox")
    }
}
