import {
  documentSlug,
  type IssueSearchHit,
  type ParsedSearch,
  parseSearchQuery,
  rankIssues,
  type SearchSort,
  stateGroupRank,
} from "@clyra/domain";
import { Badge } from "@clyra/ui/components/badge";
import { Button } from "@clyra/ui/components/button";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@clyra/ui/components/select";
import { Switch } from "@clyra/ui/components/switch";
import { Tabs, TabsList, TabsTrigger } from "@clyra/ui/components/tabs";
import { useDebouncedValue } from "@tanstack/react-pacer";
import { useQuery } from "@tanstack/react-query";
import { Link } from "@tanstack/react-router";
import { Clock, FileText, Search, X } from "lucide-react";
import { useMemo, useState } from "react";
import {
  type IndexedIssue,
  ProjectIcon,
  useDocuments,
  useIssues,
  useLabels,
  useProjects,
  useSearchIndex,
  useTeams,
  useUsers,
  useWorkspaceStates,
} from "#/features/issues/index.ts";
import { PageHeader } from "#/shared/components/page-header.tsx";
import { clearRecent, pushRecent, useRecent } from "#/shared/lib/recent.ts";
import { useMe } from "#/shared/lib/use-me.ts";
import { useCurrentWorkspace } from "#/shared/lib/use-workspace.ts";
import { Highlight } from "../components/highlight.tsx";
import { type Chip, passesChips, resolveMention } from "../data/mentions.ts";
import { serverSearchQuery } from "../data/server.ts";

type Tab = "all" | "issues" | "projects" | "documents";

/** `d ` at the start of the query searches only documents (DOC14). */
const DOCUMENT_PREFIX = /^d\s+/i;

/** One row in the results: from the replica (instant) or only from the server. */
type Row = {
  id: string;
  identifier: string;
  title: string;
  archived: boolean;
  matchedIn?: IssueSearchHit["matchedIn"];
};

const SORTS: { value: SearchSort; label: string }[] = [
  { value: "relevance", label: "Relevance" },
  { value: "updated", label: "Last updated" },
  { value: "created", label: "Last created" },
];

/** The query without its @mentions: what the text search sees. */
const textOf = (q: string) => q.replace(/(^|\s)@\S*/g, " ").trim();

/**
 * Search (S4): instant results from the local replica, then the server's full-text results
 * (descriptions, comments, archived issues, projects) merged in below them.
 */
