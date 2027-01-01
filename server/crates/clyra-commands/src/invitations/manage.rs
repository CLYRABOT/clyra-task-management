use clyra_domain::{AuditEventType, Role, js_len, js_trim};
use serde::Serialize;
use serde_json::json;
use sqlx::{PgConnection, PgPool};
use uuid::Uuid;

use super::{notify_invitations, recipients};
use crate::models::iso;
use crate::{CommandContext, CommandError, ErrorCode, audit, require_role};

/// The account an invitation by username is bound to.
#[derive(Debug, Clone, PartialEq, Eq, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct InvitedUser {
    pub id: Uuid,
    pub name: String,
    pub username: String,
    pub image: Option<String>,
}

/// A pending invitation as the workspace's admins see it.
#[derive(Debug, Clone, PartialEq, Eq, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct ListedInvitation {
    pub id: Uuid,
    pub role: String,
    pub expires_at: String,
    pub created_at: String,
    pub team_ids: Vec<Uuid>,
    /// None for an invitation by username: the inviter sees the account, not its address.
    pub email: Option<String>,
    pub user: Option<InvitedUser>,
    pub expired: bool,
}

#[derive(sqlx::FromRow)]
struct ListedRow {
    id: Uuid,
    role: String,
    expires_at: String,
    created_at: String,
    team_ids: Vec<Uuid>,
    email: String,
    expired: bool,
    user_id: Option<Uuid>,
    name: Option<String>,
    username: Option<String>,
    image: Option<String>,
}

/// Pending invitations of a workspace, oldest first (owners and admins).
pub async fn list_invitations(
    conn: &mut PgConnection,
    ctx: &CommandContext,
    workspace_id: Uuid,
) -> Result<Vec<ListedInvitation>, CommandError> {
    require_role(conn, workspace_id, &ctx.who, &[Role::Owner, Role::Admin]).await?;
    let rows: Vec<ListedRow> = sqlx::query_as(&format!(
        r#"select i.id, i.role::text as role, {} as expires_at, {} as created_at, i.team_ids,
                  i.email, i.expires_at < now() as expired, i.user_id, u.name, u.username,
                  u.image
             from invitation i left join "user" u on u.id = i.user_id
            where i.workspace_id = $1 and i.status = 'pending'
            order by i.created_at, i.id"#,
        iso("i.expires_at"),
        iso("i.created_at"),
    ))
    .bind(workspace_id)
    .fetch_all(&mut *conn)
    .await?;
    Ok(rows
        .into_iter()
        .map(|r| {
            let user = match (r.user_id, r.name, r.username) {
                (Some(id), Some(name), Some(username)) => Some(InvitedUser {
                    id,
                    name,
                    username,
                    image: r.image,
                }),
                _ => None,
            };
            ListedInvitation {
                id: r.id,
                role: r.role,
                expires_at: r.expires_at,
                created_at: r.created_at,
                team_ids: r.team_ids,
                email: r.user_id.is_none().then_some(r.email),
                user,
                expired: r.expired,
            }
        })
        .collect())
}

/// Cancels a pending invitation (owners and admins). Its link stops working.
pub async fn revoke_invitation(
    pool: &PgPool,
    ctx: &CommandContext,
    workspace_id: Uuid,
    invitation_id: Uuid,
) -> Result<(), CommandError> {
    let mut tx = pool.begin().await?;
    let conn = &mut *tx;
    require_role(conn, workspace_id, &ctx.who, &[Role::Owner, Role::Admin]).await?;
    let row: Option<(Uuid, String, Option<Uuid>)> = sqlx::query_as(
        "update invitation set status = 'revoked'
          where id = $1 and workspace_id = $2 and status = 'pending'
          returning id, email, user_id",
    )
    .bind(invitation_id)
    .bind(workspace_id)
    .fetch_optional(&mut *conn)
    .await?;
    let (id, email, user_id) =
        row.ok_or_else(|| CommandError::not_found("Invitation not found"))?;
    // Cancelling someone's pending access belongs in the trail as much as granting it.
    let mut metadata = json!({ "invitationId": id });
    if user_id.is_none() {
        metadata["email"] = json!(email);
    }
    audit(
        conn,
        ctx,
        workspace_id,
        AuditEventType::MemberInvitationRevoked,
        metadata,
    )
    .await?;
    let to = recipients(conn, &[(user_id, email)]).await?;
    notify_invitations(conn, workspace_id, &to).await?;
    tx.commit().await?;
    Ok(())
}

/// Someone on this server who could be invited.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, sqlx::FromRow)]
#[serde(rename_all = "camelCase")]
pub struct InvitablePerson {
    pub id: Uuid,
    pub name: String,
    pub username: String,
    pub image: Option<String>,
    /// `member`, `invited` (by username), or None.
    pub status: Option<String>,
}

/// `\`, `%` and `_` as plain text in a LIKE pattern.
fn escape_like(s: &str) -> String {
    let mut out = String::with_capacity(s.len());
    for c in s.chars() {
        if matches!(c, '\\' | '%' | '_') {
            out.push('\\');
        }
        out.push(c);
    }
    out
}

/// The first `max` UTF-16 units of a string, as JavaScript's `slice` cuts it (never splitting a
/// character).
fn js_slice(s: &str, max: usize) -> &str {
    let mut units = 0;
    for (i, c) in s.char_indices() {
        units += c.len_utf16();
        if units > max {
            return &s[..i];
        }
    }
    s
}

/// Up to eight people on this server to invite, by the start of their `@username` or of a word
/// of their name, never with their addresses. Owners and admins, signed in (a key is limited to
/// one workspace, and this looks across all of them).
pub async fn search_invitable(
    conn: &mut PgConnection,
    ctx: &CommandContext,
    workspace_id: Uuid,
    raw: &str,
) -> Result<Vec<InvitablePerson>, CommandError> {
    if ctx.who.api_key.is_some() {
        return Err(CommandError::refused(
            ErrorCode::Forbidden,
            "Sign in to search people",
        ));
    }
    require_role(conn, workspace_id, &ctx.who, &[Role::Owner, Role::Admin]).await?;
    let typed = js_trim(raw);
    let lowered = typed.strip_prefix('@').unwrap_or(typed).to_lowercase();
    let q = js_slice(&lowered, 64);
    if js_len(q) < 2 {
        return Ok(Vec::new());
    }
    let starts = format!("{}%", escape_like(q));
    // Only invitations by username count: one sent to an address must not reveal whose it is.
    Ok(sqlx::query_as(
        r#"select u.id, u.name, u.username, u.image,
                  case when m.id is not null then 'member'
                       when i.id is not null then 'invited' end as status
             from "user" u
             left join member m on m.principal_id = u.id and m.workspace_id = $1
             left join invitation i
               on i.user_id = u.id and i.workspace_id = $1 and i.status = 'pending'
              and i.expires_at > now()
            where u.id <> $2 and u.profile_completed_at is not null
              and (u.username ilike $3 or u.name ilike $3 or u.name ilike '% ' || $3)
            order by u.username = $4 desc, u.username like $3 desc, u.username
            limit 8"#,
    )
    .bind(workspace_id)
    .bind(ctx.who.principal_id)
    .bind(&starts)
    .bind(q)
    .fetch_all(&mut *conn)
    .await?)
}
