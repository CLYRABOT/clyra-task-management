import type { OutboxEvent } from "@clyra/commands";
import { describe, expect, it } from "vitest";
import { NO_FACTS, type NotifyFacts, notificationCandidates } from "../../index.ts";

const base = { id: "e1", workspaceId: "w", actorId: "actor", createdAt: "2026-01-01T00:00:00Z" };
const anEvent = (e: Pick<OutboxEvent, "topic" | "payload">) => ({ ...base, ...e }) as OutboxEvent;
/** Who is told what, as `person:type`, in the order the rules produce them. */
const told = (e: OutboxEvent, facts: Partial<NotifyFacts> = {}) =>
  notificationCandidates(e, { ...NO_FACTS, ...facts }).map((c) => `${c.userId}:${c.type}`);

const issueUpdated = (changes: Record<string, { from: unknown; to: unknown }>, teamId = "t") =>
  anEvent({ topic: "issue.updated", payload: { issueId: "i", teamId, changes } });

describe("Notifications: who is told", () => {
  describe("issues", () => {
    it("tells a new issue's assignee, then the team's new-issue watchers", () => {
      const created = anEvent({
        topic: "issue.created",
        payload: { issueId: "i", teamId: "t", assigneeId: "bob", parentId: null },
      });
      expect(told(created, { teamIssueAdded: ["ann"] })).toEqual([
        "bob:issue_assigned",
        "ann:team_issue_added",
      ]);
    });

    it("tells subscribers about a status change, with the old and new status", () => {
      const moved = issueUpdated({ stateId: { from: "s1", to: "s2" } });
      const candidates = notificationCandidates(moved, {
        ...NO_FACTS,
        subscribers: ["ann"],
        stateTypes: { s2: "started" },
      });
      expect(candidates.map((c) => `${c.userId}:${c.type}`)).toEqual(["ann:issue_status"]);
      expect(candidates[0]?.data).toEqual({ fromStateId: "s1", toStateId: "s2" });
    });

    it("tells the team's done-watchers only when the issue reaches a completed status", () => {
      const moved = issueUpdated({ stateId: { from: "s1", to: "s2" } });
      const facts = { subscribers: ["ann"], teamIssueDone: ["cat"] };
      expect(told(moved, { ...facts, stateTypes: { s2: "started" } })).toEqual([
        "ann:issue_status",
      ]);
      expect(told(moved, { ...facts, stateTypes: { s2: "completed" } })).toEqual([
        "ann:issue_status",
        "cat:team_issue_done",
      ]);
    });

    it("covers an assignment, urgent priority and a team move made in one update", () => {
      const update = issueUpdated(
        {
          assigneeId: { from: null, to: "bob" },
          priority: { from: 3, to: 1 },
          teamId: { from: "t1", to: "t2" },
        },
        "t2",
      );
      expect(told(update, { subscribers: ["ann"], teamIssueAdded: ["cat"] })).toEqual([
        "bob:issue_assigned",
        "ann:issue_priority_urgent",
        "cat:team_issue_added",
      ]);
    });

    it("tells nobody when an issue is unassigned", () => {
      const unassigned = issueUpdated({ assigneeId: { from: "bob", to: null } });
      expect(told(unassigned, { subscribers: ["ann"], teamIssueAdded: ["cat"] })).toEqual([]);
    });

    it("tells nobody when priority is lowered from urgent", () => {
      const lowered = issueUpdated({ priority: { from: 1, to: 2 } });
      expect(told(lowered, { subscribers: ["ann"], teamIssueAdded: ["cat"] })).toEqual([]);
    });

    it("splits a comment into mentions, thread replies and subscriber comments", () => {
      const reply = anEvent({
        topic: "comment.created",
        payload: {
          commentId: "c",
          issueId: "i",
          teamId: "t",
          parentId: "p",
          mentionedUserIds: ["dan"],
        },
      });
      expect(told(reply, { subscribers: ["ann"], threadParticipants: ["bob"] })).toEqual([
        "dan:issue_mentioned",
        "bob:issue_comment_reply",
        "ann:issue_comment",
      ]);
    });

    it("tells people mentioned in a description", () => {
      const saved = anEvent({
        topic: "richdoc.saved",
        payload: { name: "issue:i:description", issueId: "i", mentionedUserIds: ["dan"] },
      });
      expect(told(saved)).toEqual(["dan:issue_mentioned"]);
    });

    it("tells nobody about a description saved before mentions were tracked", () => {
      const old = anEvent({
        topic: "richdoc.saved",
        payload: { name: "issue:i:description", issueId: "i" },
      });
      expect(told(old)).toEqual([]);
    });
  });

  describe("projects", () => {
    it("tells subscribers and the project's people about a project update", () => {
      const update = anEvent({
        topic: "project_update.created",
        payload: { updateId: "u", projectId: "p", health: "onTrack" },
      });
      expect(told(update, { subscribers: ["ann"], projectPeople: ["bob"] })).toEqual([
        "ann:project_update",
        "bob:project_update",
      ]);
    });
  });

  describe("documents", () => {
    it("tells people mentioned in a document", () => {
      const saved = anEvent({
        topic: "richdoc.saved",
        payload: { name: "document:d:body", documentId: "d", mentionedUserIds: ["dan"] },
      });
      expect(told(saved)).toEqual(["dan:document_mentioned"]);
    });

    it("tells the person a document was shared with", () => {
      const shared = anEvent({
        topic: "document.shared",
        payload: { documentId: "d", principalId: "eve" },
      });
      expect(told(shared)).toEqual(["eve:document_shared"]);
    });

    it("tells subscribers about a significant edit", () => {
      const changed = anEvent({ topic: "document.changed", payload: { documentId: "d" } });
      expect(told(changed, { subscribers: ["ann", "bob"] })).toEqual([
        "ann:document_changed",
        "bob:document_changed",
      ]);
    });

    it("splits a document comment like an issue one, with document types", () => {
      const reply = anEvent({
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
      expect(told(reply, { subscribers: ["ann"], threadParticipants: ["bob"] })).toEqual([
        "dan:document_mentioned",
        "bob:document_comment_reply",
        "ann:document_comment",
      ]);
    });
  });
});
