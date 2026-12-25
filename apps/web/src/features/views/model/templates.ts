/** Starter views offered on an empty Views tab (V6): one click makes a personal copy. */
import type { CreateViewInput, ViewFilterGroup, ViewKind, ViewSetCondition } from "@clyra/domain";

export type ViewTemplate = {
  id: string;
  name: string;
  description: string;
  kind: ViewKind;
  filter: ViewFilterGroup;
  display?: Record<string, unknown>;
};

const and = (children: ViewFilterGroup["children"]): ViewFilterGroup => ({
  kind: "group",
  combinator: "and",
  children,
});

/** `bugLabelIds`: labels named "Bug" in the workspace; "My open bugs" needs at least one. */
export function viewTemplates(kind: ViewKind, bugLabelIds: readonly string[]): ViewTemplate[] {
  if (kind === "issue") {
    const open: ViewSetCondition = {
      kind: "set",
      field: "statusType",
      op: "is",
      values: ["unstarted", "started"],
    };
    const mine: ViewSetCondition = { kind: "set", field: "assignee", op: "is", values: ["me"] };
    return [
      bugLabelIds.length
        ? {
            id: "my-open-bugs",
            name: "My open bugs",
            description: "Bugs assigned to you that aren't done.",
            kind,
            filter: and([
              mine,
              open,
              { kind: "set", field: "label", op: "is", values: [...bugLabelIds] },
            ]),
          }
        : {
            id: "my-open-issues",
            name: "My open issues",
            description: "Issues assigned to you that aren't done.",
            kind,
            filter: and([mine, open]),
          },
      {
        id: "done-this-week",
        name: "Done this week",
        description: "Issues completed in the last 7 days.",
        kind,
        filter: and([{ kind: "date", field: "completedAt", op: "inLast", days: 7 }]),
        display: { grouping: "assignee" },
      },
    ];
  }
  if (kind === "project")
    return [
      {
        id: "at-risk-projects",
        name: "At risk projects",
        description: "Projects whose latest update says at risk or off track.",
        kind,
        filter: and([{ kind: "set", field: "health", op: "is", values: ["at_risk", "off_track"] }]),
      },
      {
        id: "projects-by-initiative",
        name: "Projects by initiative",
        description: "Every project, grouped by the initiative it belongs to.",
        kind,
        filter: and([]),
        display: { grouping: "initiative" },
      },
      {
        id: "ending-soon",
        name: "Ending soon",
        description: "Planned or started projects due in the next 30 days.",
        kind,
        filter: and([
          { kind: "set", field: "status", op: "is", values: ["planned", "started"] },
          { kind: "date", field: "targetDate", op: "inNext", days: 30 },
        ]),
      },
    ];
  return [
    {
      id: "active-initiatives",
      name: "Active initiatives",
      description: "Initiatives in progress, grouped by health.",
      kind,
      filter: and([{ kind: "set", field: "status", op: "is", values: ["active"] }]),
      display: { grouping: "health" },
    },
  ];
}

export const templateInput = (t: ViewTemplate): Omit<CreateViewInput, "id"> => ({
  kind: t.kind,
  name: t.name,
  description: t.description,
  filter: t.filter,
  display: t.display ?? {},
  scope: "personal",
});
