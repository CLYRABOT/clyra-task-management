use clyra_domain::{AuditEventType, Role, TeamMemberRole, team_descendants};
use serde_json::json;
use sqlx::{PgConnection, PgPool};
use uuid::Uuid;

use crate::team_hierarchy::{
    nodes, require_parent_membership, restricted_sub_team_ids, team_nodes,
};
use crate::{
    Action, ActionKind, CheckOptions, CommandContext, CommandError, PendingAction, Resource, Who,
    append_sync_actions, audit, authorize, can, groups, load_actor, restricted_for,
};

/// Tells every open session of `principal_id` to recompute its sync groups because of
/// `team_id`. The data is a hint: the sync server recomputes visibility from the database.
pub fn group_change(principal_id: Uuid, team_id: Uuid) -> PendingAction {
    PendingAction {
        model: "group",
        model_id: team_id,
        action: ActionKind::Groups,
        groups: vec![groups::user(principal_id)],
        data: Some(json!({ "teamId": team_id })),
    }
}

/// Puts a workspace member on a team (whoever manages the team's members).
pub async fn add_team_member(
    pool: &PgPool,
    ctx: &CommandContext,
    workspace_id: Uuid,
    team_id: Uuid,
    principal_id: Uuid,
) -> Result<(), CommandError> {
    let mut tx = pool.begin().await?;
    let actor = load_actor(&mut tx, workspace_id, &ctx.who).await?;
    let team = Resource::team(team_id);
    authorize(&actor, Action::TeamMembers, team, CheckOptions::default())?;
    // Only someone in the workspace can be put on one of its teams.
    load_actor(&mut tx, workspace_id, &Who::principal(principal_id)).await?;
    insert_team_member(&mut tx, ctx, workspace_id, team_id, principal_id).await?;
    tx.commit().await?;
    Ok(())
}

/// Joins a team yourself: a public team open to everyone, or a restricted sub-team of a team
/// you're on (T21), and never as a guest. Invite-only teams need someone who manages the team's
/// members, who may join any team of the workspace.
pub async fn join_team(
    pool: &PgPool,
    ctx: &CommandContext,
    workspace_id: Uuid,
    team_id: Uuid,
) -> Result<(), CommandError> {
    let mut tx = pool.begin().await?;
    let actor = load_actor(&mut tx, workspace_id, &ctx.who).await?;
    // A deleted team (T10) is gone until restored: nobody joins it meanwhile.
    let team: Option<(bool, String, Option<Uuid>, String)> = sqlx::query_as(
        "select private, join_policy::text, parent_id, sub_access::text from team
          where id = $1 and workspace_id = $2 and deleted_at is null",
    )
    .bind(team_id)
    .bind(workspace_id)
    .fetch_optional(&mut *tx)
    .await?;
    let (private, join_policy, parent_id, sub_access) =
        team.ok_or_else(|| CommandError::not_found("Team not found"))?;
    let open = actor.role != Role::Guest
        && ((!private && join_policy == "open")
            || restricted_for(private, parent_id, &sub_access, &actor.member_of));
    let manages = can(
        &actor,
        Action::TeamMembers,
        Resource::team(team_id),
        CheckOptions::default(),
    );
    if !open && !manages {
        // A private team stays hidden from those who can't see it.
        if !actor.sees_team(team_id) {
            return Err(CommandError::not_found("Team not found"));
        }
        return Err(CommandError::refused(
            crate::ErrorCode::Forbidden,
            "This team is invite-only",
        ));
    }
    let me = ctx.who.principal_id;
    insert_team_member(&mut tx, ctx, workspace_id, team_id, me).await?;
    // An admin opening a private team's issues to themselves leaves its own trail (D17).
    if private && !actor.member_of.contains(&team_id) {
        let metadata = json!({ "teamId": team_id });
        audit(
            &mut tx,
            ctx,
            workspace_id,
            AuditEventType::TeamAdminJoined,
            metadata,
        )
        .await?;
    }
    tx.commit().await?;
    Ok(())
}

