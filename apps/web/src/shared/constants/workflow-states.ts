import type { WorkflowStateType } from "@clyra/domain";

/** Status types as issue lists, filters and the inbox name them. */
export const STATE_TYPE_LABELS = {
  triage: "Triage",
  backlog: "Backlog",
  unstarted: "Todo",
  started: "In Progress",
  completed: "Done",
  canceled: "Canceled",
} as const satisfies Record<WorkflowStateType, string>;

/** Status types by their category names, as workflow and SLA settings show them. */
export const STATE_TYPE_NAMES = {
  triage: "Triage",
  backlog: "Backlog",
  unstarted: "Unstarted",
  started: "Started",
  completed: "Completed",
  canceled: "Canceled",
} as const satisfies Record<WorkflowStateType, string>;
