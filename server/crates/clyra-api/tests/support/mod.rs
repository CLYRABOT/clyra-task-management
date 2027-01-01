//! Calling the API as a browser or a script would: over the router, signed in with a session
//! cookie signed as Better Auth signs it, or with a personal API key.
#![allow(dead_code, reason = "each test file uses a different part of the kit")]

use axum::Router;
use axum::body::Body;
use axum::http::{Method, Request, StatusCode};
use base64::Engine as _;
use clyra_api::{ApiState, router};
use clyra_auth::SessionCookie;
use clyra_testing::Person;
use hmac::{Hmac, Mac};
use http_body_util::BodyExt as _;
use serde_json::Value;
use sha2::{Digest, Sha256};
use sqlx::PgPool;
use tower::ServiceExt as _;
use uuid::Uuid;

pub const SECRET: &str = "test-secret-key-that-is-32-chars!!";
pub const APP_URL: &str = "http://localhost:5183";

/// How a request proves who sends it.
#[derive(Debug, Clone)]
pub enum As {
    Nobody,
    Cookie(String),
    Key(String),
}

pub fn app(pool: &PgPool, invite_emails: bool) -> Router {
    router(ApiState {
        pool: pool.clone(),
        cookie: SessionCookie::new(APP_URL, SECRET),
        base_url: APP_URL.into(),
        invite_emails,
    })
}

/// A session for `person`, signed in with `method`: the cookie to send.
pub async fn signed_in(pool: &PgPool, person: &Person, method: &str) -> As {
    let token = format!("tok-{}", Uuid::now_v7().simple());
    sqlx::query(
        "insert into session (id, token, user_id, expires_at, login_method)
         values ($1, $2, $3, now() + interval '1 hour', $4)",
    )
    .bind(Uuid::now_v7())
    .bind(&token)
    .bind(person.id)
    .bind(method)
    .execute(pool)
    .await
    .expect("a session");
    As::Cookie(cookie_for(&token, SECRET))
}

pub fn cookie_for(token: &str, secret: &str) -> String {
    let mut mac = Hmac::<Sha256>::new_from_slice(secret.as_bytes()).expect("any key length");
    mac.update(token.as_bytes());
    let signature = base64::engine::general_purpose::STANDARD.encode(mac.finalize().into_bytes());
    let value = format!("{token}.{signature}");
    let encoded = percent_encoding::utf8_percent_encode(&value, percent_encoding::NON_ALPHANUMERIC);
    format!("better-auth.session_token={encoded}")
}

/// What a key is like.
#[derive(Debug, Clone, Copy)]
pub struct KeySetup<'a> {
    pub scope: &'a str,
    pub expired: bool,
    pub revoked: bool,
}

pub const WRITE_KEY: KeySetup<'static> = KeySetup {
    scope: "write",
    expired: false,
    revoked: false,
};

/// A personal API key of `person` in `workspace`: the secret to send.
pub async fn a_key(pool: &PgPool, workspace: Uuid, person: &Person, setup: KeySetup<'_>) -> As {
    let secret = format!("clyra_{}", Uuid::now_v7().simple());
    let hash = Sha256::digest(secret.as_bytes())
        .iter()
        .fold(String::new(), |mut hex, b| {
            use std::fmt::Write as _;
            let _ = write!(hex, "{b:02x}");
            hex
        });
    sqlx::query(
        "insert into api_key (id, workspace_id, principal_id, label, scope, token_hash, prefix,
                              expires_at, revoked_at)
         values ($1, $2, $3, 'Script', $4, $5, 'clyra_',
                 case when $6 then now() - interval '1 minute' end,
                 case when $7 then now() end)",
    )
    .bind(Uuid::now_v7())
    .bind(workspace)
    .bind(person.id)
    .bind(setup.scope)
    .bind(hash)
    .bind(setup.expired)
    .bind(setup.revoked)
    .execute(pool)
    .await
    .expect("a key");
    As::Key(secret)
}

/// An answer: its status and JSON body (Null when there is none).
#[derive(Debug)]
pub struct Answer {
    pub status: StatusCode,
    pub body: Value,
}

impl Answer {
    /// The refusal's `(code, message)`.
    pub fn refusal(&self) -> (&str, &str) {
        (
            self.body["error"]["code"].as_str().unwrap_or_default(),
            self.body["error"]["message"].as_str().unwrap_or_default(),
        )
    }
}

pub async fn call(
    app: &Router,
    method: Method,
    path: &str,
    who: &As,
    body: Option<Value>,
) -> Answer {
    call_with(app, method, path, who, body, &[]).await
}

pub async fn call_with(
    app: &Router,
    method: Method,
    path: &str,
    who: &As,
    body: Option<Value>,
    headers: &[(&str, &str)],
) -> Answer {
    let mut req = Request::builder().method(method).uri(path);
    match who {
        As::Nobody => {}
        As::Cookie(cookie) => req = req.header("cookie", cookie),
        As::Key(secret) => req = req.header("authorization", format!("Bearer {secret}")),
    }
    for (name, value) in headers {
        req = req.header(*name, *value);
    }
    let body = match body {
        Some(v) => {
            req = req.header("content-type", "application/json");
            Body::from(v.to_string())
        }
        None => Body::empty(),
    };
    let res = app
        .clone()
        .oneshot(req.body(body).expect("a request"))
        .await
        .expect("an answer");
    let (parts, body) = res.into_parts();
    let bytes = body.collect().await.expect("a body").to_bytes();
    Answer {
        status: parts.status,
        body: if bytes.is_empty() {
            Value::Null
        } else {
            serde_json::from_slice(&bytes).expect("a JSON body")
        },
    }
}
