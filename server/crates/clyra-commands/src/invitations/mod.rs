//! Invitations (`invitations.ts` in `packages/commands`): inviting people by address or
//! `@username`, answering an invitation by its link or from inside the app, and the admins'
//! views of pending ones.
//!
//! Only a hash of each link's token is stored. Joining from the app without the link needs proof
//! the invitation is yours: it was sent to your account by username, your address is verified,
//! or the inviter already works with you somewhere. Otherwise anyone could sign up with someone
//! else's address and claim their invitations.

mod answer;
mod invite;
mod manage;

pub use answer::{
    Accepted, InvitationPreview, InvitationRef, InvitationUser, JoinedWorkspace, PendingInvitation,
    PreviewWorkspace, accept_invitation, decline_invitation, get_invitation_by_token,
    pending_invitations_for,
};
pub use invite::{InviteInput, InviteToken, Invited, InvitesInput, invite_members};
pub use manage::{
    InvitablePerson, InvitedUser, ListedInvitation, list_invitations, revoke_invitation,
    search_invitable,
};

use clyra_domain::INVITATIONS_CHANNEL;
use std::fmt::Write as _;

use sha2::{Digest, Sha256};
use sqlx::PgConnection;
use uuid::Uuid;

use crate::{CommandError, groups};

/// How a link's token is stored: SHA-256, as lowercase hex.
fn hash_token(token: &str) -> String {
    let mut hex = String::with_capacity(64);
    for b in Sha256::digest(token.as_bytes()) {
        let _ = write!(hex, "{b:02x}");
    }
    hex
}

/// Tells open clients, at commit, that this workspace's invitations changed, and these people's.
async fn notify_invitations(
    conn: &mut PgConnection,
    workspace_id: Uuid,
    user_ids: &[Uuid],
) -> Result<(), CommandError> {
    let mut to = vec![groups::workspace(workspace_id)];
    for id in user_ids {
        let group = groups::user(*id);
        if !to.contains(&group) {
            to.push(group);
        }
    }
    for group in to {
        sqlx::query("select pg_notify($1, $2)")
            .bind(INVITATIONS_CHANNEL)
            .bind(group)
            .execute(&mut *conn)
            .await?;
    }
    Ok(())
}

/// The accounts invitations show up for: the one each is bound to, else whoever has the address.
async fn recipients(
    conn: &mut PgConnection,
    invitations: &[(Option<Uuid>, String)],
) -> Result<Vec<Uuid>, CommandError> {
    let mut ids: Vec<Uuid> = invitations.iter().filter_map(|(id, _)| *id).collect();
    let emails: Vec<String> = invitations
        .iter()
        .filter(|(id, _)| id.is_none())
        .map(|(_, email)| email.to_lowercase())
        .collect();
    if !emails.is_empty() {
        let holders: Vec<Uuid> =
            sqlx::query_scalar(r#"select id from "user" where lower(email) = any($1)"#)
                .bind(&emails)
                .fetch_all(&mut *conn)
                .await?;
        ids.extend(holders);
    }
    Ok(ids)
}

/// Who an invitation was for, and who sent it.
#[derive(Debug, Clone)]
struct Recipient {
    user_id: Option<Uuid>,
    email: String,
    invited_by: Option<Uuid>,
}

impl Recipient {
    /// For the account picked by username, else for whoever has the address.
    fn is_for(&self, user: &InvitationUser) -> bool {
        match self.user_id {
            Some(id) => id == user.id,
            None => self.email.to_lowercase() == user.email.to_lowercase(),
        }
    }
}

/// Whether the inviter already works with this account in some workspace: then they know who is
/// behind the address, so the account may join without having verified it.
async fn shares_workspace(
    conn: &mut PgConnection,
    user_id: Uuid,
    inviter_id: Uuid,
) -> Result<bool, CommandError> {
    Ok(sqlx::query_scalar(
        "select exists (
           select 1 from member mine
             join member theirs on theirs.workspace_id = mine.workspace_id
            where mine.principal_id = $1 and mine.status = 'active'
              and theirs.principal_id = $2 and theirs.status = 'active')",
    )
    .bind(user_id)
    .bind(inviter_id)
    .fetch_one(&mut *conn)
    .await?)
}

/// Answering from inside the app, without the link.
async fn may_answer_in_app(
    conn: &mut PgConnection,
    user: &InvitationUser,
    inv: &Recipient,
) -> Result<bool, CommandError> {
    if inv.user_id == Some(user.id) || user.email_verified {
        return Ok(true);
    }
    match inv.invited_by {
        Some(inviter) => shares_workspace(conn, user.id, inviter).await,
        None => Ok(false),
    }
}
