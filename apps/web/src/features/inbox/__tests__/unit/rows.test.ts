import type { SyncedNotification } from "@clyra/domain";
import { describe, expect, it } from "vitest";
import {
  buildInboxRows,
  describeNotification,
  type InboxOptions,
  snoozePresets,
} from "../../model/rows.ts";

let seq = 0;
const n = (over: Partial<SyncedNotification>): SyncedNotification => {
  seq++;
  return {
    id: `n${seq}`,
    workspaceId: "w",
    userId: "me",
    actorId: "ada",
    type: "issue_comment",
    issueId: null,
    commentId: null,
    projectId: null,
    initiativeId: null,
    projectUpdateId: null,
    initiativeUpdateId: null,
    documentId: null,
    data: {},
    readAt: null,
    snoozedUntil: null,
    createdAt: `2026-01-01T00:00:${String(seq).padStart(2, "0")}Z`,
    ...over,
  };
};
const NOW = Date.parse("2026-01-02T00:00:00Z");
const opts = (over: Partial<InboxOptions> = {}): InboxOptions => ({
  showSnoozed: false,
  unreadFirst: false,
  now: NOW,
  exists: () => true,
  ...over,
});

describe("inbox rows", () => {
  it("groups by subject, newest first, unread if any is", () => {
    const a1 = n({ issueId: "a", readAt: "2026-01-01T01:00:00Z" });
    const b1 = n({ projectId: "b", type: "project_update" });
    const a2 = n({ issueId: "a", type: "issue_assigned", readAt: "2026-01-01T01:00:00Z" });
    const a3 = n({ issueId: "a", readAt: null, type: "issue_status" });
    const rows = buildInboxRows([a1, b1, a2, a3], opts());
    expect(rows.map((r) => r.key)).toEqual(["issue:a", "project:b"]);
    expect(rows[0]?.latest.id).toBe(a3.id);
    expect(rows[0]?.ids).toEqual([a3.id, a2.id, a1.id]);
    expect(rows[0]?.unread).toBe(true);
  });

  it("hides snoozed notifications unless asked, and missing subjects always", () => {
    const later = "2026-01-03T00:00:00Z";
    const snoozed = n({ issueId: "s", snoozedUntil: later });
    const woke = n({ issueId: "w", snoozedUntil: "2026-01-01T12:00:00Z" });
    const gone = n({ issueId: "gone" });
    const exists = (s: { id: string }) => s.id !== "gone";
    expect(buildInboxRows([snoozed, woke, gone], opts({ exists })).map((r) => r.key)).toEqual([
      "issue:w",
    ]);
    const all = buildInboxRows([snoozed, woke, gone], opts({ exists, showSnoozed: true }));
    expect(all.map((r) => [r.key, r.snoozedUntil])).toEqual([
      ["issue:w", null],
      ["issue:s", later],
    ]);
  });

  it("splits Priority from Other, filters, and shows unreads only", () => {
    const mention = n({ issueId: "m", type: "issue_mentioned", readAt: "2026-01-01T01:00:00Z" });
    const sla = n({ issueId: "s", type: "issue_sla_breached" });
    const reminder = n({ documentId: "d", type: "reminder" });
    const all = [mention, sla, reminder];
    expect(buildInboxRows(all, opts({ tab: "priority" })).map((r) => r.key)).toEqual([
      "issue:s",
      "issue:m",
    ]);
    expect(buildInboxRows(all, opts({ tab: "other" })).map((r) => r.key)).toEqual(["document:d"]);
    expect(buildInboxRows(all, opts({ match: (x) => x.type === "reminder" })).length).toBe(1);
    expect(buildInboxRows(all, opts({ unreadOnly: true })).map((r) => r.key)).toEqual([
      "document:d",
      "issue:s",
    ]);
    expect(
      buildInboxRows(all, opts({ unreadOnly: true, stickyKey: "issue:m" })).map((r) => r.key),
    ).toContain("issue:m");
  });

  it("can put unread rows first", () => {
    const read = n({ issueId: "r", type: "issue_mentioned", readAt: "2026-01-01T01:00:00Z" });
    const unread = n({ issueId: "u", type: "issue_assigned" });
    const newest = n({ issueId: "x", type: "issue_mentioned", readAt: "2026-01-01T02:00:00Z" });
    expect(buildInboxRows([read, unread, newest], opts({ unreadFirst: true }))[0]?.key).toBe(
      "issue:u",
    );
    // The open row stays in the unread group after it is marked read, so it does not jump under the cursor.
    const sticky = buildInboxRows(
      [read, unread, newest],
      opts({ unreadFirst: true, stickyKey: "issue:r" }),
    );
    expect(sticky.map((r) => r.key)).toEqual(["issue:u", "issue:r", "issue:x"]);
  });

  it("describes notifications in words", () => {
    const lookups = {
      userName: (id: string | null) => (id === "ada" ? "Ada" : "Someone"),
      stateName: (id: unknown) => (id === "done" ? "Done" : null),
      teamName: (id: string | null) => (id === "t" ? "Engineering" : null),
    };
    expect(describeNotification(n({ type: "issue_assigned" }), lookups)).toBe(
      "Ada assigned the issue to you",
    );
    expect(
      describeNotification(n({ type: "issue_status", data: { toStateId: "done" } }), lookups),
    ).toBe("Ada changed the status to Done");
    expect(describeNotification(n({ type: "issue_mentioned", commentId: "c" }), lookups)).toBe(
      "Ada mentioned you in a comment",
    );
    expect(describeNotification(n({ type: "team_issue_added" }), lookups, "t")).toBe(
      "Ada added the issue to Engineering",
    );
    expect(describeNotification(n({ type: "team_issue_done", actorId: null }), lookups)).toBe(
      "Clyra closed the issue",
    );
  });

  it("offers snooze presets in the future", () => {
    const now = new Date(2026, 0, 7, 15, 30); // a Wednesday afternoon
    const presets = snoozePresets(now);
    expect(presets.map((p) => p.label)).toEqual([
      "In 1 hour",
      "In 3 hours",
      "Tomorrow",
      "Next week",
    ]);
    expect(presets.every((p) => p.until > now)).toBe(true);
    const nextWeek = presets[3]?.until;
    expect(nextWeek?.getDay()).toBe(1);
    expect(nextWeek?.getHours()).toBe(9);
  });
});
