//! The model registry: synced models as JSON, built by Postgres, in the shapes of the `toSynced*`
//! mappers in `packages/commands/src/shared/models.ts`, so the browser can't tell which server
//! sent them. Bootstrap reads rows through it and commands write sync actions through it.
//!
//! A model is a list of fields. A plain field is the `camelCase` name of a `snake_case` column; `@`
//! marks a timestamp, sent as JavaScript's `toISOString()` sends it (UTC, milliseconds, `Z`);
//! `key=expr` is any other SQL expression over the row `t`.

use std::fmt::Write as _;

#[derive(Debug, Clone, Copy)]
pub struct Model {
    pub name: &'static str,
    fields: &'static [&'static str],
}

fn snake(camel: &str) -> String {
    let mut out = String::with_capacity(camel.len() + 4);
    for c in camel.chars() {
        if c.is_ascii_uppercase() {
            out.push('_');
            out.push(c.to_ascii_lowercase());
        } else {
            out.push(c);
        }
    }
    out
}

impl Model {
    /// `json_build_object(...)::text` over the row alias `t`.
    pub fn json(&self) -> String {
        let mut sql = String::from("json_build_object(");
        for (i, field) in self.fields.iter().enumerate() {
            if i > 0 {
                sql.push_str(", ");
            }
            if let Some(key) = field.strip_prefix('@') {
                let _ = write!(
                    sql,
                    "'{key}', to_char(t.{} at time zone 'UTC', 'YYYY-MM-DD\"T\"HH24:MI:SS.MS\"Z\"')",
                    snake(key)
                );
            } else if let Some((key, expr)) = field.split_once('=') {
                let _ = write!(sql, "'{key}', {expr}");
            } else {
                let _ = write!(sql, "'{field}', t.{}", snake(field));
            }
        }
        sql.push_str(")::text");
        sql
    }

    /// The same object as `jsonb`, which decodes into a `serde_json::Value` (for sync actions).
    pub fn value(&self) -> String {
        format!("({})::jsonb", self.json())
    }

    /// `select <json> from <from>`, where `from` names the table as `t` and filters it.
    pub fn select(&self, from: &str) -> String {
        format!("select {} from {from}", self.json())
    }
}

/// A timestamp as JavaScript's `toISOString()` writes it (UTC, milliseconds, `Z`).
pub fn iso(expr: &str) -> String {
    format!("to_char({expr} at time zone 'UTC', 'YYYY-MM-DD\"T\"HH24:MI:SS.MS\"Z\"')")
}

macro_rules! model {
    ($id:ident, $name:literal, [$($f:literal),* $(,)?]) => {
        pub const $id: Model = Model { name: $name, fields: &[$($f),*] };
    };
}

