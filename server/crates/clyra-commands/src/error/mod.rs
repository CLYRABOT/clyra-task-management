//! Expected refusals (`CommandError` in `packages/commands`): a wire code the surfaces map to a
//! status, a message for the person, and the input field it is about, when there is one.

/// Why a command was refused. The codes are the wire codes clients branch on.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum ErrorCode {
    Validation,
    Forbidden,
    NotFound,
    Conflict,
    /// The workspace restricts sign-in methods and this session used another one (W2).
    LoginMethodNotAllowed,
}

impl ErrorCode {
    pub fn as_str(self) -> &'static str {
        match self {
            Self::Validation => "validation",
            Self::Forbidden => "forbidden",
            Self::NotFound => "not_found",
            Self::Conflict => "conflict",
            Self::LoginMethodNotAllowed => "login_method_not_allowed",
        }
    }

    /// The HTTP status the API answers with (400, 403, 404, 409).
    pub fn http_status(self) -> u16 {
        match self {
            Self::Validation => 400,
            Self::Forbidden | Self::LoginMethodNotAllowed => 403,
            Self::NotFound => 404,
            Self::Conflict => 409,
        }
    }
}

#[derive(Debug, thiserror::Error)]
pub enum CommandError {
    /// A rule refused the command; the person is told why.
    #[error("{message}")]
    Refused {
        code: ErrorCode,
        message: String,
        field: Option<String>,
    },
    /// Something broke on our side: not the person's doing, and never shown to them.
    #[error("database error")]
    Database(#[from] sqlx::Error),
}

impl CommandError {
    pub fn refused(code: ErrorCode, message: impl Into<String>) -> Self {
        Self::Refused {
            code,
            message: message.into(),
            field: None,
        }
    }

    /// Input that breaks a rule, naming the field it is about.
    pub fn validation(field: impl Into<String>, message: impl Into<String>) -> Self {
        Self::Refused {
            code: ErrorCode::Validation,
            message: message.into(),
            field: Some(field.into()),
        }
    }

    pub fn forbidden() -> Self {
        Self::refused(ErrorCode::Forbidden, "You don't have permission to do this")
    }

    pub fn not_found(message: impl Into<String>) -> Self {
        Self::refused(ErrorCode::NotFound, message)
    }

    pub fn conflict(message: impl Into<String>) -> Self {
        Self::refused(ErrorCode::Conflict, message)
    }

    pub fn login_method_not_allowed() -> Self {
        Self::refused(
            ErrorCode::LoginMethodNotAllowed,
            "This workspace doesn't allow the way you signed in. Sign in with an allowed method.",
        )
    }

    /// The same refusal, about `field` (no change to a failure on our side).
    #[must_use]
    pub fn on(self, field: impl Into<String>) -> Self {
        match self {
            Self::Refused { code, message, .. } => Self::Refused {
                code,
                message,
                field: Some(field.into()),
            },
            db @ Self::Database(_) => db,
        }
    }

    /// The refusal's code, or None for a failure on our side.
    pub fn code(&self) -> Option<ErrorCode> {
        match self {
            Self::Refused { code, .. } => Some(*code),
            Self::Database(_) => None,
        }
    }
}