/// Adds the `team_member` row (nothing when it exists) and moves the person into the team's
/// sync group, and into its restricted sub-teams'.
pub async fn insert_team_member(
    conn: &mut PgConnection,
    ctx: &CommandContext,
    workspace_id: Uuid,
    team_id: Uuid,
    principal_id: Uuid,
) -> Result<(), CommandError> {
    let existing: Option<Uuid> =
        sqlx::query_scalar("select id from team_member where team_id = $1 and principal_id = $2")
            .bind(team_id)
            .bind(principal_id)
            .fetch_optional(&mut *conn)
            .await?;
    if existing.is_some() {
        return Ok(());
    }
    require_parent_membership(conn, workspace_id, team_id, principal_id).await?;
    let id = Uuid::now_v7();
    let role: String = sqlx::query_scalar(
        "insert into team_member (id, team_id, principal_id, workspace_id)
         values ($1, $2, $3, $4) returning role::text",
    )
    .bind(id)
    .bind(team_id)
    .bind(principal_id)
    .bind(workspace_id)
    .fetch_one(&mut *conn)
    .await?;
    let metadata = json!({ "teamId": team_id, "principalId": principal_id });
    audit(
        conn,
        ctx,
        workspace_id,
        AuditEventType::TeamMemberAdded,
        metadata,
    )
    .await?;
    let mut actions = vec![group_change(principal_id, team_id)];
    for sub in restricted_sub_team_ids(conn, team_id).await? {
        actions.push(group_change(principal_id, sub));
    }
    actions.push(PendingAction {
        model: "team_member",
        model_id: id,
        action: ActionKind::Insert,
        groups: vec![groups::team(team_id)],
        data: Some(json!({
            "id": id,
            "workspaceId": workspace_id,
            "teamId": team_id,
            "principalId": principal_id,
            "role": role,
        })),
    });
    let me = Some(ctx.who.principal_id);
    append_sync_actions(conn, workspace_id, me, &actions, ctx.client_tx_id).await?;
    Ok(())
}

/// Takes someone off a team, or leaves it yourself. Sub-team members are on the parent (T20),
/// so leaving a team leaves the teams below it too.
pub async fn remove_team_member(
    pool: &PgPool,
    ctx: &CommandContext,
    workspace_id: Uuid,
    team_id: Uuid,
    principal_id: Uuid,
) -> Result<(), CommandError> {
    let mut tx = pool.begin().await?;
    let conn = &mut *tx;
    let actor = load_actor(conn, workspace_id, &ctx.who).await?;
    if principal_id != ctx.who.principal_id {
        let team = Resource::team(team_id);
        authorize(&actor, Action::TeamMembers, team, CheckOptions::default())?;
    }
    refuse_last_owner(
        conn,
        team_id,
        principal_id,
        "Make someone else an owner before leaving",
    )
    .await?;
    let gone: Option<Uuid> = sqlx::query_scalar(
        "delete from team_member where team_id = $1 and principal_id = $2 and workspace_id = $3
         returning id",
    )
    .bind(team_id)
    .bind(principal_id)
    .bind(workspace_id)
    .fetch_optional(&mut *conn)
    .await?;
    let gone = gone.ok_or_else(|| CommandError::not_found("Not a member of this team"))?;
    let metadata = json!({ "teamId": team_id, "principalId": principal_id });
    audit(
        conn,
        ctx,
        workspace_id,
        AuditEventType::TeamMemberRemoved,
        metadata,
    )
    .await?;
    let mut actions = vec![removed(gone, team_id), group_change(principal_id, team_id)];
    for sub in restricted_sub_team_ids(conn, team_id).await? {
        actions.push(group_change(principal_id, sub));
    }
    let teams = team_nodes(conn, workspace_id).await?;
    for sub in team_descendants(&nodes(&teams), team_id) {
        let name = teams
            .iter()
            .find(|t| t.id == sub)
            .map_or("a sub-team", |t| t.name.as_str());
        let message = format!("Make someone else an owner of {name} first");
        refuse_last_owner(conn, sub, principal_id, &message).await?;
        let gone: Option<Uuid> = sqlx::query_scalar(
            "delete from team_member where team_id = $1 and principal_id = $2 returning id",
        )
        .bind(sub)
        .bind(principal_id)
        .fetch_optional(&mut *conn)
        .await?;
        let Some(gone) = gone else { continue };
        let metadata = json!({ "teamId": sub, "principalId": principal_id });
        audit(
            conn,
            ctx,
            workspace_id,
            AuditEventType::TeamMemberRemoved,
            metadata,
        )
        .await?;
        actions.extend([removed(gone, sub), group_change(principal_id, sub)]);
    }
    let me = Some(ctx.who.principal_id);
    append_sync_actions(conn, workspace_id, me, &actions, ctx.client_tx_id).await?;
    tx.commit().await?;
    Ok(())
}

