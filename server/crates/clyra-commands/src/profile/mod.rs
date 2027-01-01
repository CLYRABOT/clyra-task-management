//! A person's own account (`profile.ts` in `packages/commands`): name and picture, time zone,
//! appearance settings and username. Teammates see the name, picture, time zone and username
//! through each workspace's sync stream, so a change goes to every workspace the person is in.

use clyra_domain::{
    Accent, Appearance, Density, Font, Layout, Preferences, TEAM_ORDER_MAX, is_uuid, js_len,
    person_name, time_zone, too_big, too_many_items, username,
};
use serde::{Deserialize, Serialize};
use serde_json::{Value, json};
use sqlx::{PgConnection, PgPool};
use uuid::Uuid;

use crate::models::{USER, iso};
use crate::{
    ActionKind, CommandContext, CommandError, ErrorCode, Patch, PendingAction, append_sync_actions,
    groups, is_unique_violation_of,
};

/// What the profile step of onboarding and Settings → Profile send.
#[derive(Debug, Clone, Default, PartialEq, Eq, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct ProfileInput {
    pub first_name: String,
    pub last_name: String,
    /// Required, but may be `null` to remove the picture.
    #[serde(default)]
    pub image: Patch<String>,
    pub product_updates: bool,
}

/// The person's user row after a profile change.
#[derive(Debug, Clone, PartialEq, Serialize, sqlx::FromRow)]
#[serde(rename_all = "camelCase")]
pub struct Profile {
    pub id: Uuid,
    pub name: String,
    pub email: String,
    pub username: String,
    pub email_verified: bool,
    pub image: Option<String>,
    pub time_zone: Option<String>,
    pub profile_completed_at: Option<String>,
    pub product_updates: bool,
    pub preferences: Value,
    pub notification_preferences: Value,
    pub created_at: String,
    pub updated_at: String,
}

/// A time zone as the browser reports it.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct TimeZoneInput {
    pub time_zone: String,
}

/// A change to the appearance settings: a field left out keeps its stored value.
#[derive(Debug, Clone, Default, PartialEq, Eq, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct PreferencesPatch {
    pub appearance: Option<String>,
    pub accent: Option<String>,
    pub density: Option<String>,
    pub layout: Option<String>,
    pub font: Option<String>,
    pub full_names: Option<bool>,
    pub team_order: Option<Vec<String>>,
    pub document_authors: Option<bool>,
    pub document_pins_hint_dismissed: Option<bool>,
    pub branch_copy_starts: Option<bool>,
}

/// Whether a username is free, as it would be stored.
#[derive(Debug, Clone, PartialEq, Eq, Serialize)]
pub struct UsernameCheck {
    pub username: String,
    pub available: bool,
}

/// The username someone holds after changing it.
#[derive(Debug, Clone, PartialEq, Eq, Serialize)]
pub struct UsernameChange {
    pub username: String,
}

fn user_not_found() -> CommandError {
    CommandError::not_found("User not found")
}

/// Sends `data` about the person to each workspace they belong to, one workspace at a time in
/// id order, so two changes to the same person take their workspaces' locks in one order.
async fn tell_teammates(
    conn: &mut PgConnection,
    ctx: &CommandContext,
    changes: Vec<(Uuid, Value)>,
) -> Result<(), CommandError> {
    let me = ctx.who.principal_id;
    for (workspace_id, data) in changes {
        let action = PendingAction {
            model: USER.name,
            model_id: me,
            action: ActionKind::Update,
            groups: vec![groups::workspace(workspace_id)],
            data: Some(data),
        };
        append_sync_actions(conn, workspace_id, Some(me), &[action], ctx.client_tx_id).await?;
    }
    Ok(())
}

/// The same change for every workspace the person is in.
async fn in_each_workspace(
    conn: &mut PgConnection,
    principal_id: Uuid,
    data: &Value,
) -> Result<Vec<(Uuid, Value)>, CommandError> {
    let workspaces: Vec<Uuid> = sqlx::query_scalar(
        "select workspace_id from member where principal_id = $1 order by workspace_id",
    )
    .bind(principal_id)
    .fetch_all(&mut *conn)
    .await?;
    Ok(workspaces.into_iter().map(|w| (w, data.clone())).collect())
}

