//! Workspace members (`members.ts` in `packages/commands`): roles, suspending, leaving, and the
//! admins' member list. A suspended member, or one who left, keeps their history; every access
//! check treats them as an outsider until they are let back in.

use clyra_domain::{AuditEventType, MemberStatus, Role};
use serde::Serialize;
use serde_json::{Value, json};
use sqlx::{PgConnection, PgPool};
use uuid::Uuid;

use crate::models::{USER, iso};
use crate::{
    ActionKind, CommandContext, CommandError, ErrorCode, PendingAction, append_sync_actions, audit,
    groups, load_actor,
};

/// A membership as the member commands return it.
#[derive(Debug, Clone, PartialEq, Eq, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct Member {
    pub id: Uuid,
    pub workspace_id: Uuid,
    pub principal_id: Uuid,
    #[serde(serialize_with = "as_text")]
    pub role: Role,
    #[serde(serialize_with = "as_text")]
    pub status: MemberStatus,
}

fn as_text<T: std::fmt::Display, S: serde::Serializer>(v: &T, s: S) -> Result<S::Ok, S::Error> {
    s.collect_str(v)
}

type MemberRow = (Uuid, Uuid, Uuid, String, String);

fn member((id, workspace_id, principal_id, role, status): MemberRow) -> Member {
    Member {
        id,
        workspace_id,
        principal_id,
        // Both are Postgres enums this build knows; an unknown one would be a newer schema.
        role: Role::parse(&role).unwrap_or(Role::Guest),
        status: MemberStatus::parse(&status).unwrap_or(MemberStatus::Suspended),
    }
}

const COLUMNS: &str = "id, workspace_id, principal_id, role::text, status::text";

/// The target's membership, locked so concurrent role and status changes serialize.
async fn lock_member(
    conn: &mut PgConnection,
    workspace_id: Uuid,
    principal_id: Uuid,
) -> Result<Member, CommandError> {
    let row: Option<MemberRow> = sqlx::query_as(&format!(
        "select {COLUMNS} from member where workspace_id = $1 and principal_id = $2 for update"
    ))
    .bind(workspace_id)
    .bind(principal_id)
    .fetch_optional(&mut *conn)
    .await?;
    row.map(member)
        .ok_or_else(|| CommandError::not_found("Member not found"))
}

/// Another active owner besides `principal_id`. Locks every owner row of the workspace first, in
/// one order, so two owners demoting or suspending each other at once can't both succeed.
async fn has_other_active_owner(
    conn: &mut PgConnection,
    workspace_id: Uuid,
    principal_id: Uuid,
) -> Result<bool, CommandError> {
    let owners: Vec<(Uuid, String)> = sqlx::query_as(
        "select principal_id, status::text from member
          where workspace_id = $1 and role = 'owner' order by principal_id for update",
    )
    .bind(workspace_id)
    .fetch_all(&mut *conn)
    .await?;
    Ok(owners
        .iter()
        .any(|(id, status)| *id != principal_id && status == "active"))
}

fn forbidden(message: &str) -> CommandError {
    CommandError::refused(ErrorCode::Forbidden, message)
}

/// Owners manage everyone; admins manage everyone except owners.
fn require_manager(actor: Role, target: &Member) -> Result<(), CommandError> {
    if !actor.is_admin() {
        return Err(forbidden("Only owners and admins can manage members"));
    }
    if target.role == Role::Owner && actor != Role::Owner {
        return Err(forbidden("Only an owner can change another owner"));
    }
    Ok(())
}

fn no_owner_left() -> CommandError {
    CommandError::conflict("The workspace needs at least one active owner")
}

