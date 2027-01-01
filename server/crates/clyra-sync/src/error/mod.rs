//! Refusals as the Node server sends them (`CommandError` and its status map in
//! `packages/api`): `{"error":{"code","message","field"?}}` with the matching status.

use axum::Json;
use axum::http::StatusCode;
use axum::response::{IntoResponse, Response};
use clyra_commands::{CommandError, ErrorCode as CommandCode};
use serde_json::json;

/// Why a refused request was refused. The codes are the wire codes clients branch on.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum ErrorCode {
    Unauthorized,
    Validation,
    Forbidden,
    NotFound,
    Conflict,
    LoginMethodNotAllowed,
}

impl ErrorCode {
    pub fn as_str(self) -> &'static str {
        match self {
            Self::Unauthorized => "unauthorized",
            Self::Validation => "validation",
            Self::Forbidden => "forbidden",
            Self::NotFound => "not_found",
            Self::Conflict => "conflict",
            Self::LoginMethodNotAllowed => "login_method_not_allowed",
        }
    }

    pub fn status(self) -> StatusCode {
        match self {
            Self::Unauthorized => StatusCode::UNAUTHORIZED,
            Self::Validation => StatusCode::BAD_REQUEST,
            Self::Forbidden | Self::LoginMethodNotAllowed => StatusCode::FORBIDDEN,
            Self::NotFound => StatusCode::NOT_FOUND,
            Self::Conflict => StatusCode::CONFLICT,
        }
    }
}

#[derive(Debug, thiserror::Error)]
pub enum SyncError {
    /// A rule refused the request; the person is told why.
    #[error("{message}")]
    Refused {
        code: ErrorCode,
        message: String,
        field: Option<String>,
    },
    /// Something broke on our side. Logged; the client only hears "internal".
    #[error("database error")]
    Database(#[from] sqlx::Error),
}

impl SyncError {
    pub fn refused(code: ErrorCode, message: impl Into<String>) -> Self {
        Self::Refused {
            code,
            message: message.into(),
            field: None,
        }
    }

    pub fn unauthorized() -> Self {
        Self::refused(ErrorCode::Unauthorized, "Sign in required")
    }

    pub fn not_found(message: impl Into<String>) -> Self {
        Self::refused(ErrorCode::NotFound, message)
    }

    pub fn invalid(field: &str) -> Self {
        Self::Refused {
            code: ErrorCode::Validation,
            message: format!("Invalid {field}"),
            field: Some(field.to_owned()),
        }
    }

    pub fn login_method_not_allowed() -> Self {
        Self::refused(
            ErrorCode::LoginMethodNotAllowed,
            "This workspace doesn't allow the way you signed in. Sign in with an allowed method.",
        )
    }
}

impl From<CommandError> for SyncError {
    fn from(err: CommandError) -> Self {
        match err {
            CommandError::Refused {
                code,
                message,
                field,
            } => Self::Refused {
                code: match code {
                    CommandCode::Validation => ErrorCode::Validation,
                    CommandCode::Forbidden => ErrorCode::Forbidden,
                    CommandCode::NotFound => ErrorCode::NotFound,
                    CommandCode::Conflict => ErrorCode::Conflict,
                    CommandCode::LoginMethodNotAllowed => ErrorCode::LoginMethodNotAllowed,
                },
                message,
                field,
            },
            CommandError::Database(err) => Self::Database(err),
        }
    }
}

impl IntoResponse for SyncError {
    fn into_response(self) -> Response {
        match self {
            Self::Refused {
                code,
                message,
                field,
            } => {
                let mut error = json!({ "code": code.as_str(), "message": message });
                if let Some(field) = field {
                    error["field"] = json!(field);
                }
                (code.status(), Json(json!({ "error": error }))).into_response()
            }
            Self::Database(err) => {
                tracing::error!(error = %err, "sync request failed");
                (
                    StatusCode::INTERNAL_SERVER_ERROR,
                    Json(json!({ "error": { "code": "internal", "message": "Something went wrong" } })),
                )
                    .into_response()
            }
        }
    }
}