fn removed(team_member_id: Uuid, team_id: Uuid) -> PendingAction {
    PendingAction {
        model: "team_member",
        model_id: team_member_id,
        action: ActionKind::Delete,
        groups: vec![groups::team(team_id)],
        data: None,
    }
}

/// A team always keeps an owner: refuses removing or demoting its last one.
async fn refuse_last_owner(
    conn: &mut PgConnection,
    team_id: Uuid,
    principal_id: Uuid,
    message: &str,
) -> Result<(), CommandError> {
    let owners: Vec<Uuid> = sqlx::query_scalar(
        "select principal_id from team_member where team_id = $1 and role = 'owner' for update",
    )
    .bind(team_id)
    .fetch_all(&mut *conn)
    .await?;
    if owners == [principal_id] {
        return Err(CommandError::conflict(message));
    }
    Ok(())
}

/// Makes a team member an owner, or a plain member again (team owners and workspace admins).
/// `role` is `owner` or `member`.
pub async fn set_team_member_role(
    pool: &PgPool,
    ctx: &CommandContext,
    workspace_id: Uuid,
    team_id: Uuid,
    principal_id: Uuid,
    role: &str,
) -> Result<(), CommandError> {
    let role =
        TeamMemberRole::parse_input(role).map_err(|m| CommandError::validation("role", m))?;
    let mut tx = pool.begin().await?;
    let conn = &mut *tx;
    let actor = load_actor(conn, workspace_id, &ctx.who).await?;
    let team = Resource::team(team_id);
    authorize(&actor, Action::TeamManage, team, CheckOptions::default())?;
    if role == TeamMemberRole::Member {
        refuse_last_owner(
            conn,
            team_id,
            principal_id,
            "A team needs at least one owner",
        )
        .await?;
    }
    let target: Option<String> = sqlx::query_scalar(
        "select role::text from member where workspace_id = $1 and principal_id = $2",
    )
    .bind(workspace_id)
    .bind(principal_id)
    .fetch_optional(&mut *conn)
    .await?;
    let target = target.ok_or_else(|| CommandError::not_found("Not a member of this workspace"))?;
    if target == "guest" && role == TeamMemberRole::Owner {
        return Err(CommandError::validation("role", "Guests can't own a team"));
    }
    let updated: Option<Uuid> = sqlx::query_scalar(
        "update team_member set role = $3::team_member_role
          where team_id = $1 and principal_id = $2 returning id",
    )
    .bind(team_id)
    .bind(principal_id)
    .bind(role.as_str())
    .fetch_optional(&mut *conn)
    .await?;
    let id = updated.ok_or_else(|| CommandError::not_found("Not a member of this team"))?;
    let metadata = json!({ "teamId": team_id, "principalId": principal_id, "role": role.as_str() });
    audit(
        conn,
        ctx,
        workspace_id,
        AuditEventType::TeamMemberRoleChanged,
        metadata,
    )
    .await?;
    let change = PendingAction {
        model: "team_member",
        model_id: id,
        action: ActionKind::Update,
        groups: vec![groups::team(team_id)],
        data: Some(json!({ "role": role.as_str() })),
    };
    let me = Some(ctx.who.principal_id);
    append_sync_actions(conn, workspace_id, me, &[change], ctx.client_tx_id).await?;
    tx.commit().await?;
    Ok(())
}
