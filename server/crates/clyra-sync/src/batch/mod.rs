//! Lazy models (design §5.4, `batch()` in `packages/sync`): one issue's or project's history, and
//! a team's issues closed before the eager window. Something the actor can't see is empty, not
//! an error, so a probe learns nothing.

use clyra_domain::EAGER_CLOSED_ISSUE_DAYS;
use sqlx::PgConnection;
use uuid::Uuid;

use clyra_commands::Actor;
use clyra_commands::models::{ISSUE, ISSUE_HISTORY, PROJECT_HISTORY};

use crate::lines;

/// The newest this many project history entries load.
const PROJECT_HISTORY_LIMIT: u32 = 1000;
/// At most this many older closed issues load per team.
const CLOSED_ISSUES_LIMIT: u32 = 5000;

#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum Batch {
    IssueHistory(Uuid),
    ProjectHistory(Uuid),
    ClosedIssues(Uuid),
}

/// The lines of one batch, each `{"m","d"}` as JSON text.
pub async fn batch(
    conn: &mut PgConnection,
    actor: &Actor,
    what: Batch,
) -> Result<Vec<String>, sqlx::Error> {
    let (model, rows) = match what {
        Batch::IssueHistory(issue) => {
            let team: Option<Uuid> =
                sqlx::query_scalar("select team_id from issue where id = $1 and workspace_id = $2")
                    .bind(issue)
                    .bind(actor.workspace_id)
                    .fetch_optional(&mut *conn)
                    .await?;
            if !team.is_some_and(|t| actor.sees_team(t)) {
                return Ok(Vec::new());
            }
            let sql =
                ISSUE_HISTORY.select("issue_history t where t.issue_id = $1 order by t.created_at");
            let rows = sqlx::query_scalar(&sql)
                .bind(issue)
                .fetch_all(&mut *conn)
                .await?;
            (ISSUE_HISTORY.name, rows)
        }
        Batch::ProjectHistory(project) => {
            let teams: Vec<Uuid> = sqlx::query_scalar(
                "select pt.team_id from project_team pt join project p on p.id = pt.project_id
                  where p.id = $1 and p.workspace_id = $2 and p.deleted_at is null",
            )
            .bind(project)
            .bind(actor.workspace_id)
            .fetch_all(&mut *conn)
            .await?;
            if !teams.iter().any(|t| actor.sees_team(*t)) {
                return Ok(Vec::new());
            }
            // The newest ones, oldest first.
            let sql = PROJECT_HISTORY.select(&format!(
                "(select * from project_history where project_id = $1
                   order by created_at desc, id desc limit {PROJECT_HISTORY_LIMIT}) t
                 order by t.created_at, t.id"
            ));
            let rows = sqlx::query_scalar(&sql)
                .bind(project)
                .fetch_all(&mut *conn)
                .await?;
            (PROJECT_HISTORY.name, rows)
        }
        Batch::ClosedIssues(team) => {
            if !actor.sees_team(team) {
                return Ok(Vec::new());
            }
            let sql = ISSUE.select(&format!(
                "issue t where t.team_id = $1 and t.deleted_at is null
                   and ((t.completed_at is not null
                         and t.completed_at <= now() - interval '{EAGER_CLOSED_ISSUE_DAYS} days')
                     or (t.canceled_at is not null
                         and t.canceled_at <= now() - interval '{EAGER_CLOSED_ISSUE_DAYS} days'))
                 limit {CLOSED_ISSUES_LIMIT}"
            ));
            let rows = sqlx::query_scalar(&sql)
                .bind(team)
                .fetch_all(&mut *conn)
                .await?;
            (ISSUE.name, rows)
        }
    };
    Ok(rows
        .iter()
        .map(|row: &String| {
            let mut out = String::with_capacity(row.len() + model.len() + 16);
            lines::line(&mut out, model, row);
            out
        })
        .collect())
}
