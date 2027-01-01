//! Inviting people to a workspace: by address or by `@username`, who may, what the inviter may
//! learn, and searching the server for people. Needs `DATABASE_URL`.

use clyra_commands::{
    CommandError, InvitationRef, InvitationUser, InviteInput, Invited, InvitesInput,
    accept_invitation, invite_members, list_invitations, pending_invitations_for, search_invitable,
};
use clyra_domain::Role;
use clyra_testing::{FreshDatabase, Person, World, a_world, outcome};
use serde_json::Value;
use uuid::Uuid;

async fn a_workspace() -> Option<(FreshDatabase, World)> {
    let db = FreshDatabase::migrated().await?;
    let w = a_world(&db.pool(4), "Inviting").await;
    w.a_team("Engineering", "ENG").await;
    Some((db, w))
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

/// Someone on the server with the @username `handle`, who hasn't verified their address.
async fn someone_called(w: &World, name: &str, handle: &str) -> Person {
    let p = w.an_outsider(name).await;
    sqlx::query(r#"update "user" set username = $2, email_verified = false where id = $1"#)
        .bind(p.id)
        .bind(handle)
        .execute(&w.pool)
        .await
        .expect("a username");
    p
}

fn by_username(handle: &str) -> InvitesInput {
    InvitesInput {
        invites: vec![InviteInput {
            username: Some(handle.into()),
            role: "member".into(),
            ..InviteInput::default()
        }],
        team_ids: None,
    }
}

fn by_email(email: &str) -> InvitesInput {
    InvitesInput {
        invites: vec![InviteInput {
            email: Some(email.into()),
            role: "member".into(),
            ..InviteInput::default()
        }],
        team_ids: None,
    }
}

async fn invite(w: &World, input: &InvitesInput) -> Result<Invited, CommandError> {
    invite_members(&w.pool, &w.owner.ctx(), w.workspace_id, input, true).await
}

fn unverified(p: &Person) -> InvitationUser {
    InvitationUser {
        id: p.id,
        email: p.email.clone(),
        email_verified: false,
    }
}

async fn pending(w: &World, user: &InvitationUser) -> Vec<clyra_commands::PendingInvitation> {
    let mut conn = w.pool.acquire().await.expect("a connection");
    pending_invitations_for(&mut conn, user)
        .await
        .expect("pending invitations")
}

mod who_may_invite {
    use super::*;

    #[tokio::test]
    async fn refuses_invitations_from_members() {
        let Some((db, w)) = a_workspace().await else {
            return;
        };
        let member = w.a_person("Member", Role::Member).await;
        let input = by_email("x@example.com");
        let sent = invite_members(&w.pool, &member.ctx(), w.workspace_id, &input, true).await;
        assert_eq!(outcome(&sent), "forbidden");
        done(db, w).await;
    }

    #[tokio::test]
    async fn refuses_teams_from_another_workspace() {
        let Some((db, w)) = a_workspace().await else {
            return;
        };
        let input = InvitesInput {
            team_ids: Some(vec![Uuid::now_v7()]),
            ..by_email("x@example.com")
        };
        let sent = invite(&w, &input).await;
        assert_eq!(
            refusal(&sent),
            ("Pick teams from this workspace", Some("teamIds"))
        );
        done(db, w).await;
    }
}

mod checking_the_invitations {
    use super::*;

    #[tokio::test]
    async fn refuses_an_address_that_is_not_one_naming_the_row() {
        let Some((db, w)) = a_workspace().await else {
            return;
        };
        let sent = invite(&w, &by_email("not an email")).await;
        assert_eq!(
            refusal(&sent),
            ("Enter a valid email", Some("invites.0.email"))
        );
        done(db, w).await;
    }

    #[tokio::test]
    async fn needs_an_address_or_a_username_but_not_both() {
        let Some((db, w)) = a_workspace().await else {
            return;
        };
        let both = InvitesInput {
            invites: vec![InviteInput {
                email: Some("ada@example.com".into()),
                username: Some("ada".into()),
                role: "member".into(),
            }],
            team_ids: None,
        };
        let sent = invite(&w, &both).await;
        assert_eq!(
            refusal(&sent),
            ("Give an email or a username", Some("invites.0"))
        );
        done(db, w).await;
    }

    #[tokio::test]
    async fn never_invites_anyone_as_an_owner() {
        let Some((db, w)) = a_workspace().await else {
            return;
        };
        let mut input = by_email("ada@example.com");
        input.invites[0].role = "owner".into();
        let sent = invite(&w, &input).await;
        assert_eq!(refusal(&sent).1, Some("invites.0.role"));
        done(db, w).await;
    }

    #[tokio::test]
    async fn invites_at_least_one_and_at_most_fifty_people_at_once() {
        let Some((db, w)) = a_workspace().await else {
            return;
        };
        let none = InvitesInput::default();
        assert_eq!(
            refusal(&invite(&w, &none).await),
            (
                "Too small: expected array to have >=1 items",
                Some("invites")
            )
        );
        let many = InvitesInput {
            invites: (0..51)
                .map(|i| InviteInput {
                    email: Some(format!("p{i}@example.com")),
                    role: "member".into(),
                    ..InviteInput::default()
                })
                .collect(),
            team_ids: None,
        };
        assert_eq!(
            refusal(&invite(&w, &many).await),
            (
                "Too big: expected array to have <=50 items",
                Some("invites")
            )
        );
        done(db, w).await;
    }

    #[tokio::test]
    async fn stores_an_address_in_lowercase_and_returns_its_link_once() {
        let Some((db, w)) = a_workspace().await else {
            return;
        };
        let sent = invite(&w, &by_email("Ada@Example.COM"))
            .await
            .expect("sent");
        assert_eq!(sent.invited, ["ada@example.com"]);
        assert_eq!(sent.workspace_name, "Inviting");
        assert_eq!(sent.inviter_name, "Owner");
        let token = &sent.tokens[0].token;
        assert_eq!(token.len(), 32);
        let stored: String =
            sqlx::query_scalar("select token_hash from invitation where email = $1")
                .bind("ada@example.com")
                .fetch_one(&w.pool)
                .await
                .expect("an invitation");
        assert_ne!(&stored, token);
        assert_eq!(stored.len(), 64);
        done(db, w).await;
    }

    #[tokio::test]
    async fn refreshes_a_pending_invitation_instead_of_adding_another() {
        let Some((db, w)) = a_workspace().await else {
            return;
        };
        let first = invite(&w, &by_email("ada@example.com"))
            .await
            .expect("sent");
        let second = invite(&w, &by_email("ada@example.com"))
            .await
            .expect("sent again");
        assert_ne!(first.tokens[0].token, second.tokens[0].token);
        let count: i64 = sqlx::query_scalar(
            "select count(*) from invitation where workspace_id = $1 and email = 'ada@example.com'",
        )
        .bind(w.workspace_id)
        .fetch_one(&w.pool)
        .await
        .expect("a count");
        assert_eq!(count, 1);
        done(db, w).await;
    }
}

mod by_username {
    use super::*;

    #[tokio::test]
    async fn invites_the_account_under_its_handle() {
        let Some((db, w)) = a_workspace().await else {
            return;
        };
        someone_called(&w, "Picked", "picked").await;
        let sent = invite(&w, &by_username("@Picked")).await;
        assert_eq!(
            refusal(&sent).0,
            "Lowercase letters, numbers, dots, dashes and underscores only"
        );
        let sent = invite(&w, &by_username("Picked")).await.expect("sent");
        assert_eq!(sent.invited, ["@picked"]);
        done(db, w).await;
    }

    #[tokio::test]
    async fn lists_the_invitation_by_account_keeping_its_address_hidden() {
        let Some((db, w)) = a_workspace().await else {
            return;
        };
        let p = someone_called(&w, "Picked", "picked").await;
        invite(&w, &by_username("picked")).await.expect("sent");
        let mut conn = w.pool.acquire().await.expect("a connection");
        let listed = list_invitations(&mut conn, &w.owner.ctx(), w.workspace_id)
            .await
            .expect("the list");
        assert_eq!(listed.len(), 1);
        assert_eq!(listed[0].email, None);
        assert_eq!(listed[0].user.as_ref().map(|u| u.id), Some(p.id));
        assert_eq!(
            serde_json::to_value(&listed[0]).expect("json")["email"],
            Value::Null
        );
        drop(conn);
        done(db, w).await;
    }

    #[tokio::test]
    async fn refuses_an_unknown_username_naming_it() {
        let Some((db, w)) = a_workspace().await else {
            return;
        };
        let sent = invite(&w, &by_username("nobody-xyz")).await;
        assert_eq!(
            refusal(&sent),
            ("Nobody here is called @nobody-xyz", Some("invites"))
        );
        done(db, w).await;
    }

    #[tokio::test]
    async fn skips_someone_who_is_already_a_member() {
        let Some((db, w)) = a_workspace().await else {
            return;
        };
        let p = someone_called(&w, "Joined", "joined").await;
        invite(&w, &by_username("joined")).await.expect("sent");
        let id = pending(&w, &unverified(&p)).await[0].invitation.id;
        accept_invitation(&w.pool, &p.ctx(), &InvitationRef::Id(id))
            .await
            .expect("joined");
        let again = invite(&w, &by_username("joined")).await.expect("sent");
        assert_eq!(again.invited, Vec::<String>::new());
        assert_eq!(again.skipped, ["@joined"]);
        done(db, w).await;
    }

    /// Picked was invited by username, then changed their address, and Thief took the old one.
    async fn a_moved_address() -> Option<(FreshDatabase, World, Person, Person, Uuid)> {
        let (db, w) = a_workspace().await?;
        let picked = someone_called(&w, "Picked", "picked").await;
        let thief = w.an_outsider("Thief").await;
        invite(&w, &by_username("picked")).await.expect("sent");
        let id = pending(&w, &unverified(&picked)).await[0].invitation.id;
        for (who, email) in [
            (&picked, format!("moved.{}", picked.email)),
            (&thief, picked.email.clone()),
        ] {
            sqlx::query(r#"update "user" set email = $2 where id = $1"#)
                .bind(who.id)
                .bind(email)
                .execute(&w.pool)
                .await
                .expect("a new address");
        }
        Some((db, w, picked, thief, id))
    }

    #[tokio::test]
    async fn shows_nothing_to_the_addresss_new_holder() {
        let Some((db, w, picked, thief, _)) = a_moved_address().await else {
            return;
        };
        let holder = InvitationUser {
            id: thief.id,
            email: picked.email.clone(),
            email_verified: true,
        };
        assert_eq!(pending(&w, &holder).await, vec![]);
        done(db, w).await;
    }

    #[tokio::test]
    async fn refuses_the_addresss_new_holder_accepting_it() {
        let Some((db, w, _, thief, id)) = a_moved_address().await else {
            return;
        };
        let taken = accept_invitation(&w.pool, &thief.ctx(), &InvitationRef::Id(id)).await;
        assert_eq!(outcome(&taken), "forbidden");
        done(db, w).await;
    }

    #[tokio::test]
    async fn lets_the_picked_account_answer_it_even_without_a_verified_address() {
        let Some((db, w, picked, _, id)) = a_moved_address().await else {
            return;
        };
        let me = InvitationUser {
            email: format!("moved.{}", picked.email),
            ..unverified(&picked)
        };
        let mine = pending(&w, &me).await;
        assert_eq!(mine.len(), 1);
        assert_eq!((mine[0].invitation.id, mine[0].can_join), (id, true));
        done(db, w).await;
    }

    #[tokio::test]
    async fn joins_the_picked_account_without_counting_its_address_as_verified() {
        let Some((db, w, picked, _, id)) = a_moved_address().await else {
            return;
        };
        let joined = accept_invitation(&w.pool, &picked.ctx(), &InvitationRef::Id(id))
            .await
            .expect("joined");
        assert!(joined.joined);
        let verified: bool =
            sqlx::query_scalar(r#"select email_verified from "user" where id = $1"#)
                .bind(picked.id)
                .fetch_one(&w.pool)
                .await
                .expect("the user");
        assert!(!verified);
        done(db, w).await;
    }
}

mod searching_for_people_to_invite {
    use super::*;

    /// Grace, who finished her profile, as `@zed_grace`.
    async fn grace(w: &World) -> Person {
        let p = someone_called(w, "Grace", "zed_grace").await;
        sqlx::query(
            r#"update "user" set name = 'Grace Hopper', profile_completed_at = now() where id = $1"#,
        )
        .bind(p.id)
        .execute(&w.pool)
        .await
        .expect("a profile");
        p
    }

    async fn search(w: &World, q: &str) -> Vec<clyra_commands::InvitablePerson> {
        let mut conn = w.pool.acquire().await.expect("a connection");
        search_invitable(&mut conn, &w.owner.ctx(), w.workspace_id, q)
            .await
            .expect("results")
    }

    #[tokio::test]
    async fn finds_people_by_the_start_of_their_username_without_their_address() {
        let Some((db, w)) = a_workspace().await else {
            return;
        };
        let grace = grace(&w).await;
        let found = search(&w, " @ZED_gra ").await;
        assert_eq!(found.len(), 1);
        let json = serde_json::to_value(&found[0]).expect("json");
        assert_eq!(
            json,
            serde_json::json!({
                "id": grace.id, "name": "Grace Hopper", "username": "zed_grace",
                "image": null, "status": null,
            })
        );
        done(db, w).await;
    }

    #[tokio::test]
    async fn finds_people_by_any_word_of_their_name() {
        let Some((db, w)) = a_workspace().await else {
            return;
        };
        grace(&w).await;
        assert_eq!(search(&w, "hopp").await.len(), 1);
        done(db, w).await;
    }

    #[tokio::test]
    async fn finds_nothing_for_a_single_letter() {
        let Some((db, w)) = a_workspace().await else {
            return;
        };
        grace(&w).await;
        assert_eq!(search(&w, "z").await, vec![]);
        done(db, w).await;
    }

    #[tokio::test]
    async fn treats_wildcards_as_text() {
        let Some((db, w)) = a_workspace().await else {
            return;
        };
        grace(&w).await;
        assert_eq!(search(&w, "___").await, vec![]);
        assert_eq!(search(&w, "%%").await, vec![]);
        done(db, w).await;
    }

    #[tokio::test]
    async fn refuses_members() {
        let Some((db, w)) = a_workspace().await else {
            return;
        };
        let member = w.a_person("Member", Role::Member).await;
        let mut conn = w.pool.acquire().await.expect("a connection");
        let found = search_invitable(&mut conn, &member.ctx(), w.workspace_id, "gr").await;
        assert_eq!(outcome(&found), "forbidden");
        drop(conn);
        done(db, w).await;
    }

    #[tokio::test]
    async fn never_ties_an_invitation_by_address_to_the_account() {
        let Some((db, w)) = a_workspace().await else {
            return;
        };
        let grace = grace(&w).await;
        invite(&w, &by_email(&grace.email)).await.expect("sent");
        assert_eq!(search(&w, "zed_grace").await[0].status, None);
        done(db, w).await;
    }

    #[tokio::test]
    async fn shows_an_invitation_by_username_then_the_membership() {
        let Some((db, w)) = a_workspace().await else {
            return;
        };
        let grace = grace(&w).await;
        invite(&w, &by_username("zed_grace")).await.expect("sent");
        assert_eq!(
            search(&w, "zed_grace").await[0].status.as_deref(),
            Some("invited")
        );
        let id = pending(&w, &unverified(&grace)).await[0].invitation.id;
        accept_invitation(&w.pool, &grace.ctx(), &InvitationRef::Id(id))
            .await
            .expect("joined");
        assert_eq!(
            search(&w, "zed_grace").await[0].status.as_deref(),
            Some("member")
        );
        done(db, w).await;
    }
}
