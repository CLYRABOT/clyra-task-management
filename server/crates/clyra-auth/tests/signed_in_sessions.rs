//! Signed-in sessions: a person signed in through Better Auth (Node) is signed in here too, and
//! nobody else is.

use clyra_auth::{SessionCookie, session_of};
use clyra_testing::FreshDatabase;
use http::HeaderMap;

const SECRET: &str = "test-secret-key-that-is-32-chars!!";
/// Signed by Node's crypto exactly as Better Auth signs it (HMAC-SHA256, base64, URI-encoded).
const ALICE_COOKIE: &str =
    "tok-alice-1234567890.Y9a5Cnn%2F0wyoQTnJAFAtYHgFbSHtt1ys%2Fvi584CP4%2Fk%3D";
const ALICE_TOKEN: &str = "tok-alice-1234567890";

fn with_cookie(value: &str) -> HeaderMap {
    let mut h = HeaderMap::new();
    h.insert(
        "cookie",
        format!("theme=dark; {value}; other=1")
            .parse()
            .expect("a header"),
    );
    h
}
fn dev() -> SessionCookie {
    SessionCookie::new("http://localhost:5183", SECRET)
}

mod the_cookie {
    use super::*;

    #[test]
    fn accepts_a_session_cookie_better_auth_signed() {
        let h = with_cookie(&format!("better-auth.session_token={ALICE_COOKIE}"));
        assert_eq!(dev().token(&h).as_deref(), Some(ALICE_TOKEN));
    }

    #[test]
    fn refuses_a_cookie_signed_with_another_secret() {
        let other = SessionCookie::new(
            "http://localhost:5183",
            "another-secret-key-32-characters!!",
        );
        let h = with_cookie(&format!("better-auth.session_token={ALICE_COOKIE}"));
        assert_eq!(other.token(&h), None);
    }

    #[test]
    fn refuses_a_token_swapped_under_a_valid_signature() {
        let forged = ALICE_COOKIE.replace("alice", "mallory");
        assert_eq!(
            dev().token(&with_cookie(&format!("better-auth.session_token={forged}"))),
            None
        );
    }

    #[test]
    fn refuses_an_unsigned_token() {
        assert_eq!(
            dev().token(&with_cookie(
                "better-auth.session_token=tok-alice-1234567890"
            )),
            None
        );
    }

    #[test]
    fn reads_the_secure_cookie_when_the_app_is_served_over_https() {
        let secure = SessionCookie::new("https://clyra.example.com", SECRET);
        let h = with_cookie(&format!(
            "__Secure-better-auth.session_token={ALICE_COOKIE}"
        ));
        assert_eq!(secure.token(&h).as_deref(), Some(ALICE_TOKEN));
        // and ignores the plain one there, as Better Auth does
        let plain = with_cookie(&format!("better-auth.session_token={ALICE_COOKIE}"));
        assert_eq!(secure.token(&plain), None);
    }

    #[test]
    fn has_no_session_without_the_cookie() {
        assert_eq!(dev().token(&HeaderMap::new()), None);
    }
}

mod the_session {
    use super::*;

    /// A database with Alice, whose session expires in `expires_in`.
    async fn alice_signed_in(
        expires_in: &str,
    ) -> Option<(FreshDatabase, clyra_db::PgPool, String)> {
        let db = FreshDatabase::create().await?;
        clyra_db::migrate(&db.url).await.expect("migrated");
        let pool = clyra_db::connect(&db.url, 2).expect("a postgres URL");
        let user = uuid::Uuid::now_v7().to_string();
        sqlx::query(r#"insert into "user" (id, name, email, username) values ($1::uuid, 'Alice', 'alice@example.com', 'alice')"#)
            .bind(&user)
            .execute(&pool)
            .await
            .expect("user");
        sqlx::query(
            "insert into session (id, token, user_id, expires_at, login_method)
             values ($1::uuid, $2, $3::uuid, now() + $4::interval, 'google')",
        )
        .bind(uuid::Uuid::now_v7().to_string())
        .bind(ALICE_TOKEN)
        .bind(&user)
        .bind(expires_in)
        .execute(&pool)
        .await
        .expect("session");
        Some((db, pool, user))
    }

    #[tokio::test]
    async fn knows_who_is_signed_in_and_how() {
        let Some((db, pool, alice)) = alice_signed_in("1 day").await else {
            return;
        };
        let who = session_of(
            &pool,
            &dev(),
            &with_cookie(&format!("better-auth.session_token={ALICE_COOKIE}")),
        )
        .await
        .expect("queried")
        .expect("signed in");
        assert_eq!(who.principal_id, alice);
        assert_eq!(who.login_method.as_deref(), Some("google"));
        pool.close().await;
        db.drop_now().await;
    }

    #[tokio::test]
    async fn treats_an_expired_session_as_signed_out() {
        let Some((db, pool, _)) = alice_signed_in("-1 minute").await else {
            return;
        };
        let who = session_of(
            &pool,
            &dev(),
            &with_cookie(&format!("better-auth.session_token={ALICE_COOKIE}")),
        )
        .await
        .expect("queried");
        assert_eq!(who, None);
        pool.close().await;
        db.drop_now().await;
    }

    #[tokio::test]
    async fn treats_a_revoked_session_as_signed_out() {
        let Some((db, pool, _)) = alice_signed_in("1 day").await else {
            return;
        };
        sqlx::query("delete from session")
            .execute(&pool)
            .await
            .expect("revoked");
        let who = session_of(
            &pool,
            &dev(),
            &with_cookie(&format!("better-auth.session_token={ALICE_COOKIE}")),
        )
        .await
        .expect("queried");
        assert_eq!(who, None);
        pool.close().await;
        db.drop_now().await;
    }
}
