//! What a team's statuses and labels accept: the kinds of status a person can add, names, the
//! place in the order, and label descriptions, each with the message the form shows.

use clyra_domain::{
    WorkflowStateType, creatable_state_type, label_description, label_name, state_name,
    state_position,
};

#[test]
fn a_new_status_is_any_kind_but_triage() {
    assert_eq!(
        creatable_state_type("started"),
        Ok(WorkflowStateType::Started)
    );
    let pick = Err("Pick backlog, unstarted, started, completed or canceled");
    assert_eq!(creatable_state_type("triage"), pick);
    assert_eq!(creatable_state_type("done"), pick);
}

#[test]
fn only_completed_and_canceled_statuses_are_closed() {
    let open: Vec<&str> = WorkflowStateType::ALL
        .iter()
        .filter(|t| t.is_open())
        .map(|t| t.as_str())
        .collect();
    assert_eq!(open, ["triage", "backlog", "unstarted", "started"]);
}

#[test]
fn a_status_name_is_trimmed_and_up_to_32_characters() {
    assert_eq!(state_name("  QA  "), Ok("QA".to_owned()));
    assert_eq!(state_name("   "), Err("Required"));
    assert_eq!(state_name(&"x".repeat(33)), Err("At most 32 characters"));
}

#[test]
fn a_status_goes_to_a_whole_place_from_0_to_1000() {
    assert_eq!(state_position(0.0), Ok(0));
    assert_eq!(state_position(999.0), Ok(999));
    assert_eq!(
        state_position(-1.0),
        Err("Too small: expected number to be >=0")
    );
    assert_eq!(
        state_position(1001.0),
        Err("Too big: expected number to be <=1000")
    );
    assert_eq!(
        state_position(1.5),
        Err("Invalid input: expected int, received number")
    );
}

#[test]
fn a_label_name_is_trimmed_and_up_to_48_characters() {
    assert_eq!(label_name(" Bug "), Ok("Bug".to_owned()));
    assert_eq!(label_name(""), Err("Required"));
    assert_eq!(label_name(&"é".repeat(49)), Err("At most 48 characters"));
}

#[test]
fn a_blank_label_description_is_none_and_a_long_one_is_refused() {
    assert_eq!(
        label_description(Some("  Something broke ")),
        Ok(Some("Something broke".to_owned()))
    );
    assert_eq!(label_description(Some("   ")), Ok(None));
    assert_eq!(label_description(None), Ok(None));
    assert_eq!(
        label_description(Some(&"x".repeat(256))),
        Err("At most 255 characters")
    );
}
