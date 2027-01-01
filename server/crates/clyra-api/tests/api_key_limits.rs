//! What a personal API key may call at all, before any command looks at it (`keyMayCall`), and
//! where a request is recorded as coming from. No database.

use std::net::SocketAddr;

use axum::extract::ConnectInfo;
use axum::http::{HeaderMap, Method};
use clyra_api::{key_may_call, request_info};
use clyra_domain::{ApiKeyGrant, ApiKeyScope};
use uuid::Uuid;

fn key(scope: ApiKeyScope) -> ApiKeyGrant {
    ApiKeyGrant {
        id: Uuid::nil(),
        workspace_id: Uuid::from_u128(7),
        scope,
        team_ids: None,
    }
}

fn in_its_workspace(rest: &str) -> String {
    format!("/api/v1/workspaces/{}{rest}", Uuid::from_u128(7))
}

#[test]
fn a_read_key_only_reads() {
    let read = key(ApiKeyScope::Read);
    assert!(key_may_call(
        &read,
        &Method::GET,
        &in_its_workspace("/members")
    ));
    assert!(key_may_call(
        &read,
        &Method::HEAD,
        &in_its_workspace("/members")
    ));
    assert!(!key_may_call(
        &read,
        &Method::POST,
        &in_its_workspace("/teams")
    ));
    assert!(!key_may_call(&read, &Method::POST, "/api/v1/uploads"));
}

#[test]
fn a_key_stays_in_its_own_workspace() {
    let write = key(ApiKeyScope::Write);
    assert!(key_may_call(
        &write,
        &Method::POST,
        &in_its_workspace("/teams")
    ));
    let other = format!("/api/v1/workspaces/{}/teams", Uuid::from_u128(8));
    assert!(!key_may_call(&write, &Method::GET, &other));
    assert!(!key_may_call(
        &write,
        &Method::GET,
        "/api/v1/workspaces/check-url"
    ));
    assert!(!key_may_call(&write, &Method::POST, "/api/v1/workspaces"));
}

#[test]
fn a_key_never_manages_keys_or_the_account() {
    let admin = key(ApiKeyScope::Admin);
    assert!(!key_may_call(
        &admin,
        &Method::GET,
        &in_its_workspace("/api-keys")
    ));
    assert!(!key_may_call(&admin, &Method::PATCH, "/api/v1/me/profile"));
    assert!(!key_may_call(&admin, &Method::PATCH, "/api/v1/me"));
    assert!(!key_may_call(
        &admin,
        &Method::POST,
        "/api/v1/invitations/accept"
    ));
}

#[test]
fn a_key_may_read_who_it_is_and_use_files() {
    let write = key(ApiKeyScope::Write);
    assert!(key_may_call(&write, &Method::GET, "/api/v1/me"));
    assert!(key_may_call(
        &write,
        &Method::GET,
        "/api/v1/audit/event-types"
    ));
    assert!(key_may_call(&write, &Method::POST, "/api/v1/uploads"));
    assert!(key_may_call(&write, &Method::GET, "/api/v1/attachments/a1"));
    assert!(key_may_call(
        &write,
        &Method::GET,
        "/api/v1/attachments/a1/file.png"
    ));
    assert!(!key_may_call(
        &write,
        &Method::GET,
        "/api/v1/attachments/a1/b/c"
    ));
    assert!(!key_may_call(
        &write,
        &Method::DELETE,
        "/api/v1/attachments/a1"
    ));
}

fn headers(pairs: &[(&'static str, &str)]) -> HeaderMap {
    let mut map = HeaderMap::new();
    for (name, value) in pairs {
        map.insert(*name, value.parse().expect("a header value"));
    }
    map
}

#[test]
fn the_client_is_the_first_forwarded_hop_else_the_real_ip_else_the_socket() {
    let peer = ConnectInfo(SocketAddr::from(([127, 0, 0, 1], 9)));
    let ip = |h: &HeaderMap| request_info(h, Some(&peer)).ip;
    assert_eq!(ip(&headers(&[])).as_deref(), Some("127.0.0.1"));
    assert_eq!(
        ip(&headers(&[("x-real-ip", "10.0.0.2")])).as_deref(),
        Some("10.0.0.2")
    );
    assert_eq!(
        ip(&headers(&[
            ("x-real-ip", "10.0.0.2"),
            ("x-forwarded-for", " 203.0.113.9 , 10.0.0.1")
        ]))
        .as_deref(),
        Some("203.0.113.9")
    );
}

#[test]
fn an_ipv4_peer_seen_over_ipv6_is_recorded_as_ipv4() {
    let mapped: SocketAddr = "[::ffff:192.0.2.4]:80".parse().expect("an address");
    let info = request_info(&HeaderMap::new(), Some(&ConnectInfo(mapped)));
    assert_eq!(info.ip.as_deref(), Some("192.0.2.4"));
}

#[test]
fn a_long_user_agent_is_cut_to_500_characters() {
    let long = "a".repeat(600);
    let info = request_info(&headers(&[("user-agent", &long)]), None);
    assert_eq!(info.user_agent.map(|ua| ua.len()), Some(500));
    assert_eq!(info.ip, None);
}
