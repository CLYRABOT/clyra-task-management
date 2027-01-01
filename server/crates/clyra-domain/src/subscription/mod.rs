//! Subscriptions: who is told about changes to an issue, project, initiative or document.

use uuid::Uuid;

use crate::shared::string_enum;

string_enum!(
    /// Why someone is subscribed (`subscription.reason`).
    SubscriptionReason {
        Creator = "creator",
        Assignee = "assignee",
        Mentioned = "mentioned",
        Commenter = "commenter",
        Lead = "lead",
        Manual = "manual",
    }
);

/// What a subscription is to. Exactly one target column is set on the row.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum SubscriptionTarget {
    Issue(Uuid),
    Project(Uuid),
    Initiative(Uuid),
    Document(Uuid),
}

impl SubscriptionTarget {
    /// The row's four target columns: issue, project, initiative, document.
    pub fn columns(self) -> [Option<Uuid>; 4] {
        match self {
            Self::Issue(id) => [Some(id), None, None, None],
            Self::Project(id) => [None, Some(id), None, None],
            Self::Initiative(id) => [None, None, Some(id), None],
            Self::Document(id) => [None, None, None, Some(id)],
        }
    }
}