export function SearchPage({ initialQuery = "" }: { initialQuery?: string }) {
  const workspace = useCurrentWorkspace();
  const me = useMe();
  const [query, setQuery] = useState(initialQuery);
  const [tab, setTab] = useState<Tab>("all");
  const [includeArchived, setIncludeArchived] = useState(false);
  const [sort, setSort] = useState<SearchSort>("relevance");
  const [debounced] = useDebouncedValue(query, { wait: 150 });

  const index = useSearchIndex(workspace.id);
  const teams = useTeams(workspace.id);
  const users = useUsers(workspace.id);
  const states = useWorkspaceStates(workspace.id);
  const labels = useLabels(workspace.id);
  const projects = useProjects(workspace.id);
  const documents = useDocuments(workspace.id);

  const docPrefix = DOCUMENT_PREFIX.test(query);
  const searchText = docPrefix ? query.replace(DOCUMENT_PREFIX, "") : query;
  const shownTab: Tab = docPrefix ? "documents" : tab;
  const parsed = useMemo(() => parseSearchQuery(searchText), [searchText]);
  const chips = useMemo(
    () => parsed.mentions.map((m) => resolveMention(m, { teams, users, states, labels })),
    [parsed.mentions, teams, users, states, labels],
  );
  const stateName = useMemo(() => {
    const m = new Map(states.map((s) => [s.id, s.name]));
    return (id: string) => m.get(id);
  }, [states]);
  const labelName = useMemo(() => {
    const m = new Map(labels.map((l) => [l.id, l.name]));
    return (id: string) => m.get(id);
  }, [labels]);

  const server = useQuery(
    serverSearchQuery(workspace.id, {
      q: textOf(debounced.replace(DOCUMENT_PREFIX, "")),
      includeArchived,
      sort,
    }),
  );

  const hasText = parsed.ids.length + parsed.terms.length + parsed.phrases.length > 0;
  const issueRows = useMemo(
    () =>
      mergeIssues({
        parsed,
        hasText,
        index,
        server: server.data?.issues ?? [],
        keep: (i) => passesChips(i, chips, stateName, labelName),
        sort,
      }),
    [parsed, hasText, index, server.data, chips, stateName, labelName, sort],
  );
  const projectRows = useMemo(() => {
    const words = [...parsed.terms, ...parsed.phrases];
    if (!words.length) return [];
    const local = projects.filter((p) => words.every((w) => p.name.toLowerCase().includes(w)));
    const seen = new Set(local.map((p) => p.id));
    const remote = (server.data?.projects ?? []).filter((p) => !seen.has(p.id));
    return [...local.map((p) => ({ id: p.id, name: p.name })), ...remote];
  }, [parsed, projects, server.data]);
  const documentRows = useMemo(() => {
    const words = [...parsed.terms, ...parsed.phrases];
    if (!words.length) return [];
    const local = documents.filter(
      (d) => !d.deletedAt && words.every((w) => d.title.toLowerCase().includes(w)),
    );
    const seen = new Set(local.map((d) => d.id));
    const remote = (server.data?.documents ?? []).filter((d) => !seen.has(d.id));
    return [
      ...local.map((d) => ({ id: d.id, title: d.title, icon: d.icon, inBody: false })),
      ...remote.map((d) => ({
        id: d.id,
        title: d.title,
        icon: d.icon,
        inBody: d.matchedIn === "content",
      })),
    ];
  }, [parsed, documents, server.data]);

  const remember = () => pushRecent("searches", me.user.id, workspace.id, query);
  const words = [...parsed.terms, ...parsed.phrases];
  const empty = !searchText.trim();

  return (
    <div className="flex min-h-0 min-w-0 flex-1 flex-col">
      <PageHeader>
        <h1 className="font-medium">Search</h1>
      </PageHeader>
      <div className="min-h-0 flex-1 overflow-y-auto">
        <div className="mx-auto flex w-full max-w-3xl flex-col gap-4 px-4 py-6 md:px-8">
          <search>
            <form
              className="flex items-center gap-2 rounded-lg border bg-background px-3 shadow-xs focus-within:ring-2 focus-within:ring-ring/50"
              onSubmit={(e) => {
                e.preventDefault();
                remember();
              }}
            >
              <Search className="size-4 shrink-0 text-muted-foreground" aria-hidden="true" />
              <input
                aria-label="Search issues, projects and documents"
                placeholder='Search… try ENG-12, "exact phrase", @team or d for documents'
                className="h-11 min-w-0 flex-1 bg-transparent text-[15px] outline-none placeholder:text-muted-foreground"
                // biome-ignore lint/a11y/noAutofocus: the search screen exists to type into
                autoFocus
                value={query}
                onChange={(e) => setQuery(e.target.value)}
              />
              {query && (
                <Button
                  type="button"
                  variant="ghost"
                  size="icon-sm"
                  aria-label="Clear search"
                  onClick={() => setQuery("")}
                >
                  <X className="size-4" aria-hidden="true" />
                </Button>
              )}
            </form>
          </search>

          <div className="flex flex-wrap items-center gap-3">
            <Tabs
              value={shownTab}
              onValueChange={(t) => {
                // Picking another tab drops the `d ` prefix that forced Documents.
                if (docPrefix) setQuery(searchText);
                setTab(t as Tab);
              }}
            >
              <TabsList>
                <TabsTrigger value="all">All</TabsTrigger>
                <TabsTrigger value="issues">Issues</TabsTrigger>
                <TabsTrigger value="projects">Projects</TabsTrigger>
                <TabsTrigger value="documents">Documents</TabsTrigger>
              </TabsList>
            </Tabs>
            <div className="ml-auto flex items-center gap-3">
              <div className="flex items-center gap-2">
                <Switch
                  id="search-archived"
                  checked={includeArchived}
                  onCheckedChange={setIncludeArchived}
                />
                <label htmlFor="search-archived" className="text-[12px] text-muted-foreground">
                  Include archived
                </label>
              </div>
              <Select value={sort} onValueChange={(s) => setSort(s as SearchSort)}>
                <SelectTrigger aria-label="Sort results" size="sm" className="w-36 text-[13px]">
                  <SelectValue />
                </SelectTrigger>
                <SelectContent>
                  {SORTS.map((s) => (
                    <SelectItem key={s.value} value={s.value} className="text-[13px]">
                      {s.label}
                    </SelectItem>
                  ))}
                </SelectContent>
              </Select>
            </div>
          </div>

          {chips.length > 0 && (
            <ul aria-label="Search filters" className="flex flex-wrap gap-2">
              {chips.map((c) => (
                <li key={c.token}>
                  <ChipButton
                    chip={c}
                    onRemove={() =>
                      setQuery((q) =>
                        q
                          .replace(new RegExp(`(^|\\s)@${c.token}(?=\\s|$)`, "i"), " ")
                          .replace(/\s+/g, " ")
                          .trim(),
                      )
                    }
                  />
                </li>
              ))}
            </ul>
          )}

          {empty ? (
            <RecentPanel userId={me.user.id} onPick={setQuery} />
          ) : (
            <div className="flex flex-col gap-6">
              {(shownTab === "all" || shownTab === "issues") && (
                <section aria-labelledby="search-issues">
                  <h2
                    id="search-issues"
                    className="mb-2 text-[12px] font-medium text-muted-foreground"
                  >
                    Issues
                    {server.isFetching && <span className="ml-2">Searching…</span>}
                  </h2>
                  {issueRows.length ? (
                    <ul aria-label="Issue results" className="divide-y rounded-lg border">
                      {issueRows.map((r) => (
                        <li key={r.id}>
                          <Link
                            to="/$workspace/issue/$identifier"
                            params={{ workspace: workspace.urlKey, identifier: r.identifier }}
                            onClick={remember}
                            className="flex items-center gap-3 px-4 py-2.5 text-[13px] outline-none hover:bg-accent/50 focus-visible:bg-accent/50"
                          >
                            <span className="w-16 shrink-0 font-mono text-[12px] text-muted-foreground">
                              {r.identifier}
                            </span>
                            <span className="min-w-0 flex-1 truncate">
                              <Highlight text={r.title} words={words} />
                            </span>
                            {r.matchedIn === "comment" && (
                              <span className="shrink-0 text-[11px] text-muted-foreground">
                                in a comment
                              </span>
                            )}
                            {r.archived && <Badge variant="secondary">Archived</Badge>}
                          </Link>
                        </li>
                      ))}
                    </ul>
                  ) : (
                    <p className="rounded-lg border px-4 py-6 text-center text-[13px] text-muted-foreground">
                      {server.isFetching ? "Searching…" : "No issues match."}
                    </p>
                  )}
                </section>
              )}
              {(shownTab === "all" || shownTab === "projects") && (
                <section aria-labelledby="search-projects">
                  <h2
                    id="search-projects"
                    className="mb-2 text-[12px] font-medium text-muted-foreground"
                  >
                    Projects
                  </h2>
                  {projectRows.length ? (
                    <ul aria-label="Project results" className="divide-y rounded-lg border">
                      {projectRows.map((p) => (
                        <li key={p.id}>
                          <Link
                            to="/$workspace/project/$projectId"
                            params={{ workspace: workspace.urlKey, projectId: p.id }}
                            onClick={remember}
                            className="flex items-center gap-3 px-4 py-2.5 text-[13px] outline-none hover:bg-accent/50 focus-visible:bg-accent/50"
                          >
                            <ProjectResultIcon project={projects.find((x) => x.id === p.id)} />
                            <span className="min-w-0 flex-1 truncate">
                              <Highlight text={p.name} words={words} />
                            </span>
                          </Link>
                        </li>
                      ))}
                    </ul>
                  ) : (
                    <p className="rounded-lg border px-4 py-6 text-center text-[13px] text-muted-foreground">
                      No projects match.
                    </p>
                  )}
                </section>
              )}
              {(shownTab === "all" || shownTab === "documents") && (
                <section aria-labelledby="search-documents">
                  <h2
                    id="search-documents"
                    className="mb-2 text-[12px] font-medium text-muted-foreground"
                  >
                    Documents
                  </h2>
                  {documentRows.length ? (
                    <ul aria-label="Document results" className="divide-y rounded-lg border">
                      {documentRows.map((d) => (
                        <li key={d.id}>
                          <Link
                            to="/$workspace/document/$slugId"
                            params={{ workspace: workspace.urlKey, slugId: documentSlug(d) }}
                            onClick={remember}
                            className="flex items-center gap-3 px-4 py-2.5 text-[13px] outline-none hover:bg-accent/50 focus-visible:bg-accent/50"
                          >
                            {d.icon ? (
                              <span className="w-4 text-center text-[14px] leading-none">
                                {d.icon}
                              </span>
                            ) : (
                              <FileText
                                className="size-4 shrink-0 text-muted-foreground"
                                aria-hidden="true"
                              />
                            )}
                            <span className="min-w-0 flex-1 truncate">
                              <Highlight text={d.title || "Untitled"} words={words} />
                            </span>
                            {d.inBody && (
                              <span className="shrink-0 text-[11px] text-muted-foreground">
                                in the text
                              </span>
                            )}
                          </Link>
                        </li>
                      ))}
                    </ul>
                  ) : (
                    <p className="rounded-lg border px-4 py-6 text-center text-[13px] text-muted-foreground">
                      {server.isFetching ? "Searching…" : "No documents match."}
                    </p>
                  )}
                </section>
              )}
            </div>
          )}
        </div>
      </div>
    </div>
  );
}

