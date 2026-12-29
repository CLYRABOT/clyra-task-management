import { describe, expect, it } from "vitest";
import type { Role } from "../../access.ts";
import { type Action, type Actor, can, type TeamRules } from "../../policy.ts";

const TEAM = "00000000-0000-7000-8000-000000000001";

function actor(role: Role, teamRole: "none" | "member" | "owner", rules: TeamRules): Actor {
  const member = teamRole !== "none";
  return {
    principalId: "p",
    workspaceId: "w",
    role,
    // A public team: everyone but guests sees it; guests see it only as members.
    teamIds: new Set(role !== "guest" || member ? [TEAM] : []),
    memberOfTeamIds: new Set(member ? [TEAM] : []),
    ownerOfTeamIds: new Set(teamRole === "owner" ? [TEAM] : []),
    teamRules: new Map([[TEAM, rules]]),
    workspaceTeamIds: new Set([TEAM]),
  };
}

const ROLES: Role[] = ["owner", "admin", "member", "guest"];
const TEAM_ROLES = ["none", "member", "owner"] as const;
const PERMS = ["owners", "members"] as const;

/** The rule from the Batch 3 plan (T1, T2), written out independently of `can`. */
function expected(
  action: Action,
  role: Role,
  teamRole: (typeof TEAM_ROLES)[number],
  rules: TeamRules,
) {
  if (role === "owner" || role === "admin") return true;
  if (role === "guest") return false;
  if (teamRole === "owner") return true;
  if (teamRole === "none" || action === "team.manage") return false;
  const setting = action === "team.members" ? rules.memberManage : rules.settingsManage;
  return setting === "members";
}

describe("team permissions: workspace role × team role × team settings", () => {
  for (const action of ["team.manage", "team.members", "workflow.manage", "label.manage"] as const)
    for (const role of ROLES)
      for (const teamRole of TEAM_ROLES)
        for (const memberManage of PERMS)
          for (const settingsManage of PERMS) {
            const rules = { memberManage, settingsManage };
            const want = expected(
              action === "label.manage" ? "workflow.manage" : action,
              role,
              teamRole,
              rules,
            );
            it(`${action}: ${role}/${teamRole}, members ${memberManage}, settings ${settingsManage} → ${want}`, () => {
              expect(can(actor(role, teamRole, rules), action, { teamId: TEAM })).toBe(want);
            });
          }

  it("never passes for a team of another workspace", () => {
    const a = actor("owner", "owner", { memberManage: "members", settingsManage: "members" });
    expect(can(a, "team.manage", { teamId: "00000000-0000-7000-8000-000000000999" })).toBe(false);
  });

  it("workspace labels stay admin-only", () => {
    const rules: TeamRules = { memberManage: "members", settingsManage: "members" };
    expect(can(actor("member", "owner", rules), "label.manage", { teamId: null })).toBe(false);
    expect(can(actor("admin", "none", rules), "label.manage", { teamId: null })).toBe(true);
  });
});
