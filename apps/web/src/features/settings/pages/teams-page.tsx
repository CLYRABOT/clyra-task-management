import type { SyncedTeam } from "@clyra/domain";
import { Button } from "@clyra/ui/components/button";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuRadioGroup,
  DropdownMenuRadioItem,
  DropdownMenuTrigger,
} from "@clyra/ui/components/dropdown-menu";
import { cn } from "@clyra/ui/lib/utils";
import { Link, useNavigate } from "@tanstack/react-router";
import { ArrowDown, ArrowUp, ChevronDown, Search } from "lucide-react";
import { useState } from "react";
import {
  TeamIcon,
  useIssueCountsByTeam,
  useMyTeams,
  useTeamSizes,
  useTeams,
} from "#/features/issues/index.ts";
import { SettingsFrame } from "#/shared/components/settings-frame.tsx";
import { useMe } from "#/shared/lib/use-me.ts";
import { useCurrentWorkspace } from "#/shared/lib/use-workspace.ts";
import { AdminOnly } from "../components/admin-only.tsx";
import { downloadCsv } from "../lib/csv.ts";

type Filter = "all" | "mine" | "public" | "private";
const FILTER_LABEL: Record<Filter, string> = {
  all: "All teams",
  mine: "Your teams",
  public: "Workspace",
  private: "Private",
};
type SortKey = "name" | "visibility" | "members" | "issues" | "created";

const thisYear = new Date().getFullYear();
const short = new Intl.DateTimeFormat(undefined, { month: "short", day: "numeric" });
const long = new Intl.DateTimeFormat(undefined, { dateStyle: "medium" });
const fmt = (iso: string | undefined) => {
  if (!iso) return "";
  const d = new Date(iso);
  return d.getFullYear() === thisYear ? short.format(d) : long.format(d);
};

