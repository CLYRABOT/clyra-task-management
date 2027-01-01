//! Document access: the cases of packages/domain document-access.test.ts.

use clyra_domain::{
    DocumentAccess, DocumentAccessContext, DocumentContainer, DocumentLinkAccess,
    DocumentMemberRole, DocumentRoot, Role, document_access,
};

const OWNER: &str = "owner";
const ME: &str = "me";

fn a_document(
    container: DocumentContainer,
    link_access: DocumentLinkAccess,
) -> DocumentRoot<'static> {
    DocumentRoot {
        container,
        owner_id: OWNER,
        link_access,
    }
}
fn a_personal_doc(link: DocumentLinkAccess) -> DocumentRoot<'static> {
    a_document(DocumentContainer::Personal, link)
}
fn ctx(role: Option<Role>) -> DocumentAccessContext {
    DocumentAccessContext {
        role,
        ..Default::default()
    }
}
const NO_LINK: DocumentLinkAccess = DocumentLinkAccess::None;

mod owners_and_outsiders {
    use super::*;

    #[test]
    fn gives_the_author_full_control_of_their_document() {
        let got = document_access(a_personal_doc(NO_LINK), OWNER, ctx(Some(Role::Member)));
        assert_eq!(got, DocumentAccess::Owner);
    }

    #[test]
    fn takes_all_access_from_an_author_who_has_left_the_workspace() {
        let doc = a_document(DocumentContainer::Workspace, NO_LINK);
        assert_eq!(document_access(doc, OWNER, ctx(None)), DocumentAccess::None);
    }

    #[test]
    fn keeps_another_member_out_of_a_personal_document() {
        let got = document_access(a_personal_doc(NO_LINK), ME, ctx(Some(Role::Member)));
        assert_eq!(got, DocumentAccess::None);
    }
}

mod workspace_documents {
    use super::*;

    #[test]
    fn lets_every_workspace_owner_admin_and_member_edit_a_workspace_document() {
        for role in [Role::Owner, Role::Admin, Role::Member] {
            let doc = a_document(DocumentContainer::Workspace, NO_LINK);
            assert_eq!(
                document_access(doc, ME, ctx(Some(role))),
                DocumentAccess::Edit,
                "{role:?}"
            );
        }
    }

    #[test]
    fn keeps_a_guest_out_of_a_workspace_document() {
        let doc = a_document(DocumentContainer::Workspace, NO_LINK);
        assert_eq!(
            document_access(doc, ME, ctx(Some(Role::Guest))),
            DocumentAccess::None
        );
    }
}

mod documents_in_a_team_project_initiative_or_issue {
    use super::*;

    const CONTAINERS: [DocumentContainer; 4] = [
        DocumentContainer::Team,
        DocumentContainer::Project,
        DocumentContainer::Initiative,
        DocumentContainer::Issue,
    ];

    fn with(role: Role, container_access: DocumentAccess) -> DocumentAccessContext {
        DocumentAccessContext {
            role: Some(role),
            container_access: Some(container_access),
            ..Default::default()
        }
    }

    #[test]
    fn lets_a_member_or_guest_who_can_edit_the_container_edit_its_documents() {
        for container in CONTAINERS {
            for role in [Role::Member, Role::Guest] {
                let got = document_access(
                    a_document(container, NO_LINK),
                    ME,
                    with(role, DocumentAccess::Edit),
                );
                assert_eq!(got, DocumentAccess::Edit, "{role:?} in {container:?}");
            }
        }
    }

    #[test]
    fn keeps_a_member_who_cant_see_the_container_out_of_its_documents() {
        for container in CONTAINERS {
            let got = document_access(
                a_document(container, NO_LINK),
                ME,
                with(Role::Member, DocumentAccess::None),
            );
            assert_eq!(got, DocumentAccess::None, "{container:?}");
        }
    }
}

mod people_added_to_the_document {
    use super::*;

    fn added(role: Role, as_: DocumentMemberRole) -> DocumentAccessContext {
        DocumentAccessContext {
            role: Some(role),
            member_role: Some(as_),
            ..Default::default()
        }
    }

    #[test]
    fn lets_a_guest_added_as_a_viewer_read_it() {
        let got = document_access(
            a_personal_doc(NO_LINK),
            ME,
            added(Role::Guest, DocumentMemberRole::Viewer),
        );
        assert_eq!(got, DocumentAccess::View);
    }

    #[test]
    fn lets_a_member_added_as_an_editor_edit_it() {
        let got = document_access(
            a_personal_doc(NO_LINK),
            ME,
            added(Role::Member, DocumentMemberRole::Editor),
        );
        assert_eq!(got, DocumentAccess::Edit);
    }

    #[test]
    fn gives_the_better_of_a_direct_role_and_the_containers_access() {
        let c = DocumentAccessContext {
            container_access: Some(DocumentAccess::Edit),
            ..added(Role::Member, DocumentMemberRole::Viewer)
        };
        let got = document_access(a_document(DocumentContainer::Team, NO_LINK), ME, c);
        assert_eq!(got, DocumentAccess::Edit);
    }
}

mod sharing_by_link {
    use super::*;

    fn opened(role: Role) -> DocumentAccessContext {
        DocumentAccessContext {
            role: Some(role),
            opened_by_link: true,
            ..Default::default()
        }
    }

    #[test]
    fn lets_a_member_who_opened_a_view_link_read_the_document() {
        let got = document_access(
            a_personal_doc(DocumentLinkAccess::View),
            ME,
            opened(Role::Member),
        );
        assert_eq!(got, DocumentAccess::View);
    }

    #[test]
    fn lets_a_member_who_opened_an_edit_link_edit_the_document() {
        let got = document_access(
            a_personal_doc(DocumentLinkAccess::Edit),
            ME,
            opened(Role::Member),
        );
        assert_eq!(got, DocumentAccess::Edit);
    }

    #[test]
    fn gives_nothing_to_a_member_who_didnt_come_through_the_link() {
        let got = document_access(
            a_personal_doc(DocumentLinkAccess::Edit),
            ME,
            ctx(Some(Role::Member)),
        );
        assert_eq!(got, DocumentAccess::None);
    }

    #[test]
    fn never_lets_a_guest_in_through_a_link() {
        let got = document_access(
            a_personal_doc(DocumentLinkAccess::Edit),
            ME,
            opened(Role::Guest),
        );
        assert_eq!(got, DocumentAccess::None);
    }

    #[test]
    fn gives_nothing_through_a_link_once_link_sharing_is_off() {
        let got = document_access(a_personal_doc(NO_LINK), ME, opened(Role::Member));
        assert_eq!(got, DocumentAccess::None);
    }
}