model!(
    TEAM,
    "team",
    [
        "id",
        "workspaceId",
        "name",
        "key",
        "previousKeys",
        "description",
        "icon",
        "color",
        "private",
        "timeZone",
        "cyclesEnabled",
        "cycleDurationWeeks",
        "cycleStartDay",
        "cycleCooldownWeeks",
        "cycleUpcomingCount",
        "cycleAutoAddStarted",
        "cycleAutoAddCompleted",
        "cycleRemoveToBacklog",
        "parentId",
        "subAccess",
        "inheritStates",
        "inheritEstimates",
        "autoCloseParent",
        "autoCloseChildren",
        "joinPolicy",
        "memberManage",
        "settingsManage",
        "docLinkSharing",
        "docLinkSharers",
        "@retiredAt",
        "@createdAt",
    ]
);
model!(
    TEAM_RESOURCE,
    "team_resource",
    [
        "id",
        "workspaceId",
        "teamId",
        "kind",
        "url",
        "title",
        "targetId",
        "sortOrder",
        "createdBy",
        "@createdAt",
    ]
);
model!(
    CYCLE,
    "cycle",
    [
        "id",
        "workspaceId",
        "teamId",
        "number",
        "name",
        "description",
        "startsOn",
        "endsOn",
        "@completedAt",
        "stats",
        "@createdAt",
        "@updatedAt",
    ]
);
model!(
    TEAM_MEMBER,
    "team_member",
    ["id", "workspaceId", "teamId", "principalId", "role"]
);
model!(
    WORKFLOW_STATE,
    "workflow_state",
    [
        "id",
        "workspaceId",
        "teamId",
        "name",
        "type",
        "color",
        "position",
    ]
);
model!(
    LABEL,
    "label",
    [
        "id",
        "workspaceId",
        "teamId",
        "name",
        "color",
        "description",
        "parentId",
        "isGroup",
        "@archivedAt",
        "@createdAt",
    ]
);
model!(
    ISSUE,
    "issue",
    [
        "id",
        "workspaceId",
        "teamId",
        "number",
        "title",
        "description",
        "stateId",
        "assigneeId",
        "creatorId",
        "priority",
        "estimate",
        "parentId",
        "dueDate",
        "projectId",
        "milestoneId",
        "cycleId",
        "sortOrder",
        "@startedAt",
        "@completedAt",
        "@canceledAt",
        "@slaStartedAt",
        "@slaBreachesAt",
        "@createdAt",
        "@updatedAt",
    ]
);
model!(
    ISSUE_REACTION,
    "issue_reaction",
    [
        "id",
        "workspaceId",
        "issueId",
        "userId",
        "emoji",
        "@createdAt",
    ]
);
model!(
    COMMENT,
    "comment",
    [
        "id",
        "workspaceId",
        "issueId",
        "documentId",
        "anchorText",
        "parentId",
        "userId",
        "body",
        "@createdAt",
        "@updatedAt",
        "@editedAt",
        "@resolvedAt",
        "resolvedById",
    ]
);
model!(
    COMMENT_REACTION,
    "comment_reaction",
    [
        "id",
        "workspaceId",
        "issueId",
        "documentId",
        "commentId",
        "userId",
        "emoji",
        "@createdAt",
    ]
);
// Link lists are sorted as JavaScript sorts strings (code units), which is collation "C".
model!(
    PROJECT,
    "project",
    [
        "id",
        "workspaceId",
        "name",
        "summary",
        "icon",
        "color",
        "status",
        "priority",
        "leadId",
        "creatorId",
        "teamIds=array(select x.team_id::text from project_team x where x.project_id = t.id order by x.team_id::text collate \"C\")",
        "memberIds=array(select x.user_id::text from project_member x where x.project_id = t.id order by x.user_id::text collate \"C\")",
        "labelIds=array(select x.label_id::text from project_label_link x where x.project_id = t.id order by x.label_id::text collate \"C\")",
        "startDate",
        "startDateResolution",
        "targetDate",
        "targetDateResolution",
        "sortOrder",
        "description",
        "@createdAt",
        "@updatedAt",
        "@startedAt",
        "@completedAt",
        "@canceledAt",
    ]
);
model!(
    PROJECT_MILESTONE,
    "project_milestone",
    [
        "id",
        "workspaceId",
        "projectId",
        "name",
        "description",
        "targetDate",
        "targetDateResolution",
        "sortOrder",
        "@createdAt",
        "@updatedAt",
    ]
);
model!(
    PROJECT_DEPENDENCY,
    "project_dependency",
    [
        "id",
        "workspaceId",
        "projectId",
        "blockedById",
        "@createdAt",
    ]
);
model!(
    PROJECT_LABEL,
    "project_label",
    [
        "id",
        "workspaceId",
        "name",
        "color",
        "description",
        "@createdAt",
    ]
);
model!(
    PROJECT_UPDATE,
    "project_update",
    [
        "id",
        "workspaceId",
        "projectId",
        "userId",
        "health",
        "body",
        "@createdAt",
        "@updatedAt",
        "@editedAt",
    ]
);
model!(
    PROJECT_UPDATE_REACTION,
    "project_update_reaction",
    [
        "id",
        "workspaceId",
        "projectId",
        "updateId",
        "userId",
        "emoji",
        "@createdAt",
    ]
);
model!(
    ISSUE_LABEL,
    "issue_label",
    ["id", "workspaceId", "issueId", "labelId"]
);
model!(
    ISSUE_RELATION,
    "issue_relation",
    ["id", "workspaceId", "issueId", "relatedIssueId", "type",]
);
// Over `member t left join "user" u`: a member whose user row is gone still shows, as Unknown.
model!(
    USER,
    "user",
    [
        "id=t.principal_id",
        "workspaceId=t.workspace_id",
        "name=coalesce(u.name, 'Unknown')",
        "displayName=split_part(coalesce(u.name, 'Unknown'), ' ', 1)",
        "image=u.image",
        "role=t.role",
        "timeZone=u.time_zone",
        "username=u.username",
        "status=coalesce(t.status::text, 'active')",
    ]
);
model!(
    INITIATIVE,
    "initiative",
    [
        "id",
        "workspaceId",
        "number",
        "name",
        "summary",
        "description",
        "icon",
        "color",
        "status",
        "priority",
        "ownerId",
        "creatorId",
        "labelIds=array(select x.label_id::text from initiative_label_link x where x.initiative_id = t.id and x.workspace_id = t.workspace_id order by x.label_id::text collate \"C\")",
        "targetDate",
        "targetDateResolution",
        "sortOrder",
        "@createdAt",
        "@updatedAt",
        "@startedAt",
        "@completedAt",
        "@canceledAt",
    ]
);
model!(
    INITIATIVE_PARENT,
    "initiative_parent",
    ["id", "workspaceId", "initiativeId", "parentId"]
);
model!(
    INITIATIVE_PROJECT,
    "initiative_project",
    ["id", "workspaceId", "initiativeId", "projectId",]
);
model!(
    INITIATIVE_UPDATE,
    "initiative_update",
    [
        "id",
        "workspaceId",
        "initiativeId",
        "userId",
        "health",
        "body",
        "@createdAt",
        "@updatedAt",
        "@editedAt",
    ]
);
model!(
    INITIATIVE_UPDATE_REACTION,
    "initiative_update_reaction",
    [
        "id",
        "workspaceId",
        "initiativeId",
        "updateId",
        "userId",
        "emoji",
        "@createdAt",
    ]
);
model!(
    FAVORITE,
    "favorite",
    [
        "id",
        "workspaceId",
        "userId",
        "folderId",
        "sortOrder",
        "kind",
        "issueId",
        "projectId",
        "initiativeId",
        "cycleId",
        "teamId",
        "documentId",
        "viewId",
        "view",
        "@createdAt",
    ]
);
model!(
    FAVORITE_FOLDER,
    "favorite_folder",
    [
        "id",
        "workspaceId",
        "userId",
        "name",
        "sortOrder",
        "@createdAt",
    ]
);
model!(
    SUBSCRIPTION,
    "subscription",
    [
        "id",
        "workspaceId",
        "userId",
        "issueId",
        "projectId",
        "initiativeId",
        "documentId",
        "reason",
        "active",
        "@createdAt",
        "@updatedAt",
    ]
);
model!(
    TEAM_NOTIFICATION_SETTING,
    "team_notification_setting",
    [
        "id",
        "workspaceId",
        "userId",
        "teamId",
        "issueAdded",
        "issueDone",
        "@updatedAt",
    ]
);
model!(
    NOTIFICATION,
    "notification",
    [
        "id",
        "workspaceId",
        "userId",
        "actorId",
        "type",
        "issueId",
        "commentId",
        "projectId",
        "initiativeId",
        "projectUpdateId",
        "initiativeUpdateId",
        "documentId",
        "data=coalesce(t.data, '{}'::jsonb)",
        "@readAt",
        "@snoozedUntil",
        "@createdAt",
    ]
);
model!(
    DOCUMENT,
    "document",
    [
        "id",
        "workspaceId",
        "title",
        "icon",
        "parentId",
        "rootId",
        "depth",
        "sortOrder",
        "container",
        "teamId",
        "projectId",
        "initiativeId",
        "issueId",
        "ownerId",
        "linkAccess",
        "publicAccess",
        "creatorId",
        "@lastEditedAt",
        "lastEditedBy",
        "@deletedAt",
        "@createdAt",
        "@updatedAt",
    ]
);
model!(
    DOCUMENT_MEMBER,
    "document_member",
    ["id", "workspaceId", "documentId", "principalId", "role",]
);
model!(
    DOCUMENT_VIEW,
    "document_view",
    [
        "id",
        "workspaceId",
        "userId",
        "documentId",
        "@viewedAt",
        "viaLink",
    ]
);
model!(
    DOCUMENT_PIN,
    "document_pin",
    ["id", "workspaceId", "userId", "documentId", "sortOrder"]
);
model!(
    REMINDER,
    "reminder",
    [
        "id",
        "workspaceId",
        "userId",
        "issueId",
        "documentId",
        "@remindAt",
        "@createdAt",
        "@updatedAt",
    ]
);
model!(
    VIEW,
    "view",
    [
        "id",
        "workspaceId",
        "kind",
        "scope",
        "teamId",
        "ownerId",
        "creatorId",
        "name",
        "description",
        "icon",
        "color",
        "filter",
        "display=coalesce(t.display, '{}'::jsonb)",
        "sortOrder",
        "contextual",
        "@deletedAt",
        "@createdAt",
        "@updatedAt",
    ]
);
model!(
    VIEW_SUBSCRIPTION,
    "view_subscription",
    [
        "id",
        "workspaceId",
        "viewId",
        "userId",
        "onAdded",
        "onDone",
        "@createdAt",
    ]
);
model!(
    ISSUE_HISTORY,
    "issue_history",
    [
        "id",
        "workspaceId",
        "issueId",
        "actorId",
        "kind",
        "changes",
        "@createdAt",
    ]
);
model!(
    PROJECT_HISTORY,
    "project_history",
    [
        "id",
        "workspaceId",
        "projectId",
        "actorId",
        "kind",
        "changes",
        "@createdAt",
    ]
);
