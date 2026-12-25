/** The viewer's reminders ("Remind me"): read from the replica, written through the sync engine. */
import { newId, type ReminderTarget, reminderMatches, type SyncedReminder } from "@clyra/domain";
import { useSelector } from "@tanstack/react-store";
import { useMemo } from "react";
import { issuesStore } from "./store.ts";
import { engineFor } from "./sync.ts";

type Draft = Record<string, unknown>;

const mine = (workspaceId: string) => {
  const s = issuesStore.state;
  const viewer = s.viewerId[workspaceId];
  return s.reminders.filter((r) => r.workspaceId === workspaceId && r.userId === viewer);
};

/** The viewer's reminder about this issue or document, if one is set. */
export function useReminderFor(
  workspaceId: string,
  target: ReminderTarget,
): SyncedReminder | undefined {
  const reminders = useSelector(issuesStore, (s) => s.reminders);
  const viewer = useSelector(issuesStore, (s) => s.viewerId[workspaceId]);
  const key = target.kind === "issue" ? target.issueId : target.documentId;
  // biome-ignore lint/correctness/useExhaustiveDependencies: `key` stands for the target.
  return useMemo(
    () =>
      reminders.find(
        (r) => r.workspaceId === workspaceId && r.userId === viewer && reminderMatches(r, target),
      ),
    [reminders, workspaceId, viewer, key],
  );
}

/** Remind the viewer at `at`; moves the reminder they already have on this thing. */
export function setReminder(workspaceId: string, target: ReminderTarget, at: Date): Promise<void> {
  const engine = engineFor(workspaceId);
  const remindAt = at.toISOString();
  const existing = mine(workspaceId).find((r) => reminderMatches(r, target));
  if (existing)
    return engine.mutate(
      [{ op: "update", model: "reminder", id: existing.id, data: { remindAt } }],
      () => {
        engine.collections.reminder.update(existing.id, (d: Draft) => {
          d.remindAt = remindAt;
        });
      },
    );
  const now = new Date().toISOString();
  const row: SyncedReminder = {
    id: newId(),
    workspaceId,
    userId: issuesStore.state.viewerId[workspaceId] ?? "",
    issueId: target.kind === "issue" ? target.issueId : null,
    documentId: target.kind === "document" ? target.documentId : null,
    remindAt,
    createdAt: now,
    updatedAt: now,
  };
  return engine.mutate(
    [{ op: "create", model: "reminder", data: { id: row.id, target, remindAt } }],
    () => {
      engine.collections.reminder.insert(row);
    },
  );
}

export function cancelReminder(workspaceId: string, id: string): Promise<void> {
  const engine = engineFor(workspaceId);
  return engine.mutate([{ op: "delete", model: "reminder", id }], () => {
    engine.collections.reminder.delete(id);
  });
}
