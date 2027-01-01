use clyra_domain::{AuditEventType, team_ancestors};
use serde::Serialize;
use serde_json::{Value, json};
use sqlx::{PgConnection, PgPool};
use uuid::Uuid;

use super::{Recipient, hash_token, may_answer_in_app, notify_invitations};
use crate::models::USER;
use crate::team_hierarchy::{nodes, team_nodes};
use crate::{
    ActionKind, CommandContext, CommandError, ErrorCode, PendingAction, append_sync_actions, audit,
    groups,
};

/// The workspace an invitation is to.
#[derive(Debug, Clone, PartialEq, Eq, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct PreviewWorkspace {
    pub id: Uuid,
    pub name: String,
    pub url_key: String,
    pub logo_url: Option<String>,
}

/// An invitation as its invitee sees it (the /invite/:token page, the inbox).
#[derive(Debug, Clone, PartialEq, Eq, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct InvitationPreview {
    pub id: Uuid,
    pub email: String,
    pub role: String,
    /// `pending`, `accepted`, `revoked` or `expired`.
    pub status: String,
    pub workspace: PreviewWorkspace,
    pub inviter_id: Option<Uuid>,
    pub inviter_name: String,
    pub inviter_image: Option<String>,
}

/// A live invitation for someone, and whether they may join it from the app.
#[derive(Debug, Clone, PartialEq, Eq, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct PendingInvitation {
    #[serde(flatten)]
    pub invitation: InvitationPreview,
    /// False when they need the link first.
    pub can_join: bool,
}

/// The account answering.
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct InvitationUser {
    pub id: Uuid,
    pub email: String,
    pub email_verified: bool,
}

#[derive(sqlx::FromRow)]
struct PreviewRow {
    id: Uuid,
    email: String,
    role: String,
    status: String,
    workspace_id: Uuid,
    workspace_name: String,
    url_key: String,
    logo_url: Option<String>,
    inviter_id: Option<Uuid>,
    inviter_name: Option<String>,
    inviter_image: Option<String>,
    user_id: Option<Uuid>,
}

/// The preview columns over `invitation i`, its workspace `w` and inviter `u`. A pending
/// invitation past its date reads as expired.
const PREVIEW: &str = r#"
    select i.id, i.email, i.role::text as role,
           case when i.status = 'pending' and i.expires_at < now() then 'expired'
                else i.status::text end as status,
           w.id as workspace_id, w.name as workspace_name, w.url_key, w.logo_url,
           u.id as inviter_id, u.name as inviter_name, u.image as inviter_image, i.user_id
      from invitation i
      join workspace w on w.id = i.workspace_id
      left join "user" u on u.id = i.invited_by"#;

fn preview(r: PreviewRow) -> (InvitationPreview, Option<Uuid>) {
    let preview = InvitationPreview {
        id: r.id,
        email: r.email,
        role: r.role,
        status: r.status,
        workspace: PreviewWorkspace {
            id: r.workspace_id,
            name: r.workspace_name,
            url_key: r.url_key,
            logo_url: r.logo_url,
        },
        inviter_id: r.inviter_id,
        inviter_name: r.inviter_name.unwrap_or_else(|| "A teammate".into()),
        inviter_image: r.inviter_image,
    };
    (preview, r.user_id)
}

/// Whether a string has the shape of a link's token.
fn looks_like_token(token: &str) -> bool {
    (20..=64).contains(&token.len())
        && token
            .bytes()
            .all(|b| b.is_ascii_alphanumeric() || b == b'_' || b == b'-')
}

/// The public preview for the /invite/:token page; the token itself is the credential. None for
/// a token that isn't one.
pub async fn get_invitation_by_token(
    conn: &mut PgConnection,
    token: &str,
) -> Result<Option<InvitationPreview>, CommandError> {
    if !looks_like_token(token) {
        return Ok(None);
    }
    let row: Option<PreviewRow> = sqlx::query_as(&format!("{PREVIEW} where i.token_hash = $1"))
        .bind(hash_token(token))
        .fetch_optional(&mut *conn)
        .await?;
    Ok(row.map(|r| preview(r).0))
}

