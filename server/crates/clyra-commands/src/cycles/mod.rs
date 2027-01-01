//! Cycles (`cycles.ts` in `packages/commands`). So far what the team commands need: the open
//! cycle of a team's schedule, and folding a team's own cycles into its new parent's (T23). The
//! schedule itself and the cycle commands come with R3.5.

use clyra_domain::{CyclingTeam, cycles_team_id, today_in};
use jiff::Timestamp;
use serde_json::{Value, json};
use sqlx::PgConnection;
use uuid::Uuid;

use crate::models::{CYCLE, ISSUE, TEAM, iso};
use crate::{
    ActionKind, CommandError, HistoryEntry, PendingAction, groups, record_issue_history,
    team_row_groups,
};

/// Workflow state types whose issues are still to be done.
const OPEN_TYPES: &str = "('backlog', 'unstarted', 'started', 'triage')";

/// The team whose cycles `team_id`'s issues use: the topmost team above it running cycles.
pub async fn effective_cycles_team(
    conn: &mut PgConnection,
    team_id: Uuid,
) -> Result<Uuid, CommandError> {
    let teams: Vec<(Uuid, Option<Uuid>, bool)> = sqlx::query_as(
        "select id, parent_id, cycles_enabled from team
          where deleted_at is null
            and workspace_id = (select workspace_id from team where id = $1)",
    )
    .bind(team_id)
    .fetch_all(&mut *conn)
    .await?;
    let teams: Vec<CyclingTeam> = teams
        .into_iter()
        .map(|(id, parent_id, cycles_enabled)| CyclingTeam {
            id,
            parent_id,
            cycles_enabled,
        })
        .collect();
    Ok(cycles_team_id(&teams, team_id))
}

/// The cycle new work of `team_id` goes into at `now`: the earliest open cycle of the schedule it
/// follows that hasn't ended, or None when that team doesn't run cycles.
pub async fn open_cycle(
    conn: &mut PgConnection,
    team_id: Uuid,
    now: Timestamp,
) -> Result<Option<Uuid>, CommandError> {
    let schedule = effective_cycles_team(conn, team_id).await?;
    let team: Option<(bool, String)> =
        sqlx::query_as("select cycles_enabled, time_zone from team where id = $1")
            .bind(schedule)
            .fetch_optional(&mut *conn)
            .await?;
    let Some((true, zone)) = team else {
        return Ok(None);
    };
    let next: Option<Uuid> = sqlx::query_scalar(
        "select id from cycle
          where team_id = $1 and completed_at is null and ends_on > $2::date
          order by starts_on limit 1",
    )
    .bind(schedule)
    .bind(today_in(&zone, now))
    .fetch_optional(&mut *conn)
    .await?;
    Ok(next)
}

/// Moves a cycle's issues to `to` (None: out of any cycle), with a history entry each.
/// `only_open` leaves completed and canceled issues where they are: a cycle keeps the work done in
/// it.
async fn move_issues(
    conn: &mut PgConnection,
    workspace_id: Uuid,
    from: Uuid,
    to: Option<Uuid>,
    only_open: bool,
    actor_id: Option<Uuid>,
    actions: &mut Vec<PendingAction>,
) -> Result<(), CommandError> {
    // Sub-teams on this schedule (T22) bring issues in their own states, so any open state counts.
    let open = if only_open {
        format!("and state_id in (select id from workflow_state where type in {OPEN_TYPES})")
    } else {
        String::new()
    };
    let moved: Vec<(Uuid, Uuid, String)> = sqlx::query_as(&format!(
        "update issue set cycle_id = $2, updated_at = now()
          where cycle_id = $1 and deleted_at is null {open}
        returning id, team_id, {}",
        iso("updated_at")
    ))
    .bind(from)
    .bind(to)
    .fetch_all(&mut *conn)
    .await?;
    for (issue_id, team_id, updated_at) in moved {
        actions.push(PendingAction {
            model: ISSUE.name,
            model_id: issue_id,
            action: ActionKind::Update,
            groups: vec![groups::team(team_id)],
            data: Some(json!({ "cycleId": to, "updatedAt": updated_at })),
        });
        let entry = HistoryEntry {
            issue_id,
            actor_id,
            kind: "updated",
            changes: json!({ "cycleId": { "from": from, "to": to } }),
        };
        actions.push(record_issue_history(conn, workspace_id, team_id, &entry).await?);
    }
    Ok(())
}

