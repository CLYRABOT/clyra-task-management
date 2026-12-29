import type { OutboxEvent } from "@clyra/commands";
import { describe, expect, it } from "vitest";
import { NO_FACTS, notificationCandidates } from "../../notify-rules.ts";

const base = { id: "e1", workspaceId: "w", actorId: "actor", createdAt: "2026-01-01T00:00:00Z" };
const event = (e: Pick<OutboxEvent, "topic" | "payload">) => ({ ...base, ...e }) as OutboxEvent;
const summary = (cs: ReturnType<typeof notificationCandidates>) =>
  cs.map((c) => `${c.userId}:${c.type}`);

describe("notification rules", () => {
  it("tells a new assignee and the team's watchers about a new issue", () => {
    const e = event({
      topic: "issue.created",
      payload: { issueId: "i", teamId: "t", assigneeId: "bob", parentId: null },
    });
    expect(summary(notificationCandidates(e, { ...NO_FACTS, teamIssueAdded: ["ann"] }))).toEqual([
      "bob:issue_assigned",
      "ann:team_issue_added",
    ]);
  });

  it("tells subscribers about status changes, and done-watchers when it closes", () => {
    const e = event({
      topic: "issue.updated",
      payload: { issueId: "i", teamId: "t", changes: { stateId: { from: "s1", to: "s2" } } },
    });
    const facts = { ...NO_FACTS, subscribers: ["ann"], teamIssueDone: ["cat"] };
    expect(summary(notificationCandidates(e, { ...facts, stateTypes: { s2: "started" } }))).toEqual(
      ["ann:issue_status"],
    );
    const closed = notificationCandidates(e, { ...facts, stateTypes: { s2: "completed" } });
    expect(summary(closed)).toEqual(["ann:issue_status", "cat:team_issue_done"]);
    expect(closed[0]?.data).toEqual({ fromStateId: "s1", toStateId: "s2" });
  });

  it("covers assignment, urgent priority and moves in one update", () => {
    const e = event({
      topic: "issue.updated",
      payload: {
        issueId: "i",
        teamId: "t2",
        changes: {
          assigneeId: { from: null, to: "bob" },
          priority: { from: 3, to: 1 },
          teamId: { from: "t1", to: "t2" },
        },
      },
    });
    const facts = { ...NO_FACTS, subscribers: ["ann"], teamIssueAdded: ["cat"] };
    expect(summary(notificationCandidates(e, facts))).toEqual([
      "bob:issue_assigned",
      "ann:issue_priority_urgent",
      "cat:team_issue_added",
    ]);
    // Unassigning tells nobody; lowering priority isn't urgent.
    const quiet = event({
      topic: "issue.updated",
      payload: {
        issueId: "i",
        teamId: "t",
        changes: { assigneeId: { from: "bob", to: null }, priority: { from: 1, to: 2 } },
      },
    });
    expect(notificationCandidates(quiet, facts)).toEqual([]);
  });

  it("splits a comment into mentions, thread replies and subscriber comments", () => {
    const e = event({
      topic: "comment.created",
      payload: {
        commentId: "c",
        issueId: "i",
        teamId: "t",
        parentId: "p",
        mentionedUserIds: ["dan"],
      },
    });
    const facts = { ...NO_FACTS, subscribers: ["ann"], threadParticipants: ["bob"] };
    expect(summary(notificationCandidates(e, facts))).toEqual([
      "dan:issue_mentioned",
      "bob:issue_comment_reply",
      "ann:issue_comment",
    ]);
  });

  it("tells people mentioned in a description, and update readers", () => {
    const doc = event({
      topic: "richdoc.saved",
      payload: { name: "issue:i:description", issueId: "i", mentionedUserIds: ["dan"] },
    });
    expect(summary(notificationCandidates(doc, NO_FACTS))).toEqual(["dan:issue_mentioned"]);
    // Events queued before mentions were tracked carry none.
    const old = event({
      topic: "richdoc.saved",
      payload: { name: "issue:i:description", issueId: "i" },
    });
    expect(notificationCandidates(old, NO_FACTS)).toEqual([]);

    const update = event({
      topic: "project_update.created",
      payload: { updateId: "u", projectId: "p", health: "onTrack" },
    });
    expect(
      summary(
        notificationCandidates(update, {
          ...NO_FACTS,
          subscribers: ["ann"],
          projectPeople: ["bob"],
        }),
      ),
    ).toEqual(["ann:project_update", "bob:project_update"]);
  });

  it("tells people about documents: mentions, shares and significant edits", () => {
    const saved = event({
      topic: "richdoc.saved",
      payload: { name: "document:d:body", documentId: "d", mentionedUserIds: ["dan"] },
    });
    expect(summary(notificationCandidates(saved, NO_FACTS))).toEqual(["dan:document_mentioned"]);
    const shared = event({
      topic: "document.shared",
      payload: { documentId: "d", principalId: "eve" },
    });
    expect(summary(notificationCandidates(shared, NO_FACTS))).toEqual(["eve:document_shared"]);
    const changed = event({ topic: "document.changed", payload: { documentId: "d" } });
    expect(
      summary(notificationCandidates(changed, { ...NO_FACTS, subscribers: ["ann", "bob"] })),
    ).toEqual(["ann:document_changed", "bob:document_changed"]);
  });

  it("splits a document comment like an issue one, with document types", () => {
    const reply = event({
      topic: "comment.created",
      payload: {
        commentId: "c",
        issueId: null,
        documentId: "d",
        teamId: null,
        parentId: "p",
        mentionedUserIds: ["dan"],
      },
    });
    expect(
      summary(
        notificationCandidates(reply, {
          ...NO_FACTS,
          subscribers: ["ann"],
          threadParticipants: ["bob"],
        }),
      ),
    ).toEqual(["dan:document_mentioned", "bob:document_comment_reply", "ann:document_comment"]);
  });
});