/// The checked profile: full name, picture, product updates; in the schema's field order.
fn checked_profile(input: &ProfileInput) -> Result<(String, Option<String>), CommandError> {
    let first =
        person_name(&input.first_name).map_err(|m| CommandError::validation("firstName", m))?;
    let last =
        person_name(&input.last_name).map_err(|m| CommandError::validation("lastName", m))?;
    let image = match &input.image {
        Patch::Keep => {
            return Err(CommandError::validation(
                "image",
                "Invalid input: expected string, received undefined",
            ));
        }
        Patch::Set(image) => image.clone(),
    };
    if image.as_deref().is_some_and(|i| js_len(i) > 500) {
        return Err(CommandError::validation("image", too_big(500)));
    }
    Ok((format!("{first} {last}"), image))
}

/// Sets the person's name, picture and product-update choice, and marks the profile step of
/// onboarding done.
pub async fn update_profile(
    pool: &PgPool,
    ctx: &CommandContext,
    input: &ProfileInput,
) -> Result<Profile, CommandError> {
    let (name, image) = checked_profile(input)?;
    let me = ctx.who.principal_id;
    let mut tx = pool.begin().await?;
    let conn = &mut *tx;
    let profile: Option<Profile> = sqlx::query_as(&format!(
        r#"update "user" set name = $2, image = $3, product_updates = $4,
                  profile_completed_at = now(), updated_at = now()
            where id = $1
        returning id, name, email, username, email_verified, image, time_zone,
                  {} as profile_completed_at, product_updates, preferences,
                  notification_preferences, {} as created_at, {} as updated_at"#,
        iso("profile_completed_at"),
        iso("created_at"),
        iso("updated_at"),
    ))
    .bind(me)
    .bind(&name)
    .bind(&image)
    .bind(input.product_updates)
    .fetch_optional(&mut *conn)
    .await?;
    let profile = profile.ok_or_else(user_not_found)?;
    let rows: Vec<(Uuid, Value)> = sqlx::query_as(&format!(
        r#"select t.workspace_id, {} from member t left join "user" u on u.id = t.principal_id
            where t.principal_id = $1 order by t.workspace_id"#,
        USER.value()
    ))
    .bind(me)
    .fetch_all(&mut *conn)
    .await?;
    tell_teammates(conn, ctx, rows).await?;
    tx.commit().await?;
    Ok(profile)
}

