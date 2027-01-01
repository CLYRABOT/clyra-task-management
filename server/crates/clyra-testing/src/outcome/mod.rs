//! How a command ended, as one word a test can state (`outcome()` in the TypeScript kit).

use clyra_commands::CommandError;

/// `"ok"`, or the code the command was refused with (`"forbidden"`, `"not_found"`,
/// `"validation"`, `"conflict"`, `"login_method_not_allowed"`).
///
/// # Panics
///
/// On a failure that isn't a refusal (a database error): the test should fail there, not assert
/// a code.
pub fn outcome<T>(result: &Result<T, CommandError>) -> &'static str {
    match result {
        Ok(_) => "ok",
        Err(CommandError::Refused { code, .. }) => code.as_str(),
        Err(err @ CommandError::Database(_)) => panic!("not a refusal: {err:?}"),
    }
}
