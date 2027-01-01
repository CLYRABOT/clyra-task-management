//! Refusals as `packages/api` answers them: `{"error":{"code","message","field"?}}` with the
//! status of the code, and 500 `internal` for anything that broke on our side.

use axum::Json;
use axum::http::StatusCode;
use axum::response::{IntoResponse, Response};
use clyra_commands::{CommandError, ErrorCode};
use serde_json::json;

/// Why a request got no answer.
#[derive(Debug)]
pub enum ApiError {
    /// A rule refused it; the person is told why.
    Refused {
        status: StatusCode,
        code: &'static str,
        message: String,
        field: Option<String>,
    },
    /// Something broke. Logged; the client only hears "internal".
    Internal(String),
}

impl ApiError {
    pub fn unauthorized(message: &str) -> Self {
        Self::Refused {
            status: StatusCode::UNAUTHORIZED,
            code: "unauthorized",
            message: message.to_owned(),
            field: None,
        }
    }

    pub fn forbidden(message: &str) -> Self {
        Self::Refused {
            status: StatusCode::FORBIDDEN,
            code: "forbidden",
            message: message.to_owned(),
            field: None,
        }
    }

    pub fn not_found(message: &str) -> Self {
        Self::Refused {
            status: StatusCode::NOT_FOUND,
            code: "not_found",
            message: message.to_owned(),
            field: None,
        }
    }

    /// A validation refusal, on `field` when the problem is in one.
    pub fn invalid(field: Option<&str>, message: impl Into<String>) -> Self {
        Self::Refused {
            status: StatusCode::BAD_REQUEST,
            code: "validation",
            message: message.into(),
            field: field.map(str::to_owned),
        }
    }
}

impl From<CommandError> for ApiError {
    fn from(err: CommandError) -> Self {
        match err {
            CommandError::Refused {
                code,
                message,
                field,
            } => Self::Refused {
                status: match code {
                    ErrorCode::Validation => StatusCode::BAD_REQUEST,
                    ErrorCode::Forbidden | ErrorCode::LoginMethodNotAllowed => {
                        StatusCode::FORBIDDEN
                    }
                    ErrorCode::NotFound => StatusCode::NOT_FOUND,
                    ErrorCode::Conflict => StatusCode::CONFLICT,
                },
                code: code.as_str(),
                message,
                field,
            },
            CommandError::Database(err) => Self::Internal(err.to_string()),
        }
    }
}

impl From<sqlx::Error> for ApiError {
    fn from(err: sqlx::Error) -> Self {
        Self::Internal(err.to_string())
    }
}

impl IntoResponse for ApiError {
    fn into_response(self) -> Response {
        match self {
            Self::Refused {
                status,
                code,
                message,
                field,
            } => {
                let mut error = json!({ "code": code, "message": message });
                if let Some(field) = field {
                    error["field"] = json!(field);
                }
                (status, Json(json!({ "error": error }))).into_response()
            }
            Self::Internal(err) => {
                tracing::error!(error = %err, "api request failed");
                (
                    StatusCode::INTERNAL_SERVER_ERROR,
                    Json(json!({ "error": { "code": "internal", "message": "Something went wrong" } })),
                )
                    .into_response()
            }
        }
    }
}
