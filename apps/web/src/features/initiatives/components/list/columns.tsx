/**
 * The list's columns, in screen order. The header and every row read this, so a column is
 * added in one place. `id` and `description` aren't columns: they show inline with the name.
 */
import type { ReactNode } from "react";
import type { InitiativeLookups } from "../../data/use-initiative-list.ts";
import type { InitiativeFacts } from "../../model/facts.ts";
import type { DisplayProperty } from "../../model/view-config.ts";
import {
  ActiveProjectsCell,
  DateCell,
  HealthCell,
  LabelsCell,
  OwnerCell,
  PriorityCell,
  ProjectsCell,
  StatusCell,
  TargetCell,
  TeamsCell,
} from "./cells.tsx";

export type Column = {
  id: Exclude<DisplayProperty, "id" | "description">;
  header: string;
  /** Width, shared by the header cell and the row cells. */
  className: string;
  /** Small enough to keep on phones, where the other columns are hidden. */
  mobile?: boolean;
  render: (facts: InitiativeFacts, lookups: InitiativeLookups) => ReactNode;
};

export const COLUMNS: Column[] = [
  {
    id: "priority",
    header: "Priority",
    className: "w-16",
    mobile: true,
    render: (f, l) => <PriorityCell facts={f} lookups={l} />,
  },
  {
    id: "owner",
    header: "Owner",
    className: "w-16",
    mobile: true,
    render: (f, l) => <OwnerCell facts={f} lookups={l} />,
  },
  {
    id: "status",
    header: "Status",
    className: "w-28",
    render: (f, l) => <StatusCell facts={f} lookups={l} />,
  },
  {
    id: "teams",
    header: "Teams",
    className: "w-32",
    render: (f, l) => <TeamsCell facts={f} lookups={l} />,
  },
  {
    id: "targetDate",
    header: "Target",
    className: "w-28",
    render: (f, l) => <TargetCell facts={f} lookups={l} />,
  },
  {
    id: "projects",
    header: "Projects",
    className: "w-20",
    render: (f, l) => <ProjectsCell facts={f} lookups={l} />,
  },
  {
    id: "health",
    header: "Health",
    className: "w-32",
    mobile: true,
    render: (f, l) => <HealthCell facts={f} lookups={l} />,
  },
  {
    id: "activeProjects",
    header: "Active projects",
    className: "w-36",
    render: (f, l) => <ActiveProjectsCell facts={f} lookups={l} />,
  },
  {
    id: "labels",
    header: "Labels",
    className: "w-40",
    render: (f, l) => <LabelsCell facts={f} lookups={l} />,
  },
  {
    id: "created",
    header: "Created",
    className: "w-20",
    render: (f) => <DateCell iso={f.initiative.createdAt} />,
  },
  {
    id: "updated",
    header: "Updated",
    className: "w-20",
    render: (f) => <DateCell iso={f.initiative.updatedAt} />,
  },
  {
    id: "completed",
    header: "Completed",
    className: "w-24",
    render: (f) => <DateCell iso={f.initiative.completedAt} />,
  },
];

export const visibleColumns = (properties: readonly DisplayProperty[]) =>
  COLUMNS.filter((c) => properties.includes(c.id));
