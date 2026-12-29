import { createDb, runMigrations, schema } from "@clyra/db";
import { newId } from "@clyra/domain";
import { jsonToYUpdate } from "@clyra/richtext";
import { and, asc, eq, gt } from "drizzle-orm";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import {
  createComment,
  createInitiative,
  createIssue,
  createProject,
  createSubscription,
  createTeam,
  createTeamNotificationSetting,
  createWorkspace,
  saveRichDoc,
  updateIssue,
  updateSubscription,
  updateTeamNotificationSetting,
} from "../../../index.ts";

const url = process.env.DATABASE_URL ?? "";

describe.skipIf(!url)("subscriptions", () => {
  const { db, pool } = createDb(url || "postgres://unused");
  const tag = `${Date.now()}${Math.floor(Math.random() * 1e4)}`;
  let owner = "";
  let member = "";
  let other = "";
  let guest = "";
  let ws = "";
  let eng = "";
  let secret = "";
  const as = (principalId: string) => ({ db, principalId });

  async function makeUser(name: string) {
    const id = newId();
    await db
      .insert(schema.user)
      .values({ id, name, username: id, email: `${name}.${tag}@example.com` });
    await db.insert(schema.principal).values({ id, kind: "user" });
    return id;
  }
  async function addMember(principalId: string, role: "member" | "guest") {
    await db.insert(schema.member).values({ id: newId(), workspaceId: ws, principalId, role });
  }
  const issue = async (teamId: string, by = owner, assigneeId: string | null = null) =>
    (
      await createIssue(as(by), ws, {
        id: newId(),
        teamId,
        title: "Followed",
        description: null,
        stateId: null,
        assigneeId,
        priority: 0,
        estimate: null,
        labelIds: [],
        parentId: null,
        dueDate: null,
      })
    ).id;
  const subscribers = async (column: "issueId" | "projectId" | "initiativeId", id: string) =>
    (await db.select().from(schema.subscription).where(eq(schema.subscription[column], id)))
      .map(
        (s) =>
          `${s.userId === owner ? "owner" : s.userId === member ? "member" : "other"}:${s.reason}:${s.active}`,
      )
      .sort();
  const head = async () =>
    (await db.select().from(schema.workspace).where(eq(schema.workspace.id, ws)))[0]?.lastSyncId ??
    0;
  const actionsSince = async (since: number, model: string) =>
    (
      await db
        .select()
        .from(schema.syncAction)
        .where(
          and(
            eq(schema.syncAction.workspaceId, ws),
            gt(schema.syncAction.syncId, since),
            eq(schema.syncAction.model, model),
          ),
        )
        .orderBy(asc(schema.syncAction.syncId))
    ).map((a) => `${a.action}:${[...a.syncGroups].join(",")}`);
  const mentionDoc = (id: string) =>
    jsonToYUpdate({
      type: "doc",
      content: [
        {
          type: "paragraph",
          content: [
            { type: "text", text: "ping " },
            { type: "mention", attrs: { id, label: "someone" } },
          ],
        },
      ],
    });

  beforeAll(async () => {
    await runMigrations(url);
    owner = await makeUser("owner");
    member = await makeUser("member");
    other = await makeUser("other");
    guest = await makeUser("guest");
    ws =
      (await createWorkspace(as(owner), { name: "Subs", urlKey: `sub-${tag}`, logoUrl: null }))
        ?.id ?? "";
    eng = (await createTeam(as(owner), ws, { name: "Engineering", key: "ENG" })).id;
    secret = (await createTeam(as(owner), ws, { name: "Secret", key: "SEC" })).id;
    await db.update(schema.team).set({ private: true }).where(eq(schema.team.id, secret));
    await addMember(member, "member");
    await addMember(other, "member");
    await addMember(guest, "guest");
  });
  afterAll(() => pool.end());

  it("subscribes the creator, assignees, commenters and description mentions", async () => {
    const before = await head();
    const id = await issue(eng, owner, member);
    expect(await subscribers("issueId", id)).toEqual([
      "member:assignee:true",
      "owner:creator:true",
    ]);
    // Personal rows travel only to their owner.
    expect(await actionsSince(before, "subscription")).toEqual([
      `I:user:${owner}`,
      `I:user:${member}`,
    ]);

    await createComment(as(other), ws, {
      id: newId(),
      issueId: id,
      body: {
        type: "doc",
        content: [{ type: "paragraph", content: [{ type: "text", text: "+1" }] }],
      },
    });
    expect(await subscribers("issueId", id)).toContain("other:commenter:true");

    const second = await issue(eng);
    const name = `issue:${second}:description`;
    await saveRichDoc(as(owner), { name, workspaceId: ws, state: mentionDoc(member) });
    expect(await subscribers("issueId", second)).toEqual([
      "member:mentioned:true",
      "owner:creator:true",
    ]);
    // Saving the same mention again adds nobody and reports nobody new.
    await saveRichDoc(as(owner), { name, workspaceId: ws, state: mentionDoc(member) });
    const saved = await db
      .select()
      .from(schema.outbox)
      .where(eq(schema.outbox.topic, "richdoc.saved"))
      .orderBy(asc(schema.outbox.id));
    const mine = saved.filter((e) => (e.payload as { issueId?: string }).issueId === second);
    expect(
      mine.map((e) => (e.payload as { mentionedUserIds?: string[] }).mentionedUserIds),
    ).toEqual([[member], []]);
  });

  it("keeps an unsubscribe when the person is assigned again", async () => {
    const id = await issue(eng, owner, member);
    const [row] = await db
      .select()
      .from(schema.subscription)
      .where(and(eq(schema.subscription.issueId, id), eq(schema.subscription.userId, member)));
    if (!row) throw new Error("no subscription");
    await updateSubscription(as(member), ws, row.id, { active: false });
    await updateIssue(as(owner), ws, id, { assigneeId: null });
    await updateIssue(as(owner), ws, id, { assigneeId: member });
    expect(await subscribers("issueId", id)).toContain("member:assignee:false");

    // Someone else's subscription is not yours to change.
    await expect(updateSubscription(as(other), ws, row.id, { active: true })).rejects.toMatchObject(
      { code: "not_found" },
    );
    await updateSubscription(as(member), ws, row.id, { active: true });
    expect(await subscribers("issueId", id)).toContain("member:assignee:true");
  });

  it("subscribes by hand only to what the user can see", async () => {
    const open = await issue(eng);
    const first = await createSubscription(as(other), ws, {
      id: newId(),
      target: { kind: "issue", issueId: open },
    });
    // Subscribing again (a replica that hasn't seen the row yet) returns the same row.
    const again = await createSubscription(as(other), ws, {
      id: newId(),
      target: { kind: "issue", issueId: open },
    });
    expect(again.id).toBe(first.id);
    await updateSubscription(as(other), ws, first.id, { active: false });
    const back = await createSubscription(as(other), ws, {
      id: newId(),
      target: { kind: "issue", issueId: open },
    });
    expect(back).toMatchObject({ id: first.id, active: true });
    const hidden = await issue(secret);
    await expect(
      createSubscription(as(member), ws, {
        id: newId(),
        target: { kind: "issue", issueId: hidden },
      }),
    ).rejects.toMatchObject({ code: "not_found" });
    await expect(
      createSubscription(as(guest), ws, { id: newId(), target: { kind: "issue", issueId: open } }),
    ).rejects.toMatchObject({ code: "not_found" });
  });

  it("subscribes project leads and initiative owners", async () => {
    const project = await createProject(as(owner), ws, {
      id: newId(),
      name: `Project ${tag}`,
      teamIds: [eng],
      leadId: member,
    });
    expect(await subscribers("projectId", project.id)).toEqual([
      "member:lead:true",
      "owner:creator:true",
    ]);
    // A lead who can't see the project (a guest, here) isn't subscribed to it.
    const guestLed = await createProject(as(owner), ws, {
      id: newId(),
      name: `Guest-led ${tag}`,
      teamIds: [eng],
      leadId: guest,
    });
    expect(await subscribers("projectId", guestLed.id)).toEqual(["owner:creator:true"]);
    const goal = await createInitiative(as(owner), ws, {
      id: newId(),
      name: `Goal ${tag}`,
      ownerId: other,
    });
    expect(await subscribers("initiativeId", goal.id)).toEqual([
      "other:lead:true",
      "owner:creator:true",
    ]);
  });

  it("stores the team bell settings per user, for teams they can see", async () => {
    const before = await head();
    const setting = await createTeamNotificationSetting(as(member), ws, {
      id: newId(),
      teamId: eng,
      issueAdded: true,
    });
    expect(setting).toMatchObject({
      userId: member,
      teamId: eng,
      issueAdded: true,
      issueDone: false,
    });
    const next = await updateTeamNotificationSetting(as(member), ws, setting.id, {
      issueDone: true,
    });
    expect(next).toMatchObject({ issueAdded: true, issueDone: true });
    expect(await actionsSince(before, "team_notification_setting")).toEqual([
      `I:user:${member}`,
      `U:user:${member}`,
    ]);
    await expect(
      createTeamNotificationSetting(as(member), ws, { id: newId(), teamId: secret }),
    ).rejects.toMatchObject({ code: "not_found" });
    await expect(
      updateTeamNotificationSetting(as(other), ws, setting.id, { issueDone: false }),
    ).rejects.toMatchObject({ code: "not_found" });
  });
});
