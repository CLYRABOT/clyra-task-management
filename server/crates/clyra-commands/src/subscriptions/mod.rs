//! Auto-subscribe (`autoSubscribe` in `packages/commands`): the subscription rows other commands
//! add in their own transaction when someone creates, is assigned or is mentioned.

use clyra_domain::{SubscriptionReason, SubscriptionTarget};
use sqlx::PgConnection;
use uuid::Uuid;

use crate::models::SUBSCRIPTION;
use crate::{ActionKind, CommandError, PendingAction, groups};

/// Someone to subscribe, and why. A missing person (no assignee, say) is skipped.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub struct Subscriber {
    pub user_id: Option<Uuid>,
    pub reason: SubscriptionReason,
}

/// Subscribes people as a side effect of another write, in that write's transaction. Anyone who
/// already has a row keeps it untouched, so an explicit unsubscribe sticks; someone listed twice
/// keeps the first reason. Callers pass only people who can see the target. Returns the sync
/// actions for the caller to append with its own.
pub async fn auto_subscribe(
    conn: &mut PgConnection,
    workspace_id: Uuid,
    target: SubscriptionTarget,
    people: &[Subscriber],
) -> Result<Vec<PendingAction>, CommandError> {
    let mut ids: Vec<Uuid> = Vec::with_capacity(people.len());
    let mut reasons: Vec<&str> = Vec::with_capacity(people.len());
    for p in people {
        if let Some(id) = p.user_id
            && !ids.contains(&id)
        {
            ids.push(id);
            reasons.push(p.reason.as_str());
        }
    }
    if ids.is_empty() {
        return Ok(Vec::new());
    }
    let [issue, project, initiative, document] = target.columns();
    let sql = format!(
        "with t as (
           insert into subscription
             (id, workspace_id, user_id, reason, issue_id, project_id, initiative_id, document_id)
           select p.id, $1, p.user_id, p.reason::subscription_reason, $5, $6, $7, $8
             from unnest($2::uuid[], $3::uuid[], $4::text[]) as p(id, user_id, reason)
           on conflict do nothing
           returning *
         )
         select t.id, t.user_id, ({})::jsonb from t",
        SUBSCRIPTION.json()
    );
    let new_ids: Vec<Uuid> = ids.iter().map(|_| Uuid::now_v7()).collect();
    let rows: Vec<(Uuid, Uuid, serde_json::Value)> = sqlx::query_as(&sql)
        .bind(workspace_id)
        .bind(&new_ids)
        .bind(&ids)
        .bind(&reasons)
        .bind(issue)
        .bind(project)
        .bind(initiative)
        .bind(document)
        .fetch_all(&mut *conn)
        .await?;
    Ok(rows
        .into_iter()
        .map(|(id, user, data)| PendingAction {
            model: SUBSCRIPTION.name,
            model_id: id,
            action: ActionKind::Insert,
            groups: vec![groups::user(user)],
            data: Some(data),
        })
        .collect())
}
