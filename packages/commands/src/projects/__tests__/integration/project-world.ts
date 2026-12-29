/**
 * The workspace the project tests plan in: Engineering and Operations teams, a private Secret team
 * the owner alone is on, a member, a guest on Engineering, and someone from outside.
 */
import { type createDb, schema } from "@clyra/db";
import { type CreateIssueInput, type CreateProjectInput, newId } from "@clyra/domain";
import { eq } from "drizzle-orm";
import { addTeamMember, createProject } from "../../../index.ts";
import { aWorld, type Person } from "../../../testing/index.ts";

type Db = ReturnType<typeof createDb>["db"];

/** A rich-text document with one paragraph. */
export const doc = (text: string) => ({
  type: "doc" as const,
  content: [{ type: "paragraph", content: [{ type: "text", text }] }],
});

export async function aPlanningWorld(db: Db) {
  const world = await aWorld(db, "Plans");
  const member = await world.aPerson("Member", "member");
  const guest = await world.aPerson("Guest", "guest");
  const outsider = await world.anOutsider();
  const eng = (await world.aTeam("Engineering", "ENG")).id;
  const ops = (await world.aTeam("Operations", "OPS")).id;
  const secret = (await world.aTeam("Secret", "SEC")).id;
  await db.update(schema.team).set({ private: true }).where(eq(schema.team.id, secret));
  await addTeamMember(world.owner.as, world.workspaceId, eng, { principalId: guest.id });

  let n = 0;
  /** A project on Engineering (unless given other teams), created by the owner. */
  const aProject = (over: Partial<CreateProjectInput> = {}, by: Person = world.owner) =>
    createProject(by.as, world.workspaceId, {
      id: newId(),
      name: `Project ${world.tag} ${n++}`,
      teamIds: [eng],
      ...over,
    });

  /** An Engineering issue created by the owner. */
  const anEngIssue = (over: Partial<CreateIssueInput> = {}) => world.anIssue(eng, over);

  /**
   * What a command synced since `head`. Notifications are left out: a running worker (`pnpm dev`)
   * writes them from the outbox at any moment, outside the command under test.
   */
  const commandSynced = async (head: number) =>
    (await world.syncedSince(head)).filter((a) => a.model !== "notification");

  /** What was synced since `head`, as `model:action:groups` with the groups sorted. */
  const syncedSummary = async (head: number) =>
    (await commandSynced(head)).map(
      (a) => `${a.model}:${a.action}:${[...a.syncGroups].sort().join(",")}`,
    );

  /** What was synced since `head`, as `model:action`. */
  const syncedKinds = async (head: number) =>
    (await commandSynced(head)).map((a) => `${a.model}:${a.action}`);

  return {
    world,
    ws: world.workspaceId,
    owner: world.owner,
    member,
    guest,
    outsider,
    eng,
    ops,
    secret,
    aProject,
    anEngIssue,
    syncedSummary,
    syncedKinds,
  };
}

export type PlanningWorld = Awaited<ReturnType<typeof aPlanningWorld>>;
