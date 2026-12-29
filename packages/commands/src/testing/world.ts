/**
 * Fixtures for command integration tests: a workspace with people in named roles, its teams and
 * issues, and what was synced. Each world gets a unique tag, so test files can share one database
 * and run in parallel.
 */
import { type createDb, schema } from "@clyra/db";
import { type CreateIssueInput, newId } from "@clyra/domain";
import { and, asc, eq, gt } from "drizzle-orm";
import { CommandError, createIssue, createTeam, createWorkspace } from "../index.ts";

type Db = ReturnType<typeof createDb>["db"];
export type WorkspaceRole = "admin" | "member" | "guest";

/** Someone who can act: `as` is the command context that acts as them. */
export type Person = {
  id: string;
  name: string;
  email: string;
  as: { db: Db; principalId: string };
};

export type World = Awaited<ReturnType<typeof aWorld>>;

/** A fresh workspace owned by "Owner". Add people, teams and issues with the returned helpers. */
export async function aWorld(db: Db, name = "Acme") {
  const tag = `${Date.now().toString(36)}${Math.floor(Math.random() * 1e6).toString(36)}`;

  /** A signed-up user who belongs to no workspace yet. */
  async function anOutsider(personName = "Outsider"): Promise<Person> {
    const id = newId();
    const email = `${personName.toLowerCase().replace(/\W+/g, ".")}.${tag}.${id.slice(-6)}@example.com`;
    await db
      .insert(schema.user)
      .values({ id, name: personName, username: id, email, emailVerified: true });
    await db.insert(schema.principal).values({ id, kind: "user" });
    return { id, name: personName, email, as: { db, principalId: id } };
  }

  const owner = await anOutsider("Owner");
  const ws = await createWorkspace(owner.as, {
    name,
    urlKey: `t-${tag}`,
    logoUrl: null,
  });
  if (!ws) throw new Error("workspace was not created");
  const workspaceId = ws.id;

  /** Someone who joined the workspace with the given role. */
  async function aPerson(personName: string, role: WorkspaceRole = "member"): Promise<Person> {
    const p = await anOutsider(personName);
    await db.insert(schema.member).values({ id: newId(), workspaceId, principalId: p.id, role });
    return p;
  }

  /** A team created by the owner (who is its first member). */
  async function aTeam(teamName = "Engineering", key = "ENG", by: Person = owner) {
    return createTeam(by.as, workspaceId, { name: teamName, key });
  }

  /** An issue in a team, created by `by` (the owner unless given). */
  async function anIssue(teamId: string, over: Partial<CreateIssueInput> = {}, by: Person = owner) {
    return createIssue(by.as, workspaceId, {
      id: newId(),
      teamId,
      title: "Fix login redirect",
      description: null,
      stateId: null,
      assigneeId: null,
      priority: 0,
      estimate: null,
      labelIds: [],
      parentId: null,
      dueDate: null,
      ...over,
    });
  }

  /** The workspace's latest sync id: pass it to `syncedSince` to see what a step synced. */
  async function syncHead(): Promise<number> {
    const [row] = await db
      .select({ last: schema.workspace.lastSyncId })
      .from(schema.workspace)
      .where(eq(schema.workspace.id, workspaceId));
    return row?.last ?? 0;
  }

  /** Sync actions written after `head`, in order. */
  function syncedSince(head: number) {
    return db
      .select()
      .from(schema.syncAction)
      .where(
        and(eq(schema.syncAction.workspaceId, workspaceId), gt(schema.syncAction.syncId, head)),
      )
      .orderBy(asc(schema.syncAction.syncId));
  }

  return {
    db,
    tag,
    workspaceId,
    owner,
    anOutsider,
    aPerson,
    aTeam,
    anIssue,
    syncHead,
    syncedSince,
  };
}

/**
 * How a command ended: "ok", or the `CommandError` code it was refused with ("forbidden",
 * "not_found", "validation", "conflict"…). Lets a test state the refusal as one expectation.
 */
export function outcome(p: Promise<unknown>): Promise<string> {
  return p.then(
    () => "ok",
    (e: unknown) => {
      if (e instanceof CommandError) return e.code;
      throw e;
    },
  );
}