/** Settings → Administration → Teams: every team you can see, in a sortable table. */
export function TeamsPage() {
  const workspace = useCurrentWorkspace();
  const me = useMe();
  const navigate = useNavigate();
  const teams = useTeams(workspace.id);
  const mine = useMyTeams(workspace.id, me.user.id);
  const sizes = useTeamSizes(workspace.id);
  const members = (id: string) => sizes.get(id) ?? 0;
  const issues = useIssueCountsByTeam(workspace.id);
  const [query, setQuery] = useState("");
  const [filter, setFilter] = useState<Filter>("all");
  const [sort, setSort] = useState<{ key: SortKey; dir: 1 | -1 }>({ key: "name", dir: 1 });

  const mineIds = new Set(mine.map((t) => t.id));
  const value = (t: SyncedTeam): string | number => {
    switch (sort.key) {
      case "name":
        return t.name.toLowerCase();
      case "visibility":
        return t.private ? 1 : 0;
      case "members":
        return members(t.id);
      case "issues":
        return issues.get(t.id) ?? 0;
      case "created":
        return t.createdAt ?? "";
    }
  };
  const q = query.trim().toLowerCase();
  const rows = teams
    .filter(
      (t) =>
        (!q || t.name.toLowerCase().includes(q) || t.key.toLowerCase().includes(q)) &&
        (filter === "all" ||
          (filter === "mine" && mineIds.has(t.id)) ||
          (filter === "public" && !t.private) ||
          (filter === "private" && t.private)),
    )
    .sort((a, b) => {
      const x = value(a);
      const y = value(b);
      return (x < y ? -1 : x > y ? 1 : 0) * sort.dir;
    });

  const exportCsv = () =>
    downloadCsv(`${workspace.urlKey}-teams.csv`, [
      ["Name", "Identifier", "Visibility", "Members", "Issues", "Created"],
      ...teams.map((t) => [
        t.name,
        t.key,
        t.private ? "Private" : "Workspace",
        members(t.id),
        issues.get(t.id) ?? 0,
        t.createdAt ?? "",
      ]),
    ]);

  const header = (key: SortKey, label: string, className?: string) => {
    const active = sort.key === key;
    const Icon = sort.dir === 1 ? ArrowDown : ArrowUp;
    return (
      <th
        scope="col"
        aria-sort={active ? (sort.dir === 1 ? "ascending" : "descending") : "none"}
        className={cn("py-2 pr-3 text-left font-normal", className)}
      >
        <button
          type="button"
          className="inline-flex items-center gap-1 rounded outline-none hover:text-foreground focus-visible:ring-2 focus-visible:ring-ring/50"
          onClick={() =>
            setSort((s) => (s.key === key ? { key, dir: s.dir === 1 ? -1 : 1 } : { key, dir: 1 }))
          }
        >
          {label}
          {active && <Icon className="size-3" aria-hidden="true" />}
        </button>
      </th>
    );
  };

  return (
    <AdminOnly title="Teams">
      <SettingsFrame
        title="Teams"
        wide
        actions={
          <>
            <Button variant="outline" size="sm" className="rounded-full" onClick={exportCsv}>
              Export CSV
            </Button>
            <Button
              size="sm"
              className="rounded-full"
              onClick={() =>
                void navigate({
                  to: "/$workspace/settings/new-team",
                  params: { workspace: workspace.urlKey },
                })
              }
            >
              Create team
            </Button>
          </>
        }
      >
        <div className="-mx-3 flex flex-col gap-3">
          <div className="flex items-center gap-2 px-3">
            <label className="flex h-9 max-w-sm flex-1 items-center gap-2 rounded-full border bg-subtle/50 px-3 focus-within:ring-2 focus-within:ring-ring/50">
              <Search className="size-4 shrink-0 text-muted-foreground" aria-hidden="true" />
              <input
                type="search"
                aria-label="Filter teams by name"
                placeholder="Filter by name…"
                value={query}
                onChange={(e) => setQuery(e.target.value)}
                className="min-w-0 flex-1 bg-transparent text-[13px] outline-none placeholder:text-muted-foreground"
              />
            </label>
            <DropdownMenu>
              <DropdownMenuTrigger asChild>
                <Button
                  variant="outline"
                  size="sm"
                  aria-label={`Show: ${FILTER_LABEL[filter]}`}
                  className="h-9 rounded-lg"
                >
                  {FILTER_LABEL[filter]}
                  <ChevronDown aria-hidden="true" />
                </Button>
              </DropdownMenuTrigger>
              <DropdownMenuContent align="start" className="w-44">
                <DropdownMenuRadioGroup
                  value={filter}
                  onValueChange={(v) => setFilter(v as Filter)}
                >
                  {(Object.keys(FILTER_LABEL) as Filter[]).map((f) => (
                    <DropdownMenuRadioItem key={f} value={f} className="text-[13px]">
                      {FILTER_LABEL[f]}
                    </DropdownMenuRadioItem>
                  ))}
                </DropdownMenuRadioGroup>
              </DropdownMenuContent>
            </DropdownMenu>
          </div>
          <div className="overflow-x-auto">
            <table
              aria-label="Teams"
              className="w-full border-separate border-spacing-0 text-[13px]"
            >
              <thead className="text-[12px] text-muted-foreground">
                <tr>
                  {header("name", "Name", "pl-3")}
                  {header("visibility", "Visibility", "hidden sm:table-cell")}
                  {header("members", "Members")}
                  {header("issues", "Issues", "hidden sm:table-cell")}
                  {header("created", "Created", "hidden md:table-cell")}
                </tr>
              </thead>
              <tbody>
                <tr>
                  <th
                    scope="rowgroup"
                    colSpan={5}
                    className="bg-subtle/70 px-3 py-2 text-left text-[12px] font-medium text-muted-foreground"
                  >
                    {FILTER_LABEL[filter]} <span className="ml-1 font-normal">{rows.length}</span>
                  </th>
                </tr>
                {rows.map((t) => (
                  <tr key={t.id} className="h-12 hover:[&>td]:bg-subtle/40">
                    <td className="pr-3 pl-3">
                      <Link
                        to="/$workspace/settings/teams/$teamKey"
                        params={{ workspace: workspace.urlKey, teamKey: t.key }}
                        className="flex min-w-0 items-center gap-2.5 rounded outline-none focus-visible:ring-2 focus-visible:ring-ring/50"
                      >
                        <TeamIcon team={t} />
                        <span className="truncate font-medium">{t.name}</span>
                        <span className="text-muted-foreground">{t.key}</span>
                      </Link>
                    </td>
                    <td className="hidden pr-3 text-muted-foreground sm:table-cell">
                      {t.private ? "Private" : "Workspace"}
                    </td>
                    <td className="pr-3 text-muted-foreground tabular-nums">{members(t.id)}</td>
                    <td className="hidden pr-3 text-muted-foreground tabular-nums sm:table-cell">
                      {issues.get(t.id) || "–"}
                    </td>
                    <td className="hidden pr-3 text-muted-foreground md:table-cell">
                      {fmt(t.createdAt)}
                    </td>
                  </tr>
                ))}
                {rows.length === 0 && (
                  <tr>
                    <td colSpan={5} className="py-10 text-center text-muted-foreground">
                      No teams match.
                    </td>
                  </tr>
                )}
              </tbody>
            </table>
          </div>
        </div>
      </SettingsFrame>
    </AdminOnly>
  );
}
