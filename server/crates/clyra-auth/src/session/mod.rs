use base64::Engine as _;
use base64::engine::general_purpose::STANDARD;
use hmac::{Hmac, Mac};
use http::HeaderMap;
use http::header::COOKIE;
use percent_encoding::percent_decode_str;
use sha2::Sha256;
use sqlx::PgPool;

/// Who a request belongs to: a signed-in principal, the session it came with, and how that
/// session signed in (checked against workspace sign-in restrictions).
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct Who {
    pub principal_id: String,
    pub session_id: String,
    /// `session.login_method` as Better Auth recorded it.
    pub login_method: Option<String>,
}

/// The session cookie as Better Auth names and signs it.
#[derive(Clone)]
pub struct SessionCookie {
    name: &'static str,
    secret: Vec<u8>,
}

// The secret stays out of logs.
impl std::fmt::Debug for SessionCookie {
    fn fmt(&self, f: &mut std::fmt::Formatter<'_>) -> std::fmt::Result {
        f.debug_struct("SessionCookie")
            .field("name", &self.name)
            .finish_non_exhaustive()
    }
}

impl SessionCookie {
    /// For an app served at `app_url` (`CLYRA_URL`), signed with `secret` (`CLYRA_SECRET_KEY`).
    /// Over https Better Auth adds the `__Secure-` prefix, which browsers only accept there.
    pub fn new(app_url: &str, secret: &str) -> Self {
        let name = if app_url.starts_with("https://") {
            "__Secure-better-auth.session_token"
        } else {
            "better-auth.session_token"
        };
        Self {
            name,
            secret: secret.as_bytes().to_vec(),
        }
    }

    /// The session token, when the request carries a cookie this server signed.
    pub fn token(&self, headers: &HeaderMap) -> Option<String> {
        let value = headers
            .get_all(COOKIE)
            .iter()
            .filter_map(|h| h.to_str().ok())
            .flat_map(|h| h.split(';'))
            .filter_map(|pair| pair.trim().split_once('='))
            .find(|(name, _)| *name == self.name)
            .map(|(_, v)| v)?;
        let value = percent_decode_str(value).decode_utf8().ok()?;
        let (token, signature) = value.rsplit_once('.')?;
        // Better Auth's own check: a base64 HMAC-SHA256 is 44 characters ending in '='.
        if token.is_empty() || signature.len() != 44 || !signature.ends_with('=') {
            return None;
        }
        let signature = STANDARD.decode(signature).ok()?;
        let mut mac = Hmac::<Sha256>::new_from_slice(&self.secret).ok()?;
        mac.update(token.as_bytes());
        // Constant time, so the signature can't be guessed byte by byte.
        mac.verify_slice(&signature).ok()?;
        Some(token.to_owned())
    }
}

/// The signed-in principal behind a request, or None: no cookie, a forged one, or a session
/// that expired or was revoked (revoking deletes the row).
pub async fn session_of(
    pool: &PgPool,
    cookie: &SessionCookie,
    headers: &HeaderMap,
) -> Result<Option<Who>, sqlx::Error> {
    let Some(token) = cookie.token(headers) else {
        return Ok(None);
    };
    let row: Option<(String, String, Option<String>)> = sqlx::query_as(
        r#"select s.id::text, s.user_id::text, s.login_method
             from session s join "user" u on u.id = s.user_id
            where s.token = $1 and s.expires_at > now()"#,
    )
    .bind(token)
    .fetch_optional(pool)
    .await?;
    Ok(row.map(|(session_id, principal_id, login_method)| Who {
        principal_id,
        session_id,
        login_method,
    }))
}
