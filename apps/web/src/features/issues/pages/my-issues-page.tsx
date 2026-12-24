import { Inbox } from "lucide-react";
import { useMemo, useState } from "react";
import { PageHeader } from "#/shared/components/page-header.tsx";
import { FavoriteButton } from "#/shared/lib/favorite-slot.tsx";
import { useMe } from "#/shared/lib/use-me.ts";
import { useCurrentWorkspace } from "#/shared/lib/use-workspace.ts";
import { EmptyState } from "../components/empty-state.tsx";
import { CrossTeamIssueList } from "../components/issue-views.tsx";
import { DisplayMenu, NewIssueButton, pillTabClass, Toolbar } from "../components/toolbar.tsx";
import { useIssues } from "../data/hooks.ts";
import { useIssueLookups } from "../lib/lookups.ts";
import { sortIssues } from "../lib/view.ts";
import { useIssuesUi } from "../ui-store.ts";

const TABS = [
  { value: "assigned", label: "Assigned" },
  { value: "created", label: "Created" },
] as const;
type Tab = (typeof TABS)[number]["value"];

export function MyIssuesPage() {
  const me = useMe();
  const workspace = useCurrentWorkspace();
  const [tab, setTab] = useState<Tab>("assigned");
  const lookups = useIssueLookups(workspace.id);
  const ordering = useIssuesUi((s) => s.ordering);
  const assigned = useIssues({ workspaceId: workspace.id, assigneeId: me.user.id });
  const created = useIssues({ workspaceId: workspace.id, creatorId: me.user.id });
  const issues = useMemo(
    () => sortIssues(tab === "assigned" ? assigned : created, ordering),
    [tab, assigned, created, ordering],
  );

  return (
    <>
      <PageHeader>
        <h1 className="font-medium">My issues</h1>
        <FavoriteButton target={{ kind: "page", view: "my_issues" }} />
      </PageHeader>
      <Toolbar
        actions={
          <>
            <DisplayMenu />
            <NewIssueButton />
          </>
        }
      >
        <div role="tablist" aria-label="My issues" className="flex items-center gap-0.5">
          {TABS.map((t) => (
            <button
              key={t.value}
              type="button"
              role="tab"
              aria-selected={tab === t.value}
              className={pillTabClass(tab === t.value)}
              onClick={() => setTab(t.value)}
            >
              {t.label}
              <span className="ml-1.5 text-[12px] text-muted-foreground tabular-nums">
                {(t.value === "assigned" ? assigned : created).length}
              </span>
            </button>
          ))}
        </div>
      </Toolbar>
      {issues.length === 0 ? (
        <EmptyState
          icon={Inbox}
          title={tab === "assigned" ? "Nothing assigned to you" : "You haven't created issues"}
          description="Issues show up here as you create them or teammates assign them to you."
        />
      ) : (
        <CrossTeamIssueList issues={issues} lookups={lookups} workspaceKey={workspace.urlKey} />
      )}
    </>
  );
}
