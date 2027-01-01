//! Domain events (`emit` in `packages/commands`): what happened, for side effects the worker runs
//! later (notifications, webhooks, integrations). Payloads carry ids and the facts a consumer
//! needs to decide whether to act; consumers load anything else fresh, since it may have changed.

use std::collections::BTreeMap;

use serde::Serialize;
use serde_json::{Value, json};
use sqlx::PgConnection;
use uuid::Uuid;

use crate::CommandError;

/// A field's value before and after a change, as issue history records it.
#[derive(Debug, Clone, PartialEq, Serialize)]
pub struct Change {
    pub from: Value,
    pub to: Value,
}

/// An event, serialized as `{"topic": …, "payload": {…}}` with the payload keys the Node worker
/// reads.
#[derive(Debug, Clone, PartialEq, Serialize)]
#[serde(tag = "topic", content = "payload")]
pub enum DomainEvent {
    #[serde(rename = "issue.created", rename_all = "camelCase")]
    IssueCreated {
        issue_id: Uuid,
        team_id: Uuid,
        assignee_id: Option<Uuid>,
        parent_id: Option<Uuid>,
    },
    #[serde(rename = "issue.updated", rename_all = "camelCase")]
    IssueUpdated {
        issue_id: Uuid,
        team_id: Uuid,
        /// Fields that changed, with old and new values (the shape of issue history).
        changes: BTreeMap<String, Change>,
    },
    #[serde(rename = "issue.deleted", rename_all = "camelCase")]
    IssueDeleted { issue_id: Uuid, team_id: Uuid },
    #[serde(rename = "comment.created", rename_all = "camelCase")]
    CommentCreated {
        comment_id: Uuid,
        /// Exactly one of `issue_id` and `document_id` is set (DOC17).
        issue_id: Option<Uuid>,
        #[serde(skip_serializing_if = "Option::is_none")]
        document_id: Option<Uuid>,
        team_id: Option<Uuid>,
        parent_id: Option<Uuid>,
        /// Mentioned members who can see the issue, without the author.
        mentioned_user_ids: Vec<Uuid>,
    },
    /// A comment's text changed; only members newly mentioned by the edit are listed.
    #[serde(rename = "comment.updated", rename_all = "camelCase")]
    CommentUpdated {
        comment_id: Uuid,
        issue_id: Option<Uuid>,
        #[serde(skip_serializing_if = "Option::is_none")]
        document_id: Option<Uuid>,
        team_id: Option<Uuid>,
        mentioned_user_ids: Vec<Uuid>,
    },
    #[serde(rename = "project.created", rename_all = "camelCase")]
    ProjectCreated {
        project_id: Uuid,
        team_ids: Vec<Uuid>,
        lead_id: Option<Uuid>,
    },
    #[serde(rename = "project.updated", rename_all = "camelCase")]
    ProjectUpdated {
        project_id: Uuid,
        team_ids: Vec<Uuid>,
        fields: Vec<String>,
    },
    #[serde(rename = "project.deleted", rename_all = "camelCase")]
    ProjectDeleted {
        project_id: Uuid,
        team_ids: Vec<Uuid>,
    },
    #[serde(rename = "team.visibility_changed", rename_all = "camelCase")]
    TeamVisibilityChanged { team_id: Uuid, private: bool },
    #[serde(rename = "team.issues_move_requested", rename_all = "camelCase")]
    TeamIssuesMoveRequested { move_id: Uuid },
    #[serde(rename = "project_update.created", rename_all = "camelCase")]
    ProjectUpdateCreated {
        update_id: Uuid,
        project_id: Uuid,
        health: String,
    },
    #[serde(rename = "initiative_update.created", rename_all = "camelCase")]
    InitiativeUpdateCreated {
        update_id: Uuid,
        initiative_id: Uuid,
        health: String,
    },
    /// A collaborative document was saved; its markdown copy needs refreshing. `name` says
    /// which (`issue:<id>:description`, `project:<id>:description`).
    #[serde(rename = "richdoc.saved", rename_all = "camelCase")]
    RichDocSaved {
        name: String,
        #[serde(skip_serializing_if = "Option::is_none")]
        issue_id: Option<Uuid>,
        #[serde(skip_serializing_if = "Option::is_none")]
        document_id: Option<Uuid>,
        #[serde(skip_serializing_if = "Option::is_none")]
        mentioned_user_ids: Option<Vec<Uuid>>,
    },
    /// Someone was added to a document tree (DOC13: they're told).
    #[serde(rename = "document.shared", rename_all = "camelCase")]
    DocumentShared {
        document_id: Uuid,
        principal_id: Uuid,
    },
    /// A document page changed significantly since its subscribers were last told.
    #[serde(rename = "document.changed", rename_all = "camelCase")]
    DocumentChanged { document_id: Uuid },
}

/// Records events in the command's transaction, so they exist exactly when the change commits.
/// The `outbox` NOTIFY wakes the relay at commit; it also polls, so a missed one only adds delay.
pub async fn emit(
    conn: &mut PgConnection,
    workspace_id: Uuid,
    actor_id: Option<Uuid>,
    events: &[DomainEvent],
) -> Result<(), CommandError> {
    if events.is_empty() {
        return Ok(());
    }
    let rows: Vec<Value> = events
        .iter()
        .map(|e| {
            let mut row = serde_json::to_value(e)?;
            row["id"] = json!(Uuid::now_v7());
            Ok(row)
        })
        .collect::<Result<_, serde_json::Error>>()
        .map_err(|e| CommandError::Database(sqlx::Error::Encode(Box::new(e))))?;
    sqlx::query(
        "insert into outbox (id, workspace_id, topic, actor_id, payload)
         select x.id, $1, x.topic, $2, x.payload
           from jsonb_to_recordset($3) as x(id uuid, topic text, payload jsonb)",
    )
    .bind(workspace_id)
    .bind(actor_id)
    .bind(Value::Array(rows))
    .execute(&mut *conn)
    .await?;
    sqlx::query("select pg_notify('outbox', '')")
        .execute(&mut *conn)
        .await?;
    Ok(())
}
