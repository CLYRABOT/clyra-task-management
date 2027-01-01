//! Accepting and declining an invitation: by the emailed link, by a copied link, and from inside
//! the app, where joining needs proof the invitation is yours. Needs `DATABASE_URL`.

use clyra_commands::{
    CommandError, InvitationRef, InvitationUser, InviteInput, InvitesInput, WorkspaceInput,
    accept_invitation, create_workspace, decline_invitation, get_invitation_by_token, groups,
    invite_members, pending_invitations_for, revoke_invitation,
};
use clyra_testing::{FreshDatabase, Person, TeamSetup, World, a_world, outcome};
use uuid::Uuid;

/// A workspace with two public teams, Engineering and Operations.
async fn a_workspace() -> Option<(FreshDatabase, World, Uuid)> {
    let db = FreshDatabase::migrated().await?;
    let w = a_world(&db.pool(4), "Invites").await;
    let eng = w.a_team("Engineering", "ENG").await;
    w.a_team("Operations", "OPS").await;
    Some((db, w, eng))
}

async fn done(db: FreshDatabase, w: World) {
    w.pool.close().await;
    db.drop_now().await;
}

fn refusal<T>(result: &Result<T, CommandError>) -> (&str, Option<&str>) {
    match result {
        Err(CommandError::Refused { message, field, .. }) => (message, field.as_deref()),
        _ => panic!("not a refusal"),
    }
}

/// Someone who signed up but hasn't verified their address yet.
async fn unverified_person(w: &World, name: &str) -> Person {
    let p = w.an_outsider(name).await;
    set_verified(w, &p, false).await;
    p
}

