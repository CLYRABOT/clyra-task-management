use crate::Role;

#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum DocumentContainer {
    Personal,
    Workspace,
    Team,
    Project,
    Initiative,
    Issue,
}

impl DocumentContainer {
    pub fn parse(s: &str) -> Option<Self> {
        match s {
            "personal" => Some(Self::Personal),
            "workspace" => Some(Self::Workspace),
            "team" => Some(Self::Team),
            "project" => Some(Self::Project),
            "initiative" => Some(Self::Initiative),
            "issue" => Some(Self::Issue),
            _ => None,
        }
    }
}

/// What opening a document's link gives (`document.link_access`).
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum DocumentLinkAccess {
    None,
    View,
    Edit,
}

impl DocumentLinkAccess {
    pub fn parse(s: &str) -> Option<Self> {
        match s {
            "none" => Some(Self::None),
            "view" => Some(Self::View),
            "edit" => Some(Self::Edit),
            _ => None,
        }
    }
}

#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum DocumentMemberRole {
    Viewer,
    Editor,
}

impl DocumentMemberRole {
    pub fn parse(s: &str) -> Option<Self> {
        match s {
            "viewer" => Some(Self::Viewer),
            "editor" => Some(Self::Editor),
            _ => None,
        }
    }
}

/// What someone may do with a document tree, best last.
#[derive(Debug, Clone, Copy, PartialEq, Eq, PartialOrd, Ord)]
pub enum DocumentAccess {
    None,
    View,
    Edit,
    Owner,
}

/// The root of a document tree: what its access is decided from (D24).
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub struct DocumentRoot<'a> {
    pub container: DocumentContainer,
    pub owner_id: &'a str,
    pub link_access: DocumentLinkAccess,
}

/// What is known about the viewer for one tree.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Default)]
pub struct DocumentAccessContext {
    /// The viewer's workspace role; None when they aren't an active member.
    pub role: Option<Role>,
    /// Their direct role on the tree, if it was shared with them.
    pub member_role: Option<DocumentMemberRole>,
    /// What the container (team, project, initiative, issue) gives them, worked out by the caller.
    pub container_access: Option<DocumentAccess>,
    /// They opened the document by link before.
    pub opened_by_link: bool,
}

/// What someone may do with a document tree, from its root (D24, D28). Owner: everything. A
/// direct member: their role. Workspace documents are editable by every member but guests; other
/// containers follow the caller's visibility check. Link access applies to members who opened the
/// link, never to guests.
pub fn document_access(
    root: DocumentRoot<'_>,
    viewer_id: &str,
    ctx: DocumentAccessContext,
) -> DocumentAccess {
    let Some(role) = ctx.role else {
        return DocumentAccess::None;
    };
    if root.owner_id == viewer_id {
        return DocumentAccess::Owner;
    }
    let mut access = DocumentAccess::None;
    if let Some(m) = ctx.member_role {
        access = access.max(match m {
            DocumentMemberRole::Editor => DocumentAccess::Edit,
            DocumentMemberRole::Viewer => DocumentAccess::View,
        });
    }
    match root.container {
        DocumentContainer::Workspace if role != Role::Guest => {
            access = access.max(DocumentAccess::Edit);
        }
        DocumentContainer::Personal | DocumentContainer::Workspace => {}
        DocumentContainer::Team
        | DocumentContainer::Project
        | DocumentContainer::Initiative
        | DocumentContainer::Issue => {
            access = access.max(ctx.container_access.unwrap_or(DocumentAccess::None));
        }
    }
    if ctx.opened_by_link && role != Role::Guest {
        access = access.max(match root.link_access {
            DocumentLinkAccess::None => DocumentAccess::None,
            DocumentLinkAccess::View => DocumentAccess::View,
            DocumentLinkAccess::Edit => DocumentAccess::Edit,
        });
    }
    access
}
