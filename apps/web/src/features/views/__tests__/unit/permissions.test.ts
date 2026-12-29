import type { SyncedTeamMember } from "@clyra/domain";
import { describe, expect, it } from "vitest";
import { canEditView } from "../../model/permissions.ts";

const owner = { teamId: "t", principalId: "lead", role: "owner" } as SyncedTeamMember;
const viewer = (id: string, role = "member") => ({ id, role, teamMembers: [owner] });

describe("canEditView", () => {
  it("follows D32", () => {
    expect(canEditView({ scope: "personal", ownerId: "a", teamId: null }, viewer("a"))).toBe(true);
    expect(
      canEditView({ scope: "personal", ownerId: "a", teamId: null }, viewer("b", "admin")),
    ).toBe(false);
    expect(canEditView({ scope: "workspace", ownerId: "a", teamId: null }, viewer("b"))).toBe(
      false,
    );
    expect(
      canEditView({ scope: "workspace", ownerId: "a", teamId: null }, viewer("b", "admin")),
    ).toBe(true);
    expect(canEditView({ scope: "team", ownerId: "a", teamId: "t" }, viewer("lead"))).toBe(true);
  });
});