async fn set_verified(w: &World, p: &Person, verified: bool) {
    sqlx::query(r#"update "user" set email_verified = $2 where id = $1"#)
        .bind(p.id)
        .bind(verified)
        .execute(&w.pool)
        .await
        .expect("the user");
}

async fn is_verified(w: &World, p: &Person) -> bool {
    sqlx::query_scalar(r#"select email_verified from "user" where id = $1"#)
        .bind(p.id)
        .fetch_one(&w.pool)
        .await
        .expect("the user")
}

fn invites(email: &str, role: &str, team_ids: Option<Vec<Uuid>>) -> InvitesInput {
    InvitesInput {
        invites: vec![InviteInput {
            email: Some(email.into()),
            role: role.into(),
            ..InviteInput::default()
        }],
        team_ids,
    }
}

/// `by` invites `email` to `workspace`, emailed or copied; returns the link's token.
async fn a_link(
    w: &World,
    by: &Person,
    workspace: Uuid,
    input: &InvitesInput,
    emailed: bool,
) -> String {
    let sent = invite_members(&w.pool, &by.ctx(), workspace, input, emailed)
        .await
        .expect("invited");
    sent.tokens[0].token.clone()
}

/// The owner emails an invitation to `email` as a member.
async fn an_invitation(w: &World, email: &str) -> String {
    a_link(
        w,
        &w.owner,
        w.workspace_id,
        &invites(email, "member", None),
        true,
    )
    .await
}

async fn accept(w: &World, who: &Person, by: InvitationRef) -> Result<bool, CommandError> {
    accept_invitation(&w.pool, &who.ctx(), &by)
        .await
        .map(|a| a.joined)
}

async fn teams_of(w: &World, p: &Person) -> Vec<Uuid> {
    sqlx::query_scalar("select team_id from team_member where principal_id = $1 order by team_id")
        .bind(p.id)
        .fetch_all(&w.pool)
        .await
        .expect("teams")
}

fn unverified(p: &Person) -> InvitationUser {
    InvitationUser {
        id: p.id,
        email: p.email.clone(),
        email_verified: false,
    }
}

async fn pending(w: &World, p: &Person) -> Vec<clyra_commands::PendingInvitation> {
    let mut conn = w.pool.acquire().await.expect("a connection");
    pending_invitations_for(&mut conn, &unverified(p))
        .await
        .expect("pending")
}

async fn preview_status(w: &World, token: &str) -> Option<String> {
    let mut conn = w.pool.acquire().await.expect("a connection");
    get_invitation_by_token(&mut conn, token)
        .await
        .expect("a lookup")
        .map(|p| p.status)
}

mod by_the_emailed_link {
    use super::*;

    #[tokio::test]
    async fn previews_the_invitation_from_its_token() {
        let Some((db, w, _)) = a_workspace().await else {
            return;
        };
        let ada = unverified_person(&w, "Ada").await;
        let token = an_invitation(&w, &ada.email).await;
        let mut conn = w.pool.acquire().await.expect("a connection");
        let preview = get_invitation_by_token(&mut conn, &token)
            .await
            .expect("a lookup")
            .expect("the invitation");
        assert_eq!(preview.email, ada.email);
        assert_eq!(preview.status, "pending");
        assert_eq!(preview.inviter_name, "Owner");
        assert_eq!(preview.workspace.name, "Invites");
        drop(conn);
        done(db, w).await;
    }

    #[tokio::test]
    async fn joins_the_workspace_and_every_public_team() {
        let Some((db, w, _)) = a_workspace().await else {
            return;
        };
        let ada = unverified_person(&w, "Ada").await;
        let token = an_invitation(&w, &ada.email).await;
        assert_eq!(
            accept(&w, &ada, InvitationRef::Token(token)).await.ok(),
            Some(true)
        );
        assert_eq!(teams_of(&w, &ada).await.len(), 2);
        done(db, w).await;
    }

    #[tokio::test]
    async fn tells_the_workspace_about_the_new_member_and_each_team_about_its_membership() {
        let Some((db, w, eng)) = a_workspace().await else {
            return;
        };
        let ada = unverified_person(&w, "Ada").await;
        let token = an_invitation(&w, &ada.email).await;
        let head = w.sync_head().await;
        accept(&w, &ada, InvitationRef::Token(token))
            .await
            .expect("joined");
        let synced = w.synced_since(head).await;
        assert_eq!(synced[0].model, "user");
        assert_eq!(synced[0].groups, [groups::workspace(w.workspace_id)]);
        assert_eq!(
            synced[0].data.as_ref().map(|d| d["role"].clone()),
            Some("member".into())
        );
        let team_groups: Vec<&[String]> = synced[1..].iter().map(|s| s.groups.as_slice()).collect();
        assert_eq!(team_groups.len(), 2);
        assert!(team_groups.contains(&[groups::team(eng)].as_slice()));
        done(db, w).await;
    }

    #[tokio::test]
    async fn verifies_the_address_since_the_link_reached_it() {
        let Some((db, w, _)) = a_workspace().await else {
            return;
        };
        let ada = unverified_person(&w, "Ada").await;
        let token = an_invitation(&w, &ada.email).await;
        accept(&w, &ada, InvitationRef::Token(token))
            .await
            .expect("joined");
        assert!(is_verified(&w, &ada).await);
        done(db, w).await;
    }

    #[tokio::test]
    async fn marks_the_invitation_accepted_and_treats_the_link_again_as_harmless() {
        let Some((db, w, _)) = a_workspace().await else {
            return;
        };
        let ada = unverified_person(&w, "Ada").await;
        let token = an_invitation(&w, &ada.email).await;
        accept(&w, &ada, InvitationRef::Token(token.clone()))
            .await
            .expect("joined");
        assert_eq!(
            preview_status(&w, &token).await.as_deref(),
            Some("accepted")
        );
        assert_eq!(
            accept(&w, &ada, InvitationRef::Token(token)).await.ok(),
            Some(false)
        );
        done(db, w).await;
    }
}

#[tokio::test]
async fn refuses_an_account_the_invitation_is_not_for() {
    let Some((db, w, _)) = a_workspace().await else {
        return;
    };
    let hopper = unverified_person(&w, "Hopper").await;
    let mallory = w.an_outsider("Mallory").await;
    let token = an_invitation(&w, &hopper.email).await;
    let answered = accept(&w, &mallory, InvitationRef::Token(token)).await;
    assert_eq!(outcome(&answered), "forbidden");
    assert_eq!(
        refusal(&answered).0,
        format!(
            "This invitation was sent to {}. Sign in with that email to accept it.",
            hopper.email
        )
    );
    done(db, w).await;
}

mod guests {
    use super::*;

    #[tokio::test]
    async fn stay_off_teams_unless_the_invitation_names_them() {
        let Some((db, w, _)) = a_workspace().await else {
            return;
        };
        let guest = unverified_person(&w, "Guest").await;
        let input = invites(&guest.email, "guest", None);
        let token = a_link(&w, &w.owner, w.workspace_id, &input, true).await;
        accept(&w, &guest, InvitationRef::Token(token))
            .await
            .expect("joined");
        assert_eq!(teams_of(&w, &guest).await, Vec::<Uuid>::new());
        done(db, w).await;
    }

    #[tokio::test]
    async fn join_exactly_the_teams_the_invitation_names() {
        let Some((db, w, eng)) = a_workspace().await else {
            return;
        };
        let guest = unverified_person(&w, "Guest").await;
        let input = invites(&guest.email, "guest", Some(vec![eng]));
        let token = a_link(&w, &w.owner, w.workspace_id, &input, true).await;
        accept(&w, &guest, InvitationRef::Token(token))
            .await
            .expect("joined");
        assert_eq!(teams_of(&w, &guest).await, [eng]);
        done(db, w).await;
    }
}

#[tokio::test]
async fn puts_a_member_on_a_named_private_sub_team_and_the_teams_above_it() {
    let Some((db, w, eng)) = a_workspace().await else {
        return;
    };
    let secret = w
        .a_team_with(
            "Secret",
            "SEC",
            &TeamSetup {
                private: true,
                ..TeamSetup::default()
            },
        )
        .await;
    let inner = w
        .a_team_with(
            "Inner",
            "INN",
            &TeamSetup {
                parent_id: Some(secret),
                ..TeamSetup::default()
            },
        )
        .await;
    let ada = unverified_person(&w, "Ada").await;
    let input = invites(&ada.email, "member", Some(vec![inner]));
    let token = a_link(&w, &w.owner, w.workspace_id, &input, true).await;
    accept(&w, &ada, InvitationRef::Token(token))
        .await
        .expect("joined");
    let on = teams_of(&w, &ada).await;
    assert!(on.contains(&inner) && on.contains(&secret) && on.contains(&eng));
    assert_eq!(on.len(), 4);
    done(db, w).await;
}

#[tokio::test]
async fn refuses_a_revoked_invitation() {
    let Some((db, w, _)) = a_workspace().await else {
        return;
    };
    let p = unverified_person(&w, "Revoked").await;
    let token = an_invitation(&w, &p.email).await;
    let id = pending(&w, &p).await[0].invitation.id;
    revoke_invitation(&w.pool, &w.owner.ctx(), w.workspace_id, id)
        .await
        .expect("revoked");
    let answered = accept(&w, &p, InvitationRef::Token(token)).await;
    assert_eq!(refusal(&answered).0, "This invitation was revoked");
    done(db, w).await;
}

#[tokio::test]
async fn refuses_members_revoking_invitations() {
    let Some((db, w, _)) = a_workspace().await else {
        return;
    };
    let member = w.a_person("Member", clyra_domain::Role::Member).await;
    let p = unverified_person(&w, "Someone").await;
    an_invitation(&w, &p.email).await;
    let id = pending(&w, &p).await[0].invitation.id;
    let revoked = revoke_invitation(&w.pool, &member.ctx(), w.workspace_id, id).await;
    assert_eq!(outcome(&revoked), "forbidden");
    done(db, w).await;
}

mod an_expired_invitation {
    use super::*;

    async fn expired() -> Option<(FreshDatabase, World, Person, String)> {
        let (db, w, _) = a_workspace().await?;
        let p = unverified_person(&w, "Expired").await;
        let token = an_invitation(&w, &p.email).await;
        sqlx::query(
            "update invitation set expires_at = now() - interval '1 second' where email = $1",
        )
        .bind(&p.email)
        .execute(&w.pool)
        .await
        .expect("expired");
        Some((db, w, p, token))
    }

    #[tokio::test]
    async fn shows_as_expired_and_leaves_the_pending_list() {
        let Some((db, w, p, token)) = expired().await else {
            return;
        };
        assert_eq!(preview_status(&w, &token).await.as_deref(), Some("expired"));
        assert_eq!(pending(&w, &p).await, vec![]);
        done(db, w).await;
    }

    #[tokio::test]
    async fn cannot_be_used() {
        let Some((db, w, p, token)) = expired().await else {
            return;
        };
        let answered = accept(&w, &p, InvitationRef::Token(token)).await;
        assert_eq!(outcome(&answered), "conflict");
        assert_eq!(
            refusal(&answered).0,
            "This invitation has expired. Ask for a new one."
        );
        done(db, w).await;
    }
}

#[tokio::test]
async fn finds_nothing_for_a_malformed_or_unknown_token() {
    let Some((db, w, _)) = a_workspace().await else {
        return;
    };
    assert_eq!(preview_status(&w, "short").await, None);
    assert_eq!(preview_status(&w, &"a".repeat(32)).await, None);
    let p = w.an_outsider("Someone").await;
    let answered = accept(&w, &p, InvitationRef::Token("a".repeat(32))).await;
    assert_eq!(refusal(&answered).0, "This invitation link isn't valid");
    done(db, w).await;
}

mod by_a_link_the_inviter_copied {
    use super::*;

    #[tokio::test]
    async fn lets_the_invitee_join_without_verifying_the_address() {
        let Some((db, w, _)) = a_workspace().await else {
            return;
        };
        let p = unverified_person(&w, "Copied").await;
        let input = invites(&p.email, "member", None);
        let token = a_link(&w, &w.owner, w.workspace_id, &input, false).await;
        assert_eq!(
            accept(&w, &p, InvitationRef::Token(token)).await.ok(),
            Some(true)
        );
        assert!(!is_verified(&w, &p).await);
        done(db, w).await;
    }
}

mod in_the_app_by_the_invitations_id {
    use super::*;

    #[tokio::test]
    async fn refuses_someone_whose_address_is_not_verified() {
        let Some((db, w, _)) = a_workspace().await else {
            return;
        };
        let p = unverified_person(&w, "Linus").await;
        an_invitation(&w, &p.email).await;
        let id = pending(&w, &p).await[0].invitation.id;
        let answered = accept(&w, &p, InvitationRef::Id(id)).await;
        assert_eq!(outcome(&answered), "forbidden");
        assert_eq!(refusal(&answered).1, Some("email_unverified"));
        done(db, w).await;
    }

    #[tokio::test]
    async fn joins_once_the_address_is_verified() {
        let Some((db, w, _)) = a_workspace().await else {
            return;
        };
        let p = unverified_person(&w, "Linus").await;
        an_invitation(&w, &p.email).await;
        let id = pending(&w, &p).await[0].invitation.id;
        set_verified(&w, &p, true).await;
        assert_eq!(accept(&w, &p, InvitationRef::Id(id)).await.ok(), Some(true));
        done(db, w).await;
    }
}

mod without_a_verified_address_in_the_app {
    use super::*;

    /// The owner invites Colleague to a second workspace, Second.
    async fn a_colleague() -> Option<(FreshDatabase, World, Person, Uuid)> {
        let (db, w, _) = a_workspace().await?;
        let colleague = unverified_person(&w, "Colleague").await;
        let second = WorkspaceInput {
            name: "Second".into(),
            url_key: format!("second-{}", &Uuid::now_v7().simple().to_string()[20..]),
            logo_url: None,
        };
        let second = create_workspace(&w.pool, &w.owner.ctx(), &second)
            .await
            .expect("a second workspace")
            .id;
        let input = invites(&colleague.email, "member", None);
        a_link(&w, &w.owner, second, &input, true).await;
        Some((db, w, colleague, second))
    }

    /// Colleague joins the owner's first workspace by a copied link: now they work together.
    async fn works_with_the_owner(w: &World, colleague: &Person) {
        let input = invites(&colleague.email, "member", None);
        let token = a_link(w, &w.owner, w.workspace_id, &input, false).await;
        accept(w, colleague, InvitationRef::Token(token))
            .await
            .expect("joined");
    }

    #[tokio::test]
    async fn cannot_be_answered_from_an_inviter_they_do_not_work_with() {
        let Some((db, w, colleague, _)) = a_colleague().await else {
            return;
        };
        let first = &pending(&w, &colleague).await[0];
        assert!(!first.can_join);
        let id = first.invitation.id;
        let answered = accept(&w, &colleague, InvitationRef::Id(id)).await;
        assert!(refusal(&answered).0.contains("link"));
        let declined = decline_invitation(&w.pool, &colleague.ctx(), id).await;
        assert!(refusal(&declined).0.contains("link"));
        done(db, w).await;
    }

    #[tokio::test]
    async fn still_cannot_be_answered_after_joining_a_strangers_workspace() {
        let Some((db, w, colleague, _)) = a_colleague().await else {
            return;
        };
        // A stranger can't vouch for the account towards the owner.
        let stranger = w.an_outsider("Stranger").await;
        let trap = WorkspaceInput {
            name: "Trap".into(),
            url_key: format!("trap-{}", &Uuid::now_v7().simple().to_string()[20..]),
            logo_url: None,
        };
        let trap = create_workspace(&w.pool, &stranger.ctx(), &trap)
            .await
            .expect("a trap")
            .id;
        let input = invites(&colleague.email, "member", None);
        let token = a_link(&w, &stranger, trap, &input, false).await;
        accept(&w, &colleague, InvitationRef::Token(token))
            .await
            .expect("joined");
        assert!(!pending(&w, &colleague).await[0].can_join);
        done(db, w).await;
    }

    #[tokio::test]
    async fn can_be_joined_once_they_share_a_workspace_with_the_inviter() {
        let Some((db, w, colleague, second)) = a_colleague().await else {
            return;
        };
        works_with_the_owner(&w, &colleague).await;
        let first = &pending(&w, &colleague).await[0];
        assert!(first.can_join);
        let joined = accept_invitation(
            &w.pool,
            &colleague.ctx(),
            &InvitationRef::Id(first.invitation.id),
        )
        .await
        .expect("joined");
        assert!(joined.joined);
        assert_eq!(joined.workspace.id, second);
        done(db, w).await;
    }

    #[tokio::test]
    async fn cannot_be_declined_by_someone_else() {
        let Some((db, w, colleague, _)) = a_colleague().await else {
            return;
        };
        works_with_the_owner(&w, &colleague).await;
        let stranger = w.an_outsider("Stranger").await;
        let id = pending(&w, &colleague).await[0].invitation.id;
        let declined = decline_invitation(&w.pool, &stranger.ctx(), id).await;
        assert_eq!(refusal(&declined).0, "Invitation not found");
        done(db, w).await;
    }

    #[tokio::test]
    async fn disappears_from_their_pending_invitations_when_declined() {
        let Some((db, w, colleague, _)) = a_colleague().await else {
            return;
        };
        works_with_the_owner(&w, &colleague).await;
        let id = pending(&w, &colleague).await[0].invitation.id;
        decline_invitation(&w.pool, &colleague.ctx(), id)
            .await
            .expect("declined");
        assert_eq!(pending(&w, &colleague).await, vec![]);
        done(db, w).await;
    }
}
