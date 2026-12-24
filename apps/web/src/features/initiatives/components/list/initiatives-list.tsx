/** The scrolling list: sticky column headers, then each section (group) and its rows. */
import { cn } from "@clyra/ui/lib/utils";
import type { InitiativeLookups } from "../../data/use-initiative-list.ts";
import type { ListView } from "../../model/rows.ts";
import type { DisplayProperty, Grouping } from "../../model/view-config.ts";
import { visibleColumns } from "./columns.tsx";
import { GroupHeader } from "./group-header.tsx";
import { InitiativeRow, indentWidth } from "./initiative-row.tsx";

export function InitiativesList({
  list,
  grouping,
  properties,
  lookups,
  collapsed,
  onToggle,
  workspaceKey,
  children,
}: {
  list: ListView;
  grouping: Grouping;
  properties: readonly DisplayProperty[];
  lookups: InitiativeLookups;
  collapsed: ReadonlySet<string>;
  onToggle: (key: string) => void;
  workspaceKey: string;
  /** Shown above the rows, under the headers (the inline composer). */
  children?: React.ReactNode;
}) {
  const columns = visibleColumns(properties);
  return (
    <div className="min-h-0 flex-1 overflow-y-auto">
      <div
        aria-hidden="true"
        // Same insets as the rows: the list's px-2 plus the row link's pr-4.
        className="sticky top-0 z-10 hidden h-9 items-center gap-4 bg-background pr-6 pl-2 text-[12px] text-muted-foreground md:flex"
      >
        <span className="flex-1" style={{ paddingLeft: indentWidth(0) }}>
          Name
        </span>
        {columns.map((c) => (
          <span key={c.id} className={cn("shrink-0", c.className)}>
            {c.header}
          </span>
        ))}
      </div>
      {children}
      {list.sections.map((section) => {
        const headingId = `initiative-group-${section.key}`;
        return (
          <section key={section.key} aria-labelledby={grouping === "none" ? undefined : headingId}>
            {grouping !== "none" && (
              <GroupHeader
                grouping={grouping}
                value={section.value}
                count={section.count}
                collapsed={collapsed.has(section.key)}
                onToggle={() => onToggle(section.key)}
                lookups={lookups}
                headingId={headingId}
              />
            )}
            {section.rows.length > 0 && (
              <ul aria-label="Initiatives" className="px-1 md:px-2">
                {section.rows.map((row) => (
                  <InitiativeRow
                    key={row.key}
                    row={row}
                    columns={columns}
                    properties={properties}
                    lookups={lookups}
                    collapsed={collapsed.has(row.key)}
                    onToggle={() => onToggle(row.key)}
                    workspaceKey={workspaceKey}
                  />
                ))}
              </ul>
            )}
          </section>
        );
      })}
    </div>
  );
}