/// The member's row for teammates, and a nudge for the member's own sessions to recheck access.
fn member_changed(m: &Member, data: Value) -> [PendingAction; 2] {
    [
        PendingAction {
            model: USER.name,
            model_id: m.principal_id,
            action: ActionKind::Update,
            groups: vec![groups::workspace(m.workspace_id)],
            data: Some(data),
        },
        PendingAction {
            model: "group",
            model_id: m.principal_id,
            action: ActionKind::Groups,
            groups: vec![groups::user(m.principal_id)],
            data: Some(json!({ "memberId": m.id })),
        },
    ]
}

/// Gives a member another workspace role. Only owners make owners, and the workspace keeps an
/// active owner. `role` is `owner`, `admin`, `member` or `guest`.
pub async fn change_member_role(
    pool: &PgPool,
    ctx: &CommandContext,
    workspace_id: Uuid,
    principal_id: Uuid,
    role: &str,
) -> Result<Member, CommandError> {
    let role =
        Role::parse_input(role).map_err(|m| CommandError::refused(ErrorCode::Validation, m))?;
    let mut tx = pool.begin().await?;
    let conn = &mut *tx;
    let actor = load_actor(conn, workspace_id, &ctx.who).await?;
    let target = lock_member(conn, workspace_id, principal_id).await?;
    require_manager(actor.role, &target)?;
    if role == Role::Owner && actor.role != Role::Owner {
        return Err(forbidden("Only an owner can make someone an owner"));
    }
    if target.role == role {
        return Ok(target);
    }
    if target.role == Role::Owner
        && !has_other_active_owner(conn, workspace_id, principal_id).await?
    {
        return Err(no_owner_left());
    }
    sqlx::query("update member set role = $2::member_role where id = $1")
        .bind(target.id)
        .bind(role.as_str())
        .execute(&mut *conn)
        .await?;
    let metadata =
        json!({ "principalId": principal_id, "from": target.role.as_str(), "to": role.as_str() });
    audit(
        conn,
        ctx,
        workspace_id,
        AuditEventType::MemberRoleChanged,
        metadata,
    )
    .await?;
    let changed = Member { role, ..target };
    let actions = member_changed(&changed, json!({ "role": role.as_str() }));
    let me = Some(ctx.who.principal_id);
    append_sync_actions(conn, workspace_id, me, &actions, ctx.client_tx_id).await?;
    tx.commit().await?;
    Ok(changed)
}

async fn set_suspended(
    conn: &mut PgConnection,
    ctx: &CommandContext,
    target: Member,
    suspended: bool,
) -> Result<Member, CommandError> {
    let me = ctx.who.principal_id;
    sqlx::query(
        "update member set
           status = case when $2 then 'suspended' else 'active' end::member_status,
           suspended_at = case when $2 then now() end,
           suspended_by = case when $2 then $3::uuid end
         where id = $1",
    )
    .bind(target.id)
    .bind(suspended)
    .bind(me)
    .execute(&mut *conn)
    .await?;
    let event = match (suspended, target.principal_id == me) {
        (true, true) => AuditEventType::MemberLeft,
        (true, false) => AuditEventType::MemberSuspended,
        (false, _) => AuditEventType::MemberUnsuspended,
    };
    let metadata = json!({ "principalId": target.principal_id });
    audit(conn, ctx, target.workspace_id, event, metadata).await?;
    let status = if suspended {
        MemberStatus::Suspended
    } else {
        MemberStatus::Active
    };
    let changed = Member { status, ..target };
    let actions = member_changed(&changed, json!({ "status": status.as_str() }));
    append_sync_actions(
        conn,
        changed.workspace_id,
        Some(me),
        &actions,
        ctx.client_tx_id,
    )
    .await?;
    Ok(changed)
}

