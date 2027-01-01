//! Bootstrap's wire format. The rows themselves come from the model registry in
//! `clyra_commands::models`, shared with the commands that write them.

/// One bootstrap line: `{"m":"<model>","d":<row>}`.
pub fn line(out: &mut String, model: &str, row: &str) {
    out.push_str("{\"m\":\"");
    out.push_str(model);
    out.push_str("\",\"d\":");
    out.push_str(row);
    out.push('}');
}
