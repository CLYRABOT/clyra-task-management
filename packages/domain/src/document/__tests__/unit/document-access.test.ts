import { describe, expect, it } from "vitest";
import {
  type DocumentAccessContext,
  type DocumentContainer,
  type DocumentLinkAccess,
  documentAccess,
} from "../../index.ts";

const OWNER = "owner";
const ME = "me";

/** A document in `container`, written by OWNER, shared by link with `linkAccess`. */
const aDocument = (container: DocumentContainer, linkAccess: DocumentLinkAccess = "none") => ({
  container,
  ownerId: OWNER,
  linkAccess,
});
const aPersonalDoc = (linkAccess: DocumentLinkAccess = "none") => aDocument("personal", linkAccess);

/** What ME (or `who`) may do with `doc`, given their place in the workspace. */
const accessOf = (ctx: DocumentAccessContext, doc = aPersonalDoc(), who = ME) =>
  documentAccess(doc, who, ctx);

describe("Document access: owners and outsiders", () => {
  it("gives the author full control of their document", () => {
    expect(accessOf({ role: "member" }, aPersonalDoc(), OWNER)).toBe("owner");
  });

  it("takes all access from an author who has left the workspace", () => {
    expect(accessOf({ role: null }, aDocument("workspace"), OWNER)).toBe("none");
  });

  it("keeps another member out of a personal document", () => {
    expect(accessOf({ role: "member" })).toBe("none");
  });
});

describe("Document access: workspace documents", () => {
  for (const role of ["owner", "admin", "member"] as const)
    it(`lets a workspace ${role} edit a workspace document`, () => {
      expect(accessOf({ role }, aDocument("workspace"))).toBe("edit");
    });

  it("keeps a guest out of a workspace document", () => {
    expect(accessOf({ role: "guest" }, aDocument("workspace"))).toBe("none");
  });
});

describe("Document access: documents in a team, project, initiative or issue", () => {
  for (const container of ["team", "project", "initiative", "issue"] as const) {
    it(`lets a member who can edit the ${container} edit its documents`, () => {
      expect(accessOf({ role: "member", containerAccess: "edit" }, aDocument(container))).toBe(
        "edit",
      );
    });

    it(`lets a guest who can edit the ${container} edit its documents`, () => {
      expect(accessOf({ role: "guest", containerAccess: "edit" }, aDocument(container))).toBe(
        "edit",
      );
    });

    it(`keeps a member who can't see the ${container} out of its documents`, () => {
      expect(accessOf({ role: "member", containerAccess: "none" }, aDocument(container))).toBe(
        "none",
      );
    });
  }
});

describe("Document access: people added to the document", () => {
  it("lets a guest added as a viewer read it", () => {
    expect(accessOf({ role: "guest", memberRole: "viewer" })).toBe("view");
  });

  it("lets a member added as an editor edit it", () => {
    expect(accessOf({ role: "member", memberRole: "editor" })).toBe("edit");
  });

  it("gives the better of a direct role and the container's access", () => {
    // Given a viewer of the document who can edit its team
    const ctx = { role: "member", memberRole: "viewer", containerAccess: "edit" } as const;
    expect(accessOf(ctx, aDocument("team"))).toBe("edit");
  });
});

describe("Document access: sharing by link", () => {
  it("lets a member who opened a view link read the document", () => {
    expect(accessOf({ role: "member", openedByLink: true }, aPersonalDoc("view"))).toBe("view");
  });

  it("lets a member who opened an edit link edit the document", () => {
    expect(accessOf({ role: "member", openedByLink: true }, aPersonalDoc("edit"))).toBe("edit");
  });

  it("gives nothing to a member who didn't come through the link", () => {
    expect(accessOf({ role: "member" }, aPersonalDoc("edit"))).toBe("none");
  });

  it("never lets a guest in through a link", () => {
    expect(accessOf({ role: "guest", openedByLink: true }, aPersonalDoc("edit"))).toBe("none");
  });

  it("gives nothing through a link once link sharing is off", () => {
    expect(accessOf({ role: "member", openedByLink: true }, aPersonalDoc("none"))).toBe("none");
  });
});
