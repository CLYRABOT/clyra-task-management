import { createDb, runMigrations, schema } from "@clyra/db";
import { newId } from "@clyra/domain";
import { jsonToYUpdate } from "@clyra/richtext";
import { and, asc, eq } from "drizzle-orm";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import {
  createComment,
  createInitiative,
  createProject,
  createSubscription,
  saveRichDoc,
  updateIssue,
  updateSubscription,
} from "../../../index.ts";
import { aWorld, outcome, type Person, type World } from "../../../testing/index.ts";

const url = process.env.DATABASE_URL ?? "";

describe.skipIf(!url)("Following issues, projects and initiatives", () => {
  const { db, pool } = createDb(url || "postgres://unused");
  let world: World;
  let assignee: Person;
  let teammate: Person;
  let guest: Person;
  let teamId = "";
  let privateTeamId = "";

  /** Who follows a thing, as "name:reason:active", sorted. */
  const followers = async (column: "issueId" | "projectId" | "initiativeId", id: string) => {
    const names = new Map(
      [world.owner, assignee, teammate, guest].map((p) => [p.id, p.name.toLowerCase()]),
    );
    return (await db.select().from(schema.subscription).where(eq(schema.subscription[column], id)))
      .map((s) => `${names.get(s.userId) ?? "unknown"}:${s.reason}:${s.active}`)
      .sort();
  };
  const subscriptionOf = async (issueId: string, person: Person) => {
    const [row] = await db
      .select()
      .from(schema.subscription)
      .where(
        and(eq(schema.subscription.issueId, issueId), eq(schema.subscription.userId, person.id)),
      );
    if (!row) throw new Error("no subscription");
    return row;
  };
  const follow = (person: Person, issueId: string) =>
    createSubscription(person.as, world.workspaceId, {
      id: newId(),
      target: { kind: "issue", issueId },
    });
  const anIssueFor = async (to: Person | null = null, inTeam = teamId) =>
    (await world.anIssue(inTeam, { assigneeId: to?.id ?? null })).id;
  const aDescriptionMentioning = (person: Person) =>
    jsonToYUpdate({
      type: "doc",
      content: [
        {
          type: "paragraph",
          content: [
            { type: "text", text: "ping " },
            { type: "mention", attrs: { id: person.id, label: "someone" } },
          ],
        },
      ],
    });

  beforeAll(async () => {
    await runMigrations(url);
    world = await aWorld(db, "Subs");
    assignee = await world.aPerson("Assignee", "member");
    teammate = await world.aPerson("Teammate", "member");
    guest = await world.aPerson("Guest", "guest");
    teamId = (await world.aTeam()).id;
    privateTeamId = (await world.aTeam("Secret", "SEC")).id;
    await db.update(schema.team).set({ private: true }).where(eq(schema.team.id, privateTeamId));
  });
  afterAll(() => pool.end());

  describe("automatic subscriptions on issues", () => {
    it("subscribes the creator and the assignee of a new issue", async () => {
      const issueId = await anIssueFor(assignee);
      expect(await followers("issueId", issueId)).toEqual([
        "assignee:assignee:true",
        "owner:creator:true",
      ]);
    });

    it("syncs each subscription only to the person it belongs to", async () => {
      const before = await world.syncHead();
      await anIssueFor(assignee);
      const actions = (await world.syncedSince(before))
        .filter((a) => a.model === "subscription")
        .map((a) => `${a.action}:${[...a.syncGroups].join(",")}`);
      expect(actions).toEqual([`I:user:${world.owner.id}`, `I:user:${assignee.id}`]);
    });

    it("subscribes someone who comments", async () => {
      const issueId = await anIssueFor();
      await createComment(teammate.as, world.workspaceId, {
        id: newId(),
        issueId,
        body: {
          type: "doc",
          content: [{ type: "paragraph", content: [{ type: "text", text: "+1" }] }],
        },
      });
      expect(await followers("issueId", issueId)).toContain("teammate:commenter:true");
    });

    it("subscribes someone mentioned in the description", async () => {
      const issueId = await anIssueFor();
      await saveRichDoc(world.owner.as, {
        name: `issue:${issueId}:description`,
        workspaceId: world.workspaceId,
        state: aDescriptionMentioning(assignee),
      });
      expect(await followers("issueId", issueId)).toEqual([
        "assignee:mentioned:true",
        "owner:creator:true",
      ]);
    });

    it("reports a mention as new only the first time the description is saved with it", async () => {
      // Given a description saved twice with the same mention
      const issueId = await anIssueFor();
      const save = () =>
        saveRichDoc(world.owner.as, {
          name: `issue:${issueId}:description`,
          workspaceId: world.workspaceId,
          state: aDescriptionMentioning(assignee),
        });
      await save();
      await save();
      // Then only the first save names the mentioned person
      const saved = await db
        .select()
        .from(schema.outbox)
        .where(eq(schema.outbox.topic, "richdoc.saved"))
        .orderBy(asc(schema.outbox.id));
      const forIssue = saved.filter((e) => (e.payload as { issueId?: string }).issueId === issueId);
      expect(
        forIssue.map((e) => (e.payload as { mentionedUserIds?: string[] }).mentionedUserIds),
      ).toEqual([[assignee.id], []]);
    });

    it("keeps an unsubscribe when the person is assigned again", async () => {
      // Given an assignee who unsubscribed
      const issueId = await anIssueFor(assignee);
      const sub = await subscriptionOf(issueId, assignee);
      await updateSubscription(assignee.as, world.workspaceId, sub.id, { active: false });
      // When they are unassigned and assigned again
      await updateIssue(world.owner.as, world.workspaceId, issueId, { assigneeId: null });
      await updateIssue(world.owner.as, world.workspaceId, issueId, { assigneeId: assignee.id });
      // Then they stay unsubscribed
      expect(await followers("issueId", issueId)).toContain("assignee:assignee:false");
    });
  });

  describe("changing your own subscription", () => {
    it("lets the person subscribe again after unsubscribing", async () => {
      const issueId = await anIssueFor(assignee);
      const sub = await subscriptionOf(issueId, assignee);
      await updateSubscription(assignee.as, world.workspaceId, sub.id, { active: false });
      await updateSubscription(assignee.as, world.workspaceId, sub.id, { active: true });
      expect(await followers("issueId", issueId)).toContain("assignee:assignee:true");
    });

    it("treats someone else's subscription as missing", async () => {
      const issueId = await anIssueFor(assignee);
      const sub = await subscriptionOf(issueId, assignee);
      expect(
        await outcome(
          updateSubscription(teammate.as, world.workspaceId, sub.id, { active: false }),
        ),
      ).toBe("not_found");
    });
  });

  describe("subscribing by hand", () => {
    it("returns the existing subscription when the person subscribes twice", async () => {
      // A replica that hasn't seen the row yet sends a second create
      const issueId = await anIssueFor();
      const first = await follow(teammate, issueId);
      const again = await follow(teammate, issueId);
      expect(again.id).toBe(first.id);
    });

    it("turns an inactive subscription back on", async () => {
      const issueId = await anIssueFor();
      const first = await follow(teammate, issueId);
      await updateSubscription(teammate.as, world.workspaceId, first.id, { active: false });
      expect(await follow(teammate, issueId)).toMatchObject({ id: first.id, active: true });
    });

    it("refuses an issue in a private team the person isn't in", async () => {
      const hidden = await anIssueFor(null, privateTeamId);
      expect(await outcome(follow(assignee, hidden))).toBe("not_found");
    });

    it("refuses a guest an issue of a team they aren't in", async () => {
      const open = await anIssueFor();
      expect(await outcome(follow(guest, open))).toBe("not_found");
    });
  });

  describe("projects and initiatives", () => {
    const aProjectLedBy = (lead: Person) =>
      createProject(world.owner.as, world.workspaceId, {
        id: newId(),
        name: `Project ${newId().slice(-6)}`,
        teamIds: [teamId],
        leadId: lead.id,
      });

    it("subscribes the creator and the lead of a project", async () => {
      const project = await aProjectLedBy(assignee);
      expect(await followers("projectId", project.id)).toEqual([
        "assignee:lead:true",
        "owner:creator:true",
      ]);
    });

    it("doesn't subscribe a lead who can't see the project", async () => {
      // A guest outside the project's team can't see it
      const project = await aProjectLedBy(guest);
      expect(await followers("projectId", project.id)).toEqual(["owner:creator:true"]);
    });

    it("subscribes the creator and the owner of an initiative, the owner as lead", async () => {
      const goal = await createInitiative(world.owner.as, world.workspaceId, {
        id: newId(),
        name: `Goal ${newId().slice(-6)}`,
        ownerId: teammate.id,
      });
      expect(await followers("initiativeId", goal.id)).toEqual([
        "owner:creator:true",
        "teammate:lead:true",
      ]);
    });
  });
});