/// Live invitations addressed to this account, for the inbox and onboarding.
pub async fn pending_invitations_for(
    conn: &mut PgConnection,
    user: &InvitationUser,
) -> Result<Vec<PendingInvitation>, CommandError> {
    let rows: Vec<PreviewRow> = sqlx::query_as(&format!(
        "{PREVIEW}
          where (i.user_id = $1 or (i.user_id is null and lower(i.email) = lower($2)))
            and i.status = 'pending' and i.expires_at > now()
          order by i.created_at"
    ))
    .bind(user.id)
    .bind(&user.email)
    .fetch_all(&mut *conn)
    .await?;
    let mut out = Vec::with_capacity(rows.len());
    for row in rows {
        let (invitation, user_id) = preview(row);
        let recipient = Recipient {
            user_id,
            email: invitation.email.clone(),
            invited_by: invitation.inviter_id,
        };
        let can_join = may_answer_in_app(conn, user, &recipient).await?;
        out.push(PendingInvitation {
            invitation,
            can_join,
        });
    }
    Ok(out)
}

/// Which invitation is being answered.
#[derive(Debug, Clone, PartialEq, Eq)]
pub enum InvitationRef {
    /// From the link. An emailed link proves control of the inbox, so it also verifies the
    /// address; a link the inviter copied proves nothing.
    Token(String),
    /// From inside the app, with the proof [`pending_invitations_for`] calls `canJoin`.
    Id(Uuid),
}

/// The workspace an invitation led to.
#[derive(Debug, Clone, PartialEq, Eq, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct JoinedWorkspace {
    pub id: Uuid,
    pub url_key: String,
    pub name: String,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct Accepted {
    pub workspace: JoinedWorkspace,
    /// False when they were a member already.
    pub joined: bool,
}

/// The invitation row, locked.
#[derive(sqlx::FromRow)]
struct InvitationRow {
    id: Uuid,
    workspace_id: Uuid,
    role: String,
    status: String,
    expired: bool,
    team_ids: Vec<Uuid>,
    emailed: bool,
    user_id: Option<Uuid>,
    email: String,
    invited_by: Option<Uuid>,
}

struct Invitation {
    row: InvitationRow,
    to: Recipient,
}

async fn lock_invitation(
    conn: &mut PgConnection,
    by: &InvitationRef,
) -> Result<Option<Invitation>, CommandError> {
    const COLUMNS: &str = "select id, workspace_id, role::text as role, status::text as status,
                                  expires_at < now() as expired, team_ids, emailed, user_id,
                                  email, invited_by
                             from invitation";
    let row: Option<InvitationRow> = match by {
        InvitationRef::Token(token) => {
            sqlx::query_as(&format!("{COLUMNS} where token_hash = $1 for update"))
                .bind(hash_token(token))
                .fetch_optional(&mut *conn)
                .await?
        }
        InvitationRef::Id(id) => {
            sqlx::query_as(&format!("{COLUMNS} where id = $1 for update"))
                .bind(id)
                .fetch_optional(&mut *conn)
                .await?
        }
    };
    Ok(row.map(|row| Invitation {
        to: Recipient {
            user_id: row.user_id,
            email: row.email.clone(),
            invited_by: row.invited_by,
        },
        row,
    }))
}