/** Local hits first (instant), then server-only hits; chips filter both. */
function mergeIssues(o: {
  parsed: ParsedSearch;
  hasText: boolean;
  index: IndexedIssue[];
  server: IssueSearchHit[];
  keep: (i: IndexedIssue | IssueSearchHit) => boolean;
  sort: SearchSort;
}): Row[] {
  const candidates = o.index.filter(o.keep);
  const local = o.hasText
    ? rankIssues(candidates, o.parsed, 100)
    : // Only @filters: everything they allow, open work first.
      [...candidates]
        .sort(
          (a, b) =>
            stateGroupRank(a.stateType) - stateGroupRank(b.stateType) ||
            b.updatedAt.localeCompare(a.updatedAt),
        )
        .slice(0, 100);
  if (o.sort !== "relevance")
    local.sort((a, b) =>
      o.sort === "updated"
        ? b.updatedAt.localeCompare(a.updatedAt)
        : b.createdAt.localeCompare(a.createdAt),
    );
  const rows: Row[] = local.map((i) => ({
    id: i.id,
    identifier: i.identifier,
    title: i.title,
    archived: false,
  }));
  const seen = new Set(rows.map((r) => r.id));
  const byId = new Map(o.index.map((i) => [i.id, i]));
  for (const h of o.server) {
    if (seen.has(h.id)) continue;
    // A server hit that's in the replica must pass label chips with the replica's labels.
    const known = byId.get(h.id);
    if (!o.keep(known ?? h)) continue;
    seen.add(h.id);
    rows.push({
      id: h.id,
      identifier: h.identifier,
      title: h.title,
      archived: h.archivedAt !== null,
      matchedIn: h.matchedIn,
    });
  }
  return rows;
}

