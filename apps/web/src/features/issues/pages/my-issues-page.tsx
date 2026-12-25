import { Inbox } from "lucide-react";
import { useMemo, useState } from "react";
import { PageHeader } from "#/shared/components/page-header.tsx";
import { FavoriteButton } from "#/shared/lib/favorite-slot.tsx";
import { SaveViewButton } from "#/shared/lib/save-view-slot.tsx";
import { useMe } from "#/shared/lib/use-me.ts";
import { useCurrentWorkspace } from "#/shared/lib/use-workspace.ts";
import { DisplayMenu } from "../components/display-menu.tsx";
import { EmptyState } from "../components/empty-state.tsx";
import { IssueList } from "../components/issue-views.tsx";
import { NewIssueButton, pillTabClass, Toolbar } from "../components/toolbar.tsx";
import { useIssues } from "../data/hooks.ts";
import { useSubscribedIssueIds } from "../data/subscriptions.ts";
import { applyDisplayFilters, sortIssues } from "../lib/display.ts";
import { useIssueLookups } from "../lib/lookups.ts";
import { myIssuesViewFilter } from "../lib/view.ts";
import { useDisplay } from "../ui-store.ts";

const TABS = [
  { value: "assigned", label: "Assigned" },
  { value: "created", label: "Created" },
  { value: "subscribed", label: "Subscribed" },
] as const;
type Tab = (typeof TABS)[number]["value"];

const EMPTY: Record<Tab, { title: string; description: string }> = {
  assigned: {
    title: "Nothing assigned to you",
    description: "Issues show up here when teammates assign them to you.",
  },
  created: {
    title: "You haven't created issues",
    description: "Issues you create show up here.",
  },
  subscribed: {
    title: "No subscribed issues",
    description:
      "You follow issues you create, are assigned or comment on. Use the bell on an issue to follow it.",
  },
};

export function MyIssuesPage() {
  const me = useMe();
  const workspace = useCurrentWorkspace();
  const [tab, setTab] = useState<Tab>("assigned");
  const lookups = useIssueLookups(workspace.id);
  const display = useDisplay();
  const assigned = useIssues({ workspaceId: workspace.id, assigneeId: me.user.id });
  const created = useIssues({ workspaceId: workspace.id, creatorId: me.user.id });
  const all = useIssues({ workspaceId: workspace.id });
  const subscribedIds = useSubscribedIssueIds(workspace.id);
  const subscribed = useMemo(
    () => all.filter((i) => subscribedIds.has(i.id)),
    [all, subscribedIds],
  );
  const byTab = { assigned, created, subscribed };
  const current = byTab[tab];
  const issues = useMemo(
    () => sortIssues(applyDisplayFilters(current, display), display, lookups.states),
    [current, display, lookups.states],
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
            <SaveViewButton
              kind="issue"
              filter={myIssuesViewFilter(tab)}
              display={{ ...display }}
              enabled
            />
            <NewIssueButton />
          </>
        }
      >
        <div
          role="tablist"
          aria-label="My issues"
          className="flex min-w-0 items-center gap-0.5 overflow-x-auto [scrollbar-width:none]"
        >
          {TABS.map((t) => (
            <button
              key={t.value}
              type="button"
              role="tab"
              aria-selected={tab === t.value}
              className={`${pillTabClass(tab === t.value)} shrink-0`}
              onClick={() => setTab(t.value)}
            >
              {t.label}
              <span className="ml-1.5 text-[12px] text-muted-foreground tabular-nums">
                {byTab[t.value].length}
              </span>
            </button>
          ))}
        </div>
      </Toolbar>
      {issues.length === 0 ? (
        <EmptyState icon={Inbox} title={EMPTY[tab].title} description={EMPTY[tab].description} />
      ) : (
        // Spans teams, so no teamStates: a Status grouping falls back to the status type.
        <IssueList
          issues={issues}
          lookups={lookups}
          workspaceKey={workspace.urlKey}
          workspaceId={workspace.id}
        />
      )}
    </>
  );
}
