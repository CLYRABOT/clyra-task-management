//! Per-workspace feature switches (`features.ts` in `packages/domain`), stored as
//! `workspace.features`. A switched-off feature drops out of the navigation; its data stays.

use serde_json::{Map, Value, json};

use crate::Role;
use crate::shared::string_enum;

string_enum!(
    /// Who may create teams: every member, or owners and admins only.
    TeamCreation {
        Members = "members",
        Admins = "admins",
    }
);

string_enum!(
    /// Who may publish documents to the web (DOC20, D21): anyone who can edit the document,
    /// owners and admins only, or nobody.
    PublishPolicy {
        Editors = "editors",
        Admins = "admins",
        Nobody = "nobody",
    }
);

string_enum!(
    /// Which days count as business days for SLA deadlines.
    WorkWeek {
        MonFri = "mon-fri",
        SunThu = "sun-thu",
        MonSat = "mon-sat",
        All = "all",
    }
);

string_enum!(
    /// How "Copy git branch name" names branches, the same for everyone in the workspace.
    GitBranchFormat {
        UsernameIdentifierTitle = "username/identifier-title",
        IdentifierTitle = "identifier-title",
        UsernameIdentifier = "username/identifier",
        Identifier = "identifier",
    }
);

/// Every workspace switch, as stored in `workspace.features`.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub struct WorkspaceFeatures {
    pub initiatives: bool,
    /// Who may create teams (T5). Kept here, not in security settings, because every member
    /// reads it.
    pub team_creation: TeamCreation,
    /// Publishing team, project, initiative and issue documents (DOC20).
    pub document_publish: PublishPolicy,
    /// Publishing workspace documents: admins unless changed (D21).
    pub workspace_document_publish: PublishPolicy,
    /// SLAs on issues: rules apply and people can set them only while this is on.
    pub slas: bool,
    pub sla_work_week: WorkWeek,
    /// Set once the default rules were added, so deleting them all later doesn't bring them back.
    pub sla_defaults_added: bool,
    pub git_branch_format: GitBranchFormat,
}

impl Default for WorkspaceFeatures {
    fn default() -> Self {
        Self {
            initiatives: true,
            team_creation: TeamCreation::Members,
            document_publish: PublishPolicy::Editors,
            workspace_document_publish: PublishPolicy::Admins,
            slas: false,
            sla_work_week: WorkWeek::MonFri,
            sla_defaults_added: false,
            git_branch_format: GitBranchFormat::UsernameIdentifierTitle,
        }
    }
}

/// A stored text switch: its default when missing, None when it isn't one of its values.
fn pick<T>(
    o: &Map<String, Value>,
    key: &str,
    default: T,
    parse: fn(&str) -> Option<T>,
) -> Option<T> {
    match o.get(key) {
        None => Some(default),
        Some(v) => v.as_str().and_then(parse),
    }
}

impl WorkspaceFeatures {
    /// Stored switches, tolerant of rows written before a switch existed. A malformed switch
    /// makes the whole set read as the defaults, as `readWorkspaceFeatures` does.
    pub fn read(raw: Option<&Value>) -> Self {
        match raw {
            Some(Value::Object(o)) => Self::parse(o).unwrap_or_default(),
            _ => Self::default(),
        }
    }

    fn parse(o: &Map<String, Value>) -> Option<Self> {
        let d = Self::default();
        let flag = |key: &str, default: bool| match o.get(key) {
            None => Some(default),
            Some(v) => v.as_bool(),
        };
        Some(Self {
            initiatives: flag("initiatives", d.initiatives)?,
            team_creation: pick(o, "teamCreation", d.team_creation, TeamCreation::parse)?,
            document_publish: pick(
                o,
                "documentPublish",
                d.document_publish,
                PublishPolicy::parse,
            )?,
            workspace_document_publish: pick(
                o,
                "workspaceDocumentPublish",
                d.workspace_document_publish,
                PublishPolicy::parse,
            )?,
            slas: flag("slas", d.slas)?,
            sla_work_week: pick(o, "slaWorkWeek", d.sla_work_week, WorkWeek::parse)?,
            sla_defaults_added: flag("slaDefaultsAdded", d.sla_defaults_added)?,
            git_branch_format: pick(
                o,
                "gitBranchFormat",
                d.git_branch_format,
                GitBranchFormat::parse,
            )?,
        })
    }

    /// The switches as stored and returned.
    pub fn to_json(&self) -> Value {
        json!({
            "initiatives": self.initiatives,
            "teamCreation": self.team_creation.as_str(),
            "documentPublish": self.document_publish.as_str(),
            "workspaceDocumentPublish": self.workspace_document_publish.as_str(),
            "slas": self.slas,
            "slaWorkWeek": self.sla_work_week.as_str(),
            "slaDefaultsAdded": self.sla_defaults_added,
            "gitBranchFormat": self.git_branch_format.as_str(),
        })
    }
}

/// The stored team-creation switch; members when it is missing or unknown.
///
/// Node reads the whole object and falls back to every default when any switch is malformed.
/// Switches are written only through the command that validates them all, so a stored row never
/// tells the two apart.
pub fn read_team_creation(features: Option<&Value>) -> TeamCreation {
    features
        .and_then(|f| f.get("teamCreation"))
        .and_then(Value::as_str)
        .and_then(TeamCreation::parse)
        .unwrap_or(TeamCreation::Members)
}

/// Whether someone with this workspace role may create a team. Guests never may.
pub fn can_create_team(role: Role, team_creation: TeamCreation) -> bool {
    match role {
        Role::Owner | Role::Admin => true,
        Role::Member => team_creation == TeamCreation::Members,
        Role::Guest => false,
    }
}
