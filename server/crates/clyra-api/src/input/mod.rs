//! Reading what a request sends: JSON bodies, ids in the path, and the type words Zod uses in
//! its messages.

use axum::extract::{FromRequest, Request};
use bytes::Bytes;
use serde::de::DeserializeOwned;
use serde_json::{Value, json};
use uuid::Uuid;

use crate::error::ApiError;

/// A JSON body. A missing or unreadable body reads as `{}`, as the Node routes read it with
/// `.catch(() => ({}))`, so what is missing is reported by field.
#[derive(Debug, Clone)]
pub struct Body(pub Value);

impl<S: Send + Sync> FromRequest<S> for Body {
    type Rejection = ApiError;

    async fn from_request(req: Request, state: &S) -> Result<Self, ApiError> {
        let bytes = Bytes::from_request(req, state)
            .await
            .map_err(|_| ApiError::invalid(None, "Invalid input"))?;
        Ok(Self(
            serde_json::from_slice(&bytes).unwrap_or_else(|_| json!({})),
        ))
    }
}

impl Body {
    /// The body as a command's input. A field of the wrong type or a missing one is a
    /// validation refusal.
    pub fn input<T: DeserializeOwned>(self) -> Result<T, ApiError> {
        serde_json::from_value(self.0).map_err(|err| {
            let text = err.to_string();
            let field = text
                .strip_prefix("missing field `")
                .and_then(|rest| rest.split('`').next());
            ApiError::invalid(field, "Invalid input")
        })
    }

    /// One field of the body (Null when it's absent).
    pub fn field(&self, name: &str) -> Option<&Value> {
        self.0.get(name)
    }
}

/// An id from the path. Something that isn't a uuid names nothing, so it is looked up as an id
/// no row has and gets the same answer as an unknown one.
pub fn id(raw: &str) -> Uuid {
    Uuid::parse_str(raw)
        .ok()
        .filter(|_| raw.len() == 36)
        .unwrap_or_else(Uuid::nil)
}

/// The type word Zod puts in "expected string, received …".
pub fn js_type(value: Option<&Value>) -> &'static str {
    match value {
        None => "undefined",
        Some(Value::Null) => "null",
        Some(Value::Bool(_)) => "boolean",
        Some(Value::Number(_)) => "number",
        Some(Value::String(_)) => "string",
        Some(Value::Array(_)) => "array",
        Some(Value::Object(_)) => "object",
    }
}

/// A string field, or Zod's refusal of anything else.
pub fn string_field<'a>(body: &'a Body, name: &str) -> Result<&'a str, ApiError> {
    match body.field(name) {
        Some(Value::String(s)) => Ok(s),
        other => Err(ApiError::invalid(
            Some(name),
            format!(
                "Invalid input: expected string, received {}",
                js_type(other)
            ),
        )),
    }
}