function ChipButton({ chip, onRemove }: { chip: Chip; onRemove: () => void }) {
  return (
    <span
      className={`inline-flex h-7 items-center gap-1 rounded-md border px-2 text-[12px] ${chip.kind === "none" ? "text-muted-foreground" : ""}`}
    >
      {chip.label}
      <button
        type="button"
        aria-label={`Remove filter ${chip.label}`}
        className="rounded-sm text-muted-foreground hover:text-foreground"
        onClick={onRemove}
      >
        <X className="size-3" aria-hidden="true" />
      </button>
    </span>
  );
}

/** Empty query: recent searches and recently opened issues. */
function RecentPanel({ userId, onPick }: { userId: string; onPick: (q: string) => void }) {
  const workspace = useCurrentWorkspace();
  const searches = useRecent("searches", userId, workspace.id);
  const recentIds = useRecent("issues", userId, workspace.id);
  const index = useSearchIndex(workspace.id);
  useIssues({ workspaceId: workspace.id });
  const recentIssues = useMemo(() => {
    const byId = new Map(index.map((i) => [i.id, i]));
    return recentIds
      .map((id) => byId.get(id))
      .filter((i): i is IndexedIssue => Boolean(i))
      .slice(0, 8);
  }, [index, recentIds]);
  return (
    <div className="flex flex-col gap-6">
      <section aria-labelledby="recent-searches">
        <div className="mb-2 flex items-center justify-between">
          <h2 id="recent-searches" className="text-[12px] font-medium text-muted-foreground">
            Recent searches
          </h2>
          {searches.length > 0 && (
            <Button
              variant="ghost"
              size="sm"
              className="h-6 text-[12px] text-muted-foreground"
              onClick={() => clearRecent("searches", userId, workspace.id)}
            >
              Clear
            </Button>
          )}
        </div>
        {searches.length ? (
          <ul className="flex flex-wrap gap-2">
            {searches.map((s) => (
              <li key={s}>
                <button
                  type="button"
                  className="inline-flex h-7 items-center gap-1.5 rounded-md border px-2 text-[12px] hover:bg-accent"
                  onClick={() => onPick(s)}
                >
                  <Clock className="size-3 text-muted-foreground" aria-hidden="true" />
                  {s}
                </button>
              </li>
            ))}
          </ul>
        ) : (
          <p className="text-[13px] text-muted-foreground">Searches you run show up here.</p>
        )}
      </section>
      <section aria-labelledby="recent-issues">
        <h2 id="recent-issues" className="mb-2 text-[12px] font-medium text-muted-foreground">
          Recent issues
        </h2>
        {recentIssues.length ? (
          <ul aria-label="Recent issues" className="divide-y rounded-lg border">
            {recentIssues.map((i) => (
              <li key={i.id}>
                <Link
                  to="/$workspace/issue/$identifier"
                  params={{ workspace: workspace.urlKey, identifier: i.identifier }}
                  className="flex items-center gap-3 px-4 py-2.5 text-[13px] hover:bg-accent/50"
                >
                  <span className="w-16 shrink-0 font-mono text-[12px] text-muted-foreground">
                    {i.identifier}
                  </span>
                  <span className="min-w-0 flex-1 truncate">{i.title}</span>
                </Link>
              </li>
            ))}
          </ul>
        ) : (
          <p className="text-[13px] text-muted-foreground">Issues you open show up here.</p>
        )}
      </section>
    </div>
  );
}

function ProjectResultIcon({
  project,
}: {
  project: Parameters<typeof ProjectIcon>[0]["project"] | undefined;
}) {
  return project ? (
    <ProjectIcon project={project} />
  ) : (
    <span className="size-4" aria-hidden="true" />
  );
}
