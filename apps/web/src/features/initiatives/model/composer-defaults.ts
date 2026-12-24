/**
 * What a new initiative starts with when created from the list: whatever keeps it visible
 * in the current tab and filters, so it doesn't vanish the moment it's created.
 */
import type { InitiativeStatus, Priority } from "@clyra/domain";
import { type FilterGroup, ME, NONE, selectedValues } from "./filters.ts";
import { type InitiativeTab, tabStatuses } from "./view-config.ts";

export type ComposerDefaults = {
  status: InitiativeStatus;
  priority: Priority;
  ownerId: string | null;
  labelIds: string[];
};

export function composerDefaults(
  tab: InitiativeTab,
  filter: FilterGroup,
  viewerId: string,
): ComposerDefaults {
  const allowed = tabStatuses(tab);
  const filtered = selectedValues(filter, "status") as InitiativeStatus[];
  const fits = filtered.find((s) => allowed.length === 0 || allowed.includes(s));
  // Planned is the natural start; the Active tab means it's already under way.
  const status: InitiativeStatus =
    fits ?? (allowed.includes("planned") ? "planned" : (allowed[0] ?? "planned"));

  const priorities = selectedValues(filter, "priority");
  const priority = (priorities.length === 1 ? Number(priorities[0]) : 0) as Priority;

  const owners = selectedValues(filter, "owner");
  const owner = owners.length === 1 ? owners[0] : undefined;
  const ownerId = owner === ME ? viewerId : owner && owner !== NONE ? owner : null;

  const labelIds = selectedValues(filter, "label").filter((v) => v !== NONE);
  return { status, priority, ownerId, labelIds };
}