/// Records the time zone the person's browser reports, so teammates can see their local time.
/// Only a change writes and syncs.
pub async fn update_time_zone(
    pool: &PgPool,
    ctx: &CommandContext,
    input: &TimeZoneInput,
) -> Result<TimeZoneInput, CommandError> {
    let zone = time_zone(&input.time_zone).map_err(|m| CommandError::validation("timeZone", m))?;
    let me = ctx.who.principal_id;
    let mut tx = pool.begin().await?;
    let conn = &mut *tx;
    let current: Option<Option<String>> =
        sqlx::query_scalar(r#"select time_zone from "user" where id = $1 for update"#)
            .bind(me)
            .fetch_optional(&mut *conn)
            .await?;
    let current = current.ok_or_else(user_not_found)?;
    let answer = TimeZoneInput {
        time_zone: zone.to_owned(),
    };
    if current.as_deref() == Some(zone) {
        return Ok(answer);
    }
    sqlx::query(r#"update "user" set time_zone = $2, updated_at = now() where id = $1"#)
        .bind(me)
        .bind(zone)
        .execute(&mut *conn)
        .await?;
    let changes = in_each_workspace(conn, me, &json!({ "timeZone": zone })).await?;
    tell_teammates(conn, ctx, changes).await?;
    tx.commit().await?;
    Ok(answer)
}

fn pick<T>(
    value: Option<&String>,
    field: &str,
    parse: fn(&str) -> Result<T, String>,
) -> Result<Option<T>, CommandError> {
    value
        .map(|v| parse(v).map_err(|m| CommandError::validation(field, m)))
        .transpose()
}

/// The team order as Zod checks it: the list's size first, then each id.
fn checked_team_order(order: &[String]) -> Result<(), CommandError> {
    if order.len() > TEAM_ORDER_MAX {
        return Err(CommandError::validation(
            "teamOrder",
            too_many_items(TEAM_ORDER_MAX),
        ));
    }
    match order.iter().position(|id| !is_uuid(id)) {
        Some(i) => Err(CommandError::validation(
            format!("teamOrder.{i}"),
            "Invalid UUID",
        )),
        None => Ok(()),
    }
}

/// `patch` applied to `prefs`, checked in the schema's field order.
fn apply(mut prefs: Preferences, patch: &PreferencesPatch) -> Result<Preferences, CommandError> {
    if let Some(v) = pick(
        patch.appearance.as_ref(),
        "appearance",
        Appearance::parse_input,
    )? {
        prefs.appearance = v;
    }
    if let Some(v) = pick(patch.accent.as_ref(), "accent", Accent::parse_input)? {
        prefs.accent = v;
    }
    if let Some(v) = pick(patch.density.as_ref(), "density", Density::parse_input)? {
        prefs.density = v;
    }
    if let Some(v) = pick(patch.layout.as_ref(), "layout", Layout::parse_input)? {
        prefs.layout = v;
    }
    if let Some(v) = pick(patch.font.as_ref(), "font", Font::parse_input)? {
        prefs.font = v;
    }
    prefs.full_names = patch.full_names.unwrap_or(prefs.full_names);
    if let Some(order) = &patch.team_order {
        checked_team_order(order)?;
        prefs.team_order.clone_from(order);
    }
    prefs.document_authors = patch.document_authors.unwrap_or(prefs.document_authors);
    prefs.document_pins_hint_dismissed = patch
        .document_pins_hint_dismissed
        .unwrap_or(prefs.document_pins_hint_dismissed);
    prefs.branch_copy_starts = patch.branch_copy_starts.unwrap_or(prefs.branch_copy_starts);
    Ok(prefs)
}

/// Merges a change into the person's appearance settings and returns the full set. They are
/// private, so nothing syncs.
pub async fn update_preferences(
    pool: &PgPool,
    ctx: &CommandContext,
    patch: &PreferencesPatch,
) -> Result<Preferences, CommandError> {
    // Checked against the defaults first, so a bad change is refused before anything is locked.
    apply(Preferences::default(), patch)?;
    let me = ctx.who.principal_id;
    let mut tx = pool.begin().await?;
    let conn = &mut *tx;
    let stored: Option<Value> =
        sqlx::query_scalar(r#"select preferences from "user" where id = $1 for update"#)
            .bind(me)
            .fetch_optional(&mut *conn)
            .await?;
    let stored = stored.ok_or_else(user_not_found)?;
    let next = apply(Preferences::read(Some(&stored)), patch)?;
    sqlx::query(r#"update "user" set preferences = $2, updated_at = now() where id = $1"#)
        .bind(me)
        .bind(next.to_json())
        .execute(&mut *conn)
        .await?;
    tx.commit().await?;
    Ok(next)
}

fn checked_username(raw: &str) -> Result<String, CommandError> {
    username(raw).map_err(|m| CommandError::refused(ErrorCode::Validation, m))
}

/// Whether a username is free; the person's own counts as free. The format is checked first.
pub async fn check_username(
    conn: &mut PgConnection,
    ctx: &CommandContext,
    raw: &str,
) -> Result<UsernameCheck, CommandError> {
    let username = checked_username(raw)?;
    let holder: Option<Uuid> = sqlx::query_scalar(r#"select id from "user" where username = $1"#)
        .bind(&username)
        .fetch_optional(&mut *conn)
        .await?;
    let available = holder.is_none_or(|id| id == ctx.who.principal_id);
    Ok(UsernameCheck {
        username,
        available,
    })
}

/// Changes the person's username. It is unique across the server, so teammates in every
/// workspace see it.
pub async fn update_username(
    pool: &PgPool,
    ctx: &CommandContext,
    raw: &str,
) -> Result<UsernameChange, CommandError> {
    let username = checked_username(raw)?;
    let me = ctx.who.principal_id;
    let mut tx = pool.begin().await?;
    let conn = &mut *tx;
    let current: Option<String> =
        sqlx::query_scalar(r#"select username from "user" where id = $1 for update"#)
            .bind(me)
            .fetch_optional(&mut *conn)
            .await?;
    let answer = UsernameChange {
        username: username.clone(),
    };
    if current.ok_or_else(user_not_found)? == username {
        return Ok(answer);
    }
    let renamed =
        sqlx::query(r#"update "user" set username = $2, updated_at = now() where id = $1"#)
            .bind(me)
            .bind(&username)
            .execute(&mut *conn)
            .await
            .map_err(CommandError::from);
    match renamed {
        Err(e) if is_unique_violation_of(&e, Some("user_username_unique")) => {
            return Err(CommandError::conflict("That username is taken").on("username"));
        }
        other => other?,
    };
    let changes = in_each_workspace(conn, me, &json!({ "username": username })).await?;
    tell_teammates(conn, ctx, changes).await?;
    tx.commit().await?;
    Ok(answer)
}
