use base64::Engine as _;
use base64::engine::general_purpose::URL_SAFE_NO_PAD;
use clyra_domain::{
    AuditEventType, InviteRole, Role, is_email, too_few_items, too_many_items, username,
};
use serde::{Deserialize, Serialize};
use serde_json::json;
use sqlx::{PgConnection, PgPool};
use uuid::Uuid;

use super::{hash_token, notify_invitations, recipients};
use crate::{CommandContext, CommandError, ErrorCode, audit, require_role};

/// Invitations as the inviter fills them in.
#[derive(Debug, Clone, PartialEq, Eq, Default, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct InvitesInput {
    pub invites: Vec<InviteInput>,
    /// Teams every invitee joins on accepting.
    pub team_ids: Option<Vec<Uuid>>,
}

/// One person to invite: by address, or by the `@username` of someone already on this server.
#[derive(Debug, Clone, PartialEq, Eq, Default, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct InviteInput {
    pub email: Option<String>,
    pub username: Option<String>,
    pub role: String,
}

/// A link just made, to email or to show the inviter.
#[derive(Debug, Clone, PartialEq, Eq, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct InviteToken {
    pub email: String,
    pub user_id: Option<Uuid>,
    /// What the inviter gave: the address, or `@username` (whose address they never learn).
    pub label: String,
    pub token: String,
}

/// What came of an invite.
#[derive(Debug, Clone, PartialEq, Eq, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct Invited {
    pub invited: Vec<String>,
    /// People who are members already.
    pub skipped: Vec<String>,
    /// The plain tokens, returned this once.
    pub tokens: Vec<InviteToken>,
    pub workspace_name: String,
    pub inviter_name: String,
}

/// One checked invitation.
enum Whom {
    Email(String),
    Username(String),
}

const MAX_INVITES: usize = 50;

fn invalid(field: String, message: &str) -> CommandError {
    CommandError::validation(field, message)
}

/// The checked invitations, and the teams they join (each once).
type Checked = (Vec<(Whom, InviteRole)>, Vec<Uuid>);

/// Checks the input as `invitesSchema` does, giving its first problem.
fn validate(input: &InvitesInput) -> Result<Checked, CommandError> {
    let n = input.invites.len();
    if n < 1 {
        return Err(invalid("invites".into(), &too_few_items(1)));
    }
    if n > MAX_INVITES {
        return Err(invalid("invites".into(), &too_many_items(MAX_INVITES)));
    }
    let mut out = Vec::with_capacity(n);
    for (i, inv) in input.invites.iter().enumerate() {
        let at = |f: &str| format!("invites.{i}.{f}");
        let email = match inv.email.as_deref() {
            Some(e) if !is_email(e) => return Err(invalid(at("email"), "Enter a valid email")),
            e => e.map(str::to_lowercase),
        };
        let name = match inv.username.as_deref().map(username) {
            Some(Err(m)) => return Err(invalid(at("username"), m)),
            name => name.and_then(Result::ok),
        };
        let role = InviteRole::parse_input(&inv.role).map_err(|m| invalid(at("role"), &m))?;
        let whom = match (email, name) {
            (Some(e), None) => Whom::Email(e),
            (None, Some(u)) => Whom::Username(u),
            _ => {
                return Err(invalid(
                    format!("invites.{i}"),
                    "Give an email or a username",
                ));
            }
        };
        out.push((whom, role));
    }
    let team_ids = input.team_ids.clone().unwrap_or_default();
    if team_ids.len() > MAX_INVITES {
        return Err(invalid("teamIds".into(), &too_many_items(MAX_INVITES)));
    }
    let mut unique = Vec::with_capacity(team_ids.len());
    for id in team_ids {
        if !unique.contains(&id) {
            unique.push(id);
        }
    }
    Ok((out, unique))
}

/// A link's token: 24 random bytes, URL-safe.
fn new_token() -> Result<String, CommandError> {
    let mut bytes = [0u8; 24];
    // The OS has no randomness only when something is badly broken: a failure on our side,
    // reported like one.
    getrandom::fill(&mut bytes).map_err(|e| {
        CommandError::Database(sqlx::Error::Protocol(format!("no randomness: {e}")))
    })?;
    Ok(URL_SAFE_NO_PAD.encode(bytes))
}

/// One target of the invite, resolved.
struct Target {
    email: String,
    user_id: Option<Uuid>,
    role: InviteRole,
    label: String,
}

