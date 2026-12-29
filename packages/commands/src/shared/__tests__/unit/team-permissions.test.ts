import { describe, expect, it } from "vitest";
import type { Role } from "../../access.ts";
import { type Action, type Actor, can, type TeamRules } from "../../policy.ts";

const TEAM = "00000000-0000-7000-8000-000000000001";
const OTHER_WORKSPACES_TEAM = "00000000-0000-7000-8000-000000000999";

type TeamRole = "none" | "member" | "owner";
const OPEN: TeamRules = { memberManage: "members", settingsManage: "members" };

/** Someone with a workspace role and a role on TEAM, a public team with the given settings. */
function aPerson(role: Role, teamRole: TeamRole, rules: TeamRules = OPEN): Actor {
  const onTeam = teamRole !== "none";
  return {
    principalId: "p",
    workspaceId: "w",
    role,
    // A public team: everyone but guests sees it; guests see it only as members.
    teamIds: new Set(role !== "guest" || onTeam ? [TEAM] : []),
    memberOfTeamIds: new Set(onTeam ? [TEAM] : []),
    ownerOfTeamIds: new Set(teamRole === "owner" ? [TEAM] : []),
    teamRules: new Map([[TEAM, rules]]),
    workspaceTeamIds: new Set([TEAM]),
  };
}

const ACTIONS: Action[] = ["team.manage", "team.members", "workflow.manage", "label.manage"];
const TEAM_ROLES: TeamRole[] = ["none", "member", "owner"];
/** Every combination of the two team settings. */
const SETTINGS: TeamRules[] = [
  { memberManage: "members", settingsManage: "members" },
  { memberManage: "members", settingsManage: "owners" },
  { memberManage: "owners", settingsManage: "members" },
  { memberManage: "owners", settingsManage: "owners" },
];
const label = (r: TeamRules) => `members ${r.memberManage}, settings ${r.settingsManage}`;

/** Every action × team settings, for a person with a fixed role. */
const everyActionAndSetting = ACTIONS.flatMap((action) =>
  SETTINGS.map((rules) => ({ action, rules, settings: label(rules) })),
);

describe("Team permissions: workspace role × team role × team settings", () => {
  describe("workspace owners and admins may do anything on a team", () => {
    const cases = (["owner", "admin"] as const).flatMap((role) =>
      TEAM_ROLES.flatMap((teamRole) =>
        everyActionAndSetting.map((c) => ({ ...c, role, teamRole })),
      ),
    );
    it.each(cases)(
      "$action as $role (team $teamRole), $settings",
      ({ action, role, teamRole, rules }) => {
        expect(can(aPerson(role, teamRole, rules), action, { teamId: TEAM })).toBe(true);
      },
    );
  });

  describe("guests may never manage a team, even one they own", () => {
    const cases = TEAM_ROLES.flatMap((teamRole) =>
      everyActionAndSetting.map((c) => ({ ...c, teamRole })),
    );
    it.each(cases)(
      "$action as guest (team $teamRole), $settings",
      ({ action, teamRole, rules }) => {
        expect(can(aPerson("guest", teamRole, rules), action, { teamId: TEAM })).toBe(false);
      },
    );
  });

  describe("members who own the team may do anything on it, whatever its settings", () => {
    it.each(everyActionAndSetting)("$action, $settings", ({ action, rules }) => {
      expect(can(aPerson("member", "owner", rules), action, { teamId: TEAM })).toBe(true);
    });
  });

  describe("members who aren't on the team may do nothing on it", () => {
    it.each(everyActionAndSetting)("$action, $settings", ({ action, rules }) => {
      expect(can(aPerson("member", "none", rules), action, { teamId: TEAM })).toBe(false);
    });
  });

  describe("plain team members", () => {
    it.each(SETTINGS.map((rules) => ({ rules, settings: label(rules) })))(
      "never change the team itself ($settings)",
      ({ rules }) => {
        expect(can(aPerson("member", "member", rules), "team.manage", { teamId: TEAM })).toBe(
          false,
        );
      },
    );

    it.each([
      { memberManage: "members", settingsManage: "members", allowed: true },
      { memberManage: "members", settingsManage: "owners", allowed: true },
      { memberManage: "owners", settingsManage: "members", allowed: false },
      { memberManage: "owners", settingsManage: "owners", allowed: false },
    ] as const)(
      "manage the team's members only while that is open to members (members $memberManage, settings $settingsManage → $allowed)",
      ({ memberManage, settingsManage, allowed }) => {
        const person = aPerson("member", "member", { memberManage, settingsManage });
        expect(can(person, "team.members", { teamId: TEAM })).toBe(allowed);
      },
    );

    it.each([
      {
        action: "workflow.manage",
        memberManage: "members",
        settingsManage: "members",
        allowed: true,
      },
      {
        action: "workflow.manage",
        memberManage: "owners",
        settingsManage: "members",
        allowed: true,
      },
      {
        action: "workflow.manage",
        memberManage: "members",
        settingsManage: "owners",
        allowed: false,
      },
      {
        action: "workflow.manage",
        memberManage: "owners",
        settingsManage: "owners",
        allowed: false,
      },
      { action: "label.manage", memberManage: "members", settingsManage: "members", allowed: true },
      { action: "label.manage", memberManage: "owners", settingsManage: "members", allowed: true },
      { action: "label.manage", memberManage: "members", settingsManage: "owners", allowed: false },
      { action: "label.manage", memberManage: "owners", settingsManage: "owners", allowed: false },
    ] as const)(
      "change the workflow and team labels only while settings are open to members ($action, members $memberManage, settings $settingsManage → $allowed)",
      ({ action, memberManage, settingsManage, allowed }) => {
        const person = aPerson("member", "member", { memberManage, settingsManage });
        expect(can(person, action, { teamId: TEAM })).toBe(allowed);
      },
    );
  });

  it("never allows anything on a team of another workspace, even for its owner", () => {
    const owner = aPerson("owner", "owner");
    expect(can(owner, "team.manage", { teamId: OTHER_WORKSPACES_TEAM })).toBe(false);
  });

  describe("workspace labels", () => {
    it("are refused to members, even team owners", () => {
      expect(can(aPerson("member", "owner"), "label.manage", { teamId: null })).toBe(false);
    });

    it("are managed by admins", () => {
      expect(can(aPerson("admin", "none"), "label.manage", { teamId: null })).toBe(true);
    });
  });
});
