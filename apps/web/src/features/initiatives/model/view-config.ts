/** What the initiatives list can show: tabs, groupings, orderings and columns. */
import { INITIATIVE_STATUSES, type InitiativeStatus } from "@clyra/domain";

/** The list's tabs and the statuses each shows. Completed and canceled live under All. */
export const INITIATIVE_TABS = [
  { id: "active", label: "Active", statuses: ["active"] },
  { id: "planned", label: "Planned", statuses: ["proposed", "planned"] },
  { id: "all", label: "All initiatives", statuses: INITIATIVE_STATUSES.map((s) => s.id) },
] as const satisfies readonly {
  id: string;
  label: string;
  statuses: readonly InitiativeStatus[];
}[];
export type InitiativeTab = (typeof INITIATIVE_TABS)[number]["id"];

export const tabStatuses = (tab: InitiativeTab): readonly InitiativeStatus[] =>
  INITIATIVE_TABS.find((t) => t.id === tab)?.statuses ?? [];

export const GROUPINGS = [
  { id: "none", label: "No grouping" },
  { id: "team", label: "Contributing team" },
  { id: "owner", label: "Owner" },
  { id: "health", label: "Health" },
  { id: "status", label: "Status" },
  { id: "priority", label: "Priority" },
  { id: "label", label: "Label" },
] as const;
export type Grouping = (typeof GROUPINGS)[number]["id"];

export const ORDERINGS = [
  { id: "name", label: "Name" },
  { id: "status", label: "Status" },
  { id: "manual", label: "Manual" },
  { id: "healthUpdated", label: "Health updated" },
  { id: "updated", label: "Updated" },
  { id: "targetDate", label: "Target date" },
  { id: "priority", label: "Priority" },
] as const;
export type Ordering = (typeof ORDERINGS)[number]["id"];

/** Columns and inline details, in the order the display menu lists them. */
export const DISPLAY_PROPERTIES = [
  { id: "id", label: "ID" },
  { id: "description", label: "Description" },
  { id: "owner", label: "Owner" },
  { id: "status", label: "Status" },
  { id: "priority", label: "Priority" },
  { id: "teams", label: "Contributing teams" },
  { id: "health", label: "Health" },
  { id: "projects", label: "Projects" },
  { id: "activeProjects", label: "Active projects" },
  { id: "targetDate", label: "Target date" },
  { id: "created", label: "Created" },
  { id: "updated", label: "Updated" },
  { id: "completed", label: "Completed" },
  { id: "labels", label: "Labels" },
] as const;
export type DisplayProperty = (typeof DISPLAY_PROPERTIES)[number]["id"];

export const DEFAULT_PROPERTIES: DisplayProperty[] = [
  "description",
  "owner",
  "priority",
  "health",
  "projects",
  "activeProjects",
  "targetDate",
];