/// Creates (or refreshes) pending invitations, valid for a week; owners and admins only. People
/// who are members already are skipped. `emailed` says whether the links go out by email, or
/// the inviter copies them (then taking one proves nothing about the address).
pub async fn invite_members(
    pool: &PgPool,
    ctx: &CommandContext,
    workspace_id: Uuid,
    input: &InvitesInput,
    emailed: bool,
) -> Result<Invited, CommandError> {
    let (invites, team_ids) = validate(input)?;
    let mut tx = pool.begin().await?;
    let conn = &mut *tx;
    require_role(conn, workspace_id, &ctx.who, &[Role::Owner, Role::Admin]).await?;
    let workspace_name: Option<String> =
        sqlx::query_scalar("select name from workspace where id = $1")
            .bind(workspace_id)
            .fetch_optional(&mut *conn)
            .await?;
    let inviter_name: Option<String> =
        sqlx::query_scalar(r#"select name from "user" where id = $1"#)
            .bind(ctx.who.principal_id)
            .fetch_optional(&mut *conn)
            .await?;
    if !team_ids.is_empty() {
        let found: i64 = sqlx::query_scalar(
            "select count(*) from team
              where workspace_id = $1 and id = any($2) and deleted_at is null",
        )
        .bind(workspace_id)
        .bind(&team_ids)
        .fetch_one(&mut *conn)
        .await?;
        if usize::try_from(found).ok() != Some(team_ids.len()) {
            return Err(CommandError::validation(
                "teamIds",
                "Pick teams from this workspace",
            ));
        }
    }
    let targets = resolve(conn, invites).await?;
    let emails: Vec<&str> = targets.iter().map(|t| t.email.as_str()).collect();
    let members: Vec<String> = sqlx::query_scalar(
        r#"select lower(u.email) from member m join "user" u on u.id = m.principal_id
            where m.workspace_id = $1 and lower(u.email) = any($2)"#,
    )
    .bind(workspace_id)
    .bind(&emails)
    .fetch_all(&mut *conn)
    .await?;
    let mut created: Vec<InviteToken> = Vec::new();
    for t in &targets {
        if members.contains(&t.email) || created.iter().any(|c| c.email == t.email) {
            continue;
        }
        let token = new_token()?;
        upsert(
            conn,
            ctx,
            workspace_id,
            t,
            &team_ids,
            &hash_token(&token),
            emailed,
        )
        .await?;
        let mut metadata = match t.user_id {
            Some(_) => json!({ "username": t.label.trim_start_matches('@') }),
            None => json!({ "email": t.email }),
        };
        metadata["role"] = json!(t.role.as_str());
        audit(
            conn,
            ctx,
            workspace_id,
            AuditEventType::MemberInvited,
            metadata,
        )
        .await?;
        created.push(InviteToken {
            email: t.email.clone(),
            user_id: t.user_id,
            label: t.label.clone(),
            token,
        });
    }
    let reached: Vec<(Option<Uuid>, String)> = created
        .iter()
        .map(|c| (c.user_id, c.email.clone()))
        .collect();
    let to = recipients(conn, &reached).await?;
    notify_invitations(conn, workspace_id, &to).await?;
    tx.commit().await?;
    let mut skipped: Vec<String> = Vec::new();
    for t in targets.iter().filter(|t| members.contains(&t.email)) {
        if !skipped.contains(&t.label) {
            skipped.push(t.label.clone());
        }
    }
    Ok(Invited {
        invited: created.iter().map(|c| c.label.clone()).collect(),
        skipped,
        tokens: created,
        workspace_name: workspace_name.unwrap_or_default(),
        inviter_name: inviter_name.unwrap_or_else(|| "A teammate".into()),
    })
}

/// Finds the accounts named by username; an address stands for itself.
async fn resolve(
    conn: &mut PgConnection,
    invites: Vec<(Whom, InviteRole)>,
) -> Result<Vec<Target>, CommandError> {
    let names: Vec<&str> = invites
        .iter()
        .filter_map(|(w, _)| match w {
            Whom::Username(u) => Some(u.as_str()),
            Whom::Email(_) => None,
        })
        .collect();
    let people: Vec<(Uuid, String, String)> = if names.is_empty() {
        Vec::new()
    } else {
        sqlx::query_as(r#"select id, email, username from "user" where username = any($1)"#)
            .bind(&names)
            .fetch_all(&mut *conn)
            .await?
    };
    invites
        .into_iter()
        .map(|(whom, role)| match whom {
            Whom::Email(email) => Ok(Target {
                label: email.clone(),
                email,
                user_id: None,
                role,
            }),
            Whom::Username(name) => {
                let (id, email, handle) =
                    people.iter().find(|(_, _, u)| *u == name).ok_or_else(|| {
                        CommandError::refused(
                            ErrorCode::Validation,
                            format!("Nobody here is called @{name}"),
                        )
                        .on("invites")
                    })?;
                Ok(Target {
                    email: email.to_lowercase(),
                    user_id: Some(*id),
                    role,
                    label: format!("@{handle}"),
                })
            }
        })
        .collect()
}

/// Writes a pending invitation, or refreshes the one pending for the address. Sending it again
/// by email keeps it bound to the account it was bound to.
async fn upsert(
    conn: &mut PgConnection,
    ctx: &CommandContext,
    workspace_id: Uuid,
    t: &Target,
    team_ids: &[Uuid],
    token_hash: &str,
    emailed: bool,
) -> Result<(), CommandError> {
    sqlx::query(
        "insert into invitation
           (id, workspace_id, email, role, team_ids, token_hash, emailed, expires_at, invited_by,
            user_id)
         values ($1, $2, $3, $4::member_role, $5, $6, $7, now() + interval '7 days', $8, $9)
         on conflict (workspace_id, email) where status = 'pending' do update set
           role = excluded.role, team_ids = excluded.team_ids, token_hash = excluded.token_hash,
           emailed = excluded.emailed, expires_at = excluded.expires_at,
           invited_by = excluded.invited_by,
           user_id = coalesce(excluded.user_id, invitation.user_id)",
    )
    .bind(Uuid::now_v7())
    .bind(workspace_id)
    .bind(&t.email)
    .bind(t.role.as_str())
    .bind(team_ids)
    .bind(token_hash)
    .bind(emailed)
    .bind(ctx.who.principal_id)
    .bind(t.user_id)
    .execute(&mut *conn)
    .await?;
    Ok(())
}
