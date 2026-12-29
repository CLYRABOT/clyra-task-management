import { describe, expect, it } from "vitest";
import {
  type DocumentAccessContext,
  type DocumentContainer,
  documentAccess,
  documentDepthProblem,
  documentSlug,
  documentSlugId,
} from "../../document.ts";

const root = (container: DocumentContainer, linkAccess: "none" | "view" | "edit" = "none") => ({
  container,
  ownerId: "owner",
  linkAccess,
});
const as = (ctx: DocumentAccessContext, r = root("personal"), who = "me") =>
  documentAccess(r, who, ctx);

describe("documentAccess", () => {
  it("gives the owner everything and outsiders nothing", () => {
    expect(as({ role: "member" }, root("personal"), "owner")).toBe("owner");
    expect(as({ role: null }, root("workspace"), "owner")).toBe("none");
    expect(as({ role: "member" })).toBe("none");
  });

  it("workspace documents: members and admins edit, guests don't", () => {
    for (const role of ["owner", "admin", "member"] as const)
      expect(as({ role }, root("workspace"))).toBe("edit");
    expect(as({ role: "guest" }, root("workspace"))).toBe("none");
  });

  it("team, project, initiative and issue documents follow the container's visibility", () => {
    for (const c of ["team", "project", "initiative", "issue"] as const) {
      expect(as({ role: "member", containerAccess: "edit" }, root(c))).toBe("edit");
      expect(as({ role: "guest", containerAccess: "edit" }, root(c))).toBe("edit");
      expect(as({ role: "member", containerAccess: "none" }, root(c))).toBe("none");
    }
  });

  it("direct members get their role, and the best grant wins", () => {
    expect(as({ role: "guest", memberRole: "viewer" })).toBe("view");
    expect(as({ role: "member", memberRole: "editor" })).toBe("edit");
    expect(
      as({ role: "member", memberRole: "viewer", containerAccess: "edit" }, root("team")),
    ).toBe("edit");
  });

  it("link access counts only for members who opened the link", () => {
    expect(as({ role: "member", openedByLink: true }, root("personal", "view"))).toBe("view");
    expect(as({ role: "member", openedByLink: true }, root("personal", "edit"))).toBe("edit");
    expect(as({ role: "member" }, root("personal", "edit"))).toBe("none");
    expect(as({ role: "guest", openedByLink: true }, root("personal", "edit"))).toBe("none");
    expect(as({ role: "member", openedByLink: true }, root("personal", "none"))).toBe("none");
  });
});

describe("document helpers", () => {
  it("caps nesting at five levels", () => {
    expect(documentDepthProblem(4, 0)).toBeNull();
    expect(documentDepthProblem(5, 0)).toMatch(/at most 5/);
    expect(documentDepthProblem(2, 2)).toBeNull();
    expect(documentDepthProblem(2, 3)).toMatch(/at most 5/);
  });

  it("builds readable slugs that keep the id", () => {
    const doc = { id: "01920000-0000-7000-8000-1a2b3c4d5e6f", title: "Q3 Planning: v2!" };
    expect(documentSlug(doc)).toBe("q3-planning-v2-1a2b3c4d5e6f");
    expect(documentSlugId(documentSlug(doc))).toBe("1a2b3c4d5e6f");
    expect(documentSlug({ id: doc.id, title: "" })).toBe("1a2b3c4d5e6f");
  });
});
