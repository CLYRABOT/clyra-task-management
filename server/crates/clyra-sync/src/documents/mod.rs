//! Which document trees an actor can open (`visibleDocumentRootIds`): the same rule as opening
//! one document, worked out in bulk so a bootstrap costs a few queries.

use std::collections::{HashMap, HashSet};

use clyra_domain::{
    DocumentAccess, DocumentAccessContext, DocumentContainer, DocumentLinkAccess,
    DocumentMemberRole, DocumentRoot, Role, document_access,
};
use sqlx::PgConnection;
use uuid::Uuid;

use clyra_commands::Actor;

type RootRow = (
    Uuid,
    String,
    Uuid,
    String,
    Option<Uuid>,
    Option<Uuid>,
    Option<Uuid>,
);

#[expect(
    clippy::too_many_lines,
    reason = "the lookups feed one loop; split up they would each need the same context"
)]
pub async fn visible_root_ids(
    conn: &mut PgConnection,
    actor: &Actor,
) -> Result<Vec<Uuid>, sqlx::Error> {
    let roots: Vec<RootRow> = sqlx::query_as(
        "select id, container::text, owner_id, link_access::text, team_id, issue_id, project_id
           from document
          where workspace_id = $1 and parent_id is null and deleted_at is null",
    )
    .bind(actor.workspace_id)
    .fetch_all(&mut *conn)
    .await?;
    if roots.is_empty() {
        return Ok(Vec::new());
    }
    let member_role: HashMap<Uuid, String> = sqlx::query_as(
        "select document_id, role::text from document_member
          where workspace_id = $1 and principal_id = $2",
    )
    .bind(actor.workspace_id)
    .bind(actor.principal_id)
    .fetch_all(&mut *conn)
    .await?
    .into_iter()
    .collect();
    let via_link: HashSet<Uuid> = sqlx::query_scalar(
        "select distinct d.root_id from document_view v join document d on d.id = v.document_id
          where v.workspace_id = $1 and v.user_id = $2 and v.via_link",
    )
    .bind(actor.workspace_id)
    .bind(actor.principal_id)
    .fetch_all(&mut *conn)
    .await?
    .into_iter()
    .collect();
    let issue_ids: Vec<Uuid> = roots
        .iter()
        .filter(|r| r.1 == "issue")
        .filter_map(|r| r.5)
        .collect();
    let issue_team: HashMap<Uuid, Uuid> = if issue_ids.is_empty() {
        HashMap::new()
    } else {
        sqlx::query_as("select id, team_id from issue where id = any($1) and deleted_at is null")
            .bind(&issue_ids)
            .fetch_all(&mut *conn)
            .await?
            .into_iter()
            .collect()
    };
    let project_ids: Vec<Uuid> = roots
        .iter()
        .filter(|r| r.1 == "project")
        .filter_map(|r| r.6)
        .collect();
    let mut project_teams: HashMap<Uuid, Vec<Uuid>> = HashMap::new();
    if !project_ids.is_empty() {
        let rows: Vec<(Uuid, Uuid)> = sqlx::query_as(
            "select project_id, team_id from project_team where project_id = any($1)",
        )
        .bind(&project_ids)
        .fetch_all(&mut *conn)
        .await?;
        for (p, t) in rows {
            project_teams.entry(p).or_default().push(t);
        }
    }
    // Teams that turned off link sharing (DOC12): their documents' links count for nothing.
    let link_off: HashSet<Uuid> = sqlx::query_scalar(
        "select id from team where workspace_id = $1 and doc_link_sharing = false",
    )
    .bind(actor.workspace_id)
    .fetch_all(&mut *conn)
    .await?
    .into_iter()
    .collect();

    let principal = actor.principal_id.to_string();
    let mut out = Vec::new();
    for (id, container, owner, link_access, team_id, issue_id, project_id) in &roots {
        let (Some(container), Some(link_access)) = (
            DocumentContainer::parse(container),
            DocumentLinkAccess::parse(link_access),
        ) else {
            continue;
        };
        let policy_team = match container {
            DocumentContainer::Team => *team_id,
            DocumentContainer::Issue => issue_id.and_then(|i| issue_team.get(&i).copied()),
            _ => None,
        };
        let off = policy_team.is_some_and(|t| link_off.contains(&t));
        // Any access to the container opens its documents; which kind doesn't change visibility.
        let sees = |yes: bool| {
            if yes {
                DocumentAccess::Edit
            } else {
                DocumentAccess::None
            }
        };
        let container_access = match container {
            // Team documents follow the team; issue documents the team of the (live) issue.
            DocumentContainer::Team | DocumentContainer::Issue => {
                sees(policy_team.is_some_and(|t| actor.sees_team(t)))
            }
            DocumentContainer::Project => sees(project_id.is_some_and(|p| {
                project_teams
                    .get(&p)
                    .is_some_and(|ts| ts.iter().any(|t| actor.sees_team(*t)))
            })),
            DocumentContainer::Initiative => sees(actor.role != Role::Guest),
            DocumentContainer::Personal | DocumentContainer::Workspace => DocumentAccess::None,
        };
        let owner = owner.to_string();
        let root = DocumentRoot {
            container,
            owner_id: &owner,
            link_access: if off {
                DocumentLinkAccess::None
            } else {
                link_access
            },
        };
        let ctx = DocumentAccessContext {
            role: Some(actor.role),
            member_role: member_role
                .get(id)
                .and_then(|r| DocumentMemberRole::parse(r)),
            container_access: Some(container_access),
            opened_by_link: via_link.contains(id) && !off,
        };
        if document_access(root, &principal, ctx) != DocumentAccess::None {
            out.push(*id);
        }
    }
    Ok(out)
}
