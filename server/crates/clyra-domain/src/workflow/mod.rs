//! A team's workflow statuses and the labels issues carry (`issue.ts` in `packages/domain`):
//! the kinds of status, and the input rules with Zod's exact messages.

use crate::onboarding::{Refusal, js_len, js_trim, sized};
use crate::shared::string_enum;

string_enum!(
    /// The kind of a workflow status (`workflow_state.type`), in the order statuses run.
    WorkflowStateType {
        Triage = "triage",
        Backlog = "backlog",
        Unstarted = "unstarted",
        Started = "started",
        Completed = "completed",
        Canceled = "canceled",
    }
);

impl WorkflowStateType {
    /// Whether issues in a status of this kind are still to be done.
    pub fn is_open(self) -> bool {
        !matches!(self, Self::Completed | Self::Canceled)
    }
}

/// The kind of a new status. Triage isn't offered yet (IS54): a triage status would hide its
/// issues from every list.
pub fn creatable_state_type(raw: &str) -> Result<WorkflowStateType, Refusal> {
    WorkflowStateType::parse(raw)
        .filter(|t| *t != WorkflowStateType::Triage)
        .ok_or("Pick backlog, unstarted, started, completed or canceled")
}

/// A status name: 1 to 32 characters after trimming.
pub fn state_name(raw: &str) -> Result<String, Refusal> {
    sized(raw, 1, 32, "Required", "At most 32 characters")
}

/// Where a status goes in its team's order: a whole number from 0 to 1000 (past the end means
/// last).
pub fn state_position(raw: f64) -> Result<i32, Refusal> {
    if raw.fract() != 0.0 || !raw.is_finite() {
        return Err("Invalid input: expected int, received number");
    }
    if raw < 0.0 {
        return Err("Too small: expected number to be >=0");
    }
    if raw > 1000.0 {
        return Err("Too big: expected number to be <=1000");
    }
    #[expect(
        clippy::cast_possible_truncation,
        reason = "a whole number between 0 and 1000"
    )]
    Ok(raw as i32)
}

/// A label name: 1 to 48 characters after trimming.
pub fn label_name(raw: &str) -> Result<String, Refusal> {
    sized(raw, 1, 48, "Required", "At most 48 characters")
}

/// A label's description: at most 255 characters after trimming; an empty one is none.
pub fn label_description(raw: Option<&str>) -> Result<Option<String>, Refusal> {
    let Some(raw) = raw else {
        return Ok(None);
    };
    let s = js_trim(raw);
    if js_len(s) > 255 {
        return Err("At most 255 characters");
    }
    Ok(Some(s.to_owned()).filter(|s| !s.is_empty()))
}

/// How many labels one merge takes.
pub const MAX_LABEL_MERGE: usize = 100;