/// Suspends a member: they keep their history, but every access check treats them as an
/// outsider. Use [`leave_workspace`] to leave yourself.
pub async fn suspend_member(
    pool: &PgPool,
    ctx: &CommandContext,
    workspace_id: Uuid,
    principal_id: Uuid,
) -> Result<Member, CommandError> {
    let mut tx = pool.begin().await?;
    let conn = &mut *tx;
    let actor = load_actor(conn, workspace_id, &ctx.who).await?;
    if principal_id == ctx.who.principal_id {
        return Err(CommandError::refused(
            ErrorCode::Validation,
            "Use Leave workspace to remove yourself",
        ));
    }
    let target = lock_member(conn, workspace_id, principal_id).await?;
    require_manager(actor.role, &target)?;
    if target.status == MemberStatus::Suspended {
        return Ok(target);
    }
    if target.role == Role::Owner
        && !has_other_active_owner(conn, workspace_id, principal_id).await?
    {
        return Err(no_owner_left());
    }
    let suspended = set_suspended(conn, ctx, target, true).await?;
    tx.commit().await?;
    Ok(suspended)
}

/// Lets a suspended member, or one who left, back in with the role they had.
pub async fn unsuspend_member(
    pool: &PgPool,
    ctx: &CommandContext,
    workspace_id: Uuid,
    principal_id: Uuid,
) -> Result<Member, CommandError> {
    let mut tx = pool.begin().await?;
    let conn = &mut *tx;
    let actor = load_actor(conn, workspace_id, &ctx.who).await?;
    let target = lock_member(conn, workspace_id, principal_id).await?;
    require_manager(actor.role, &target)?;
    if target.status == MemberStatus::Active {
        return Ok(target);
    }
    let active = set_suspended(conn, ctx, target, false).await?;
    tx.commit().await?;
    Ok(active)
}

/// Leaves a workspace: the membership is suspended, so an admin can let you back in later with
/// your history intact. The last active owner has to hand ownership over first.
pub async fn leave_workspace(
    pool: &PgPool,
    ctx: &CommandContext,
    workspace_id: Uuid,
) -> Result<Member, CommandError> {
    let me = ctx.who.principal_id;
    let mut tx = pool.begin().await?;
    let conn = &mut *tx;
    load_actor(conn, workspace_id, &ctx.who).await?;
    let mine = lock_member(conn, workspace_id, me).await?;
    if mine.role == Role::Owner && !has_other_active_owner(conn, workspace_id, me).await? {
        return Err(CommandError::conflict(
            "You're the only owner. Make someone else an owner before you leave.",
        ));
    }
    let left = set_suspended(conn, ctx, mine, true).await?;
    tx.commit().await?;
    Ok(left)
}

/// One row of the members admin list.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, sqlx::FromRow)]
#[serde(rename_all = "camelCase")]
pub struct ListedMember {
    pub principal_id: Uuid,
    pub role: String,
    pub status: String,
    pub joined_at: String,
    pub suspended_at: Option<String>,
    pub name: String,
    pub username: String,
    pub email: String,
    pub image: Option<String>,
    /// When one of their sessions was last used.
    pub last_seen_at: Option<String>,
}

/// Members admin list: everyone in the workspace with status, join date and last activity, by
/// name. Owners and admins only.
pub async fn list_members(
    conn: &mut PgConnection,
    ctx: &CommandContext,
    workspace_id: Uuid,
) -> Result<Vec<ListedMember>, CommandError> {
    let actor = load_actor(conn, workspace_id, &ctx.who).await?;
    if !actor.role.is_admin() {
        return Err(forbidden("Only owners and admins can manage members"));
    }
    Ok(sqlx::query_as(&format!(
        r#"select m.principal_id, m.role::text as role, m.status::text as status,
                  {} as joined_at, {} as suspended_at, u.name, u.username, u.email, u.image,
                  {} as last_seen_at
             from member m
             join "user" u on u.id = m.principal_id
             left join (select user_id, max(updated_at) as at from session group by user_id) s
               on s.user_id = m.principal_id
            where m.workspace_id = $1
            order by u.name"#,
        iso("m.created_at"),
        iso("m.suspended_at"),
        iso("s.at"),
    ))
    .bind(workspace_id)
    .fetch_all(&mut *conn)
    .await?)
}
