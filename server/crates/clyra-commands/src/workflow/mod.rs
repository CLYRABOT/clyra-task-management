//! A team's workflow statuses and the labels issues carry (`states.ts` and `labels.ts` in
//! `packages/commands`).

mod labels;
mod states;

pub use labels::{
    LabelArchiveInput, LabelInput, LabelMergeInput, LabelPatch, LabelUsage, LabelUsages,
    LabelsMerged, archive_label, convert_label_to_group, create_label, delete_label, label_usage,
    merge_labels, update_label,
};
pub use states::{
    CreateStateInput, DeleteStateInput, StatePatch, create_workflow_state, delete_workflow_state,
    update_workflow_state,
};
