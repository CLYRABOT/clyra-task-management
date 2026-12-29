import type { SyncedTeamMember, SyncedUser } from "@clyra/domain";
import { describe, expect, it } from "vitest";
import { assignableUsers } from "../../lib/assignable.ts";

const user = (id: string, role: SyncedUser["role"]) => ({ id, role }) as SyncedUser;
const member = (principalId: string) => ({ teamId: "t", principalId }) as SyncedTeamMember;
const users = [user("ada", "member"), user("bob", "member"), user("gus", "guest")];

describe("assignableUsers", () => {
  it("public teams: everyone but guests, plus guests on the team", () => {
    const ids = (m: SyncedTeamMember[]) =>
      assignableUsers(users, { id: "t", private: false }, m).map((u) => u.id);
    expect(ids([])).toEqual(["ada", "bob"]);
    expect(ids([member("gus")])).toEqual(["ada", "bob", "gus"]);
  });

  it("private teams: only members", () => {
    const ids = assignableUsers(users, { id: "t", private: true }, [member("bob")]).map(
      (u) => u.id,
    );
    expect(ids).toEqual(["bob"]);
  });

  it("no team (e.g. a project): everyone", () => {
    expect(assignableUsers(users, undefined, [])).toHaveLength(3);
  });
});
