import { describe, expect, it } from "vitest";
import { reminderMatches, type SyncedReminder, setReminderSchema } from "../../index.ts";

const id = "0190a1b2-0000-7000-8000-000000000001";
const remindAt = "2027-01-01T09:00:00.000Z";

describe("What a reminder can be set on", () => {
  it("accepts a reminder on a document", () => {
    const onDocument = { id, target: { kind: "document", documentId: id }, remindAt };
    expect(setReminderSchema.safeParse(onDocument).success).toBe(true);
  });

  it("refuses a reminder on a project", () => {
    const onProject = { id, target: { kind: "project", projectId: id }, remindAt };
    expect(setReminderSchema.safeParse(onProject).success).toBe(false);
  });
});

describe("Finding the reminder for an item", () => {
  const documentReminder = { issueId: null, documentId: id } as SyncedReminder;

  it("finds a document's reminder on that document", () => {
    expect(reminderMatches(documentReminder, { kind: "document", documentId: id })).toBe(true);
  });

  it("doesn't show a document's reminder on an issue with the same id", () => {
    expect(reminderMatches(documentReminder, { kind: "issue", issueId: id })).toBe(false);
  });
});