/// Completes a cycle, freezing its stats; `ends_on` cuts it short when it ran past today.
async fn complete_cycle(
    conn: &mut PgConnection,
    team_id: Uuid,
    cycle_id: Uuid,
    ends_on: Option<&str>,
    actions: &mut Vec<PendingAction>,
) -> Result<(), CommandError> {
    let (ends, completed_at, stats, updated_at): (String, String, Value, String) =
        sqlx::query_as(&format!(
            "with s as (
               select count(*) filter (where w.type <> 'canceled')::int as scope,
                      count(*) filter (where w.type = 'started')::int as started,
                      count(*) filter (where w.type = 'completed')::int as completed
                 from issue i join workflow_state w on w.id = i.state_id
                where i.cycle_id = $1 and i.deleted_at is null
             )
             update cycle c set ends_on = coalesce($2::date, c.ends_on), completed_at = now(),
                    stats = (select jsonb_build_object('scope', scope, 'started', started,
                                                       'completed', completed) from s),
                    updated_at = now()
              where c.id = $1
            returning c.ends_on::text, {}, c.stats, {}",
            iso("c.completed_at"),
            iso("c.updated_at"),
        ))
        .bind(cycle_id)
        .bind(ends_on)
        .fetch_one(&mut *conn)
        .await?;
    let mut data = json!({ "completedAt": completed_at, "stats": stats, "updatedAt": updated_at });
    if ends_on.is_some() {
        data["endsOn"] = json!(ends);
    }
    actions.push(PendingAction {
        model: CYCLE.name,
        model_id: cycle_id,
        action: ActionKind::Update,
        groups: vec![groups::team(team_id)],
        data: Some(data),
    });
    Ok(())
}

/// A team joining a parent that runs cycles (T23): its running cycle closes, its upcoming ones
/// go, and their unfinished work moves to `to` (the parent's open cycle). Past cycles stay as
/// history. Turns the team's own cycles off. Returns how many open cycles it folded.
pub async fn fold_team_cycles(
    conn: &mut PgConnection,
    team_id: Uuid,
    to: Option<Uuid>,
    actor_id: Option<Uuid>,
    actions: &mut Vec<PendingAction>,
    now: Timestamp,
) -> Result<usize, CommandError> {
    let team: Option<(Uuid, String)> = sqlx::query_as(
        "update team set cycles_enabled = false, updated_at = now() where id = $1
         returning workspace_id, time_zone",
    )
    .bind(team_id)
    .fetch_optional(&mut *conn)
    .await?;
    let (workspace_id, zone) = team.ok_or_else(|| CommandError::not_found("Team not found"))?;
    let today = today_in(&zone, now);
    let open: Vec<(Uuid, String, String)> = sqlx::query_as(
        "select id, starts_on::text, ends_on::text from cycle
          where team_id = $1 and completed_at is null order by starts_on",
    )
    .bind(team_id)
    .fetch_all(&mut *conn)
    .await?;
    for (cycle_id, starts_on, ends_on) in &open {
        // Upcoming, or started today (nothing happened in it yet, and a cycle can't end on the
        // day it starts): it goes, and all its work moves.
        if *starts_on >= today {
            move_issues(conn, workspace_id, *cycle_id, to, false, actor_id, actions).await?;
            sqlx::query("delete from cycle where id = $1")
                .bind(cycle_id)
                .execute(&mut *conn)
                .await?;
            actions.push(PendingAction {
                model: CYCLE.name,
                model_id: *cycle_id,
                action: ActionKind::Delete,
                groups: vec![groups::team(team_id)],
                data: None,
            });
            continue;
        }
        let cut = (*ends_on > today).then_some(today.as_str());
        complete_cycle(conn, team_id, *cycle_id, cut, actions).await?;
        move_issues(conn, workspace_id, *cycle_id, to, true, actor_id, actions).await?;
    }
    actions.push(PendingAction {
        model: TEAM.name,
        model_id: team_id,
        action: ActionKind::Update,
        groups: team_row_groups(team_id),
        data: Some(json!({ "cyclesEnabled": false })),
    });
    Ok(open.len())
}