async fn me(
    conn: &mut PgConnection,
    ctx: &CommandContext,
) -> Result<Option<InvitationUser>, CommandError> {
    let row: Option<(String, bool)> =
        sqlx::query_as(r#"select email, email_verified from "user" where id = $1"#)
            .bind(ctx.who.principal_id)
            .fetch_optional(&mut *conn)
            .await?;
    Ok(row.map(|(email, email_verified)| InvitationUser {
        id: ctx.who.principal_id,
        email,
        email_verified,
    }))
}

fn needs_link() -> CommandError {
    CommandError::refused(
        ErrorCode::Forbidden,
        "Verify your email first, or open the invitation link you were sent.",
    )
    .on("email_unverified")
}

/// Joins a workspace from an invitation for the signed-in account. Members and admins join
/// every public team, and every team the invitation names with the teams above it; guests join
/// only the named ones.
pub async fn accept_invitation(
    pool: &PgPool,
    ctx: &CommandContext,
    by: &InvitationRef,
) -> Result<Accepted, CommandError> {
    let mut tx = pool.begin().await?;
    let conn = &mut *tx;
    let user = me(conn, ctx)
        .await?
        .ok_or_else(|| CommandError::not_found("User not found"))?;
    let inv = lock_invitation(conn, by)
        .await?
        .ok_or_else(|| CommandError::not_found("This invitation link isn't valid"))?;
    if !inv.to.is_for(&user) {
        return Err(CommandError::refused(
            ErrorCode::Forbidden,
            format!(
                "This invitation was sent to {}. Sign in with that email to accept it.",
                inv.to.email
            ),
        ));
    }
    if matches!(by, InvitationRef::Id(_)) && !may_answer_in_app(conn, &user, &inv.to).await? {
        return Err(needs_link());
    }
    let ws: Option<(Uuid, String, String)> =
        sqlx::query_as("select id, url_key, name from workspace where id = $1")
            .bind(inv.row.workspace_id)
            .fetch_optional(&mut *conn)
            .await?;
    let (id, url_key, name) =
        ws.ok_or_else(|| CommandError::not_found("This workspace no longer exists"))?;
    let workspace = JoinedWorkspace { id, url_key, name };
    let already: bool = sqlx::query_scalar(
        "select exists (select 1 from member where workspace_id = $1 and principal_id = $2)",
    )
    .bind(workspace.id)
    .bind(user.id)
    .fetch_one(&mut *conn)
    .await?;
    if already {
        if inv.row.status == "pending" {
            mark_accepted(conn, inv.row.id).await?;
        }
        tx.commit().await?;
        return Ok(Accepted {
            workspace,
            joined: false,
        });
    }
    match inv.row.status.as_str() {
        "pending" => {}
        "revoked" => return Err(CommandError::conflict("This invitation was revoked")),
        _ => return Err(CommandError::conflict("This invitation was already used")),
    }
    if inv.row.expired {
        return Err(CommandError::conflict(
            "This invitation has expired. Ask for a new one.",
        ));
    }
    join(conn, ctx, &user, &inv, by).await?;
    tx.commit().await?;
    Ok(Accepted {
        workspace,
        joined: true,
    })
}

/// The teams joining puts the account on: for a guest only the named ones; for anyone else
/// every public team and the named ones, with the teams above each (T20).
async fn teams_to_join(
    conn: &mut PgConnection,
    ws: Uuid,
    named: &[Uuid],
    guest: bool,
) -> Result<Vec<Uuid>, CommandError> {
    let mut teams: Vec<Uuid> = sqlx::query_scalar(
        "select id from team
          where workspace_id = $1 and deleted_at is null
            and (id = any($2) or (not $3 and not private))
          order by id",
    )
    .bind(ws)
    .bind(named)
    .bind(guest)
    .fetch_all(&mut *conn)
    .await?;
    if !guest && !teams.is_empty() {
        let tree = nodes(&team_nodes(conn, ws).await?);
        for team in teams.clone() {
            for up in team_ancestors(&tree, team) {
                if !teams.contains(&up) {
                    teams.push(up);
                }
            }
        }
    }
    Ok(teams)
}

/// Makes the account a member with the invitation's role and puts it on its teams.
async fn join(
    conn: &mut PgConnection,
    ctx: &CommandContext,
    user: &InvitationUser,
    inv: &Invitation,
    by: &InvitationRef,
) -> Result<(), CommandError> {
    let ws = inv.row.workspace_id;
    sqlx::query(
        "insert into member (id, workspace_id, principal_id, role)
         values ($1, $2, $3, $4::member_role)",
    )
    .bind(Uuid::now_v7())
    .bind(ws)
    .bind(user.id)
    .bind(&inv.row.role)
    .execute(&mut *conn)
    .await?;
    let teams = teams_to_join(conn, ws, &inv.row.team_ids, inv.row.role == "guest").await?;
    let ids: Vec<Uuid> = teams.iter().map(|_| Uuid::now_v7()).collect();
    let joined: Vec<(Uuid, Uuid)> = sqlx::query_as(
        "insert into team_member (id, team_id, principal_id, workspace_id)
         select t.id, t.team_id, $3, $4 from unnest($1::uuid[], $2::uuid[]) as t(id, team_id)
         on conflict do nothing
         returning id, team_id",
    )
    .bind(&ids)
    .bind(&teams)
    .bind(user.id)
    .bind(ws)
    .fetch_all(&mut *conn)
    .await?;
    mark_accepted(conn, inv.row.id).await?;
    let metadata = json!({ "role": inv.row.role, "invitationId": inv.row.id });
    audit(conn, ctx, ws, AuditEventType::MemberJoined, metadata).await?;
    notify_invitations(conn, ws, &[user.id]).await?;
    // An invitation bound to the account may have been emailed to an address it has since left.
    let reached = inv.to.email.to_lowercase() == user.email.to_lowercase();
    if matches!(by, InvitationRef::Token(_)) && inv.row.emailed && reached && !user.email_verified {
        sqlx::query(r#"update "user" set email_verified = true where id = $1"#)
            .bind(user.id)
            .execute(&mut *conn)
            .await?;
    }
    let synced: Value = sqlx::query_scalar(&format!(
        r#"select {} from member t left join "user" u on u.id = t.principal_id
            where t.workspace_id = $1 and t.principal_id = $2"#,
        USER.value()
    ))
    .bind(ws)
    .bind(user.id)
    .fetch_one(&mut *conn)
    .await?;
    let mut actions = vec![PendingAction {
        model: USER.name,
        model_id: user.id,
        action: ActionKind::Insert,
        groups: vec![groups::workspace(ws)],
        data: Some(synced),
    }];
    actions.extend(joined.into_iter().map(|(id, team)| PendingAction {
        model: "team_member",
        model_id: id,
        action: ActionKind::Insert,
        groups: vec![groups::team(team)],
        data: Some(json!({
            "id": id,
            "workspaceId": ws,
            "teamId": team,
            "principalId": user.id,
            "role": "member",
        })),
    }));
    append_sync_actions(conn, ws, Some(user.id), &actions, None).await?;
    Ok(())
}

async fn mark_accepted(conn: &mut PgConnection, id: Uuid) -> Result<(), CommandError> {
    sqlx::query("update invitation set status = 'accepted' where id = $1")
        .bind(id)
        .execute(&mut *conn)
        .await?;
    Ok(())
}

/// Turns down an invitation from inside the app, with the same proof as joining there.
pub async fn decline_invitation(
    pool: &PgPool,
    ctx: &CommandContext,
    invitation_id: Uuid,
) -> Result<(), CommandError> {
    // A key is limited to one workspace, and this may concern another.
    if ctx.who.api_key.is_some() {
        return Err(CommandError::refused(
            ErrorCode::Forbidden,
            "Sign in to answer invitations",
        ));
    }
    let mut tx = pool.begin().await?;
    let conn = &mut *tx;
    let user = me(conn, ctx).await?;
    let inv = lock_invitation(conn, &InvitationRef::Id(invitation_id)).await?;
    let (Some(user), Some(inv)) = (user, inv) else {
        return Err(CommandError::not_found("Invitation not found"));
    };
    if inv.row.status != "pending" || !inv.to.is_for(&user) {
        return Err(CommandError::not_found("Invitation not found"));
    }
    if !may_answer_in_app(conn, &user, &inv.to).await? {
        return Err(needs_link());
    }
    sqlx::query("update invitation set status = 'revoked' where id = $1")
        .bind(inv.row.id)
        .execute(&mut *conn)
        .await?;
    let mut metadata = json!({ "invitationId": inv.row.id });
    if inv.to.user_id.is_none() {
        metadata["email"] = json!(inv.to.email);
    }
    let ws = inv.row.workspace_id;
    audit(
        conn,
        ctx,
        ws,
        AuditEventType::MemberInvitationDeclined,
        metadata,
    )
    .await?;
    notify_invitations(conn, ws, &[user.id]).await?;
    tx.commit().await?;
    Ok(())
}
