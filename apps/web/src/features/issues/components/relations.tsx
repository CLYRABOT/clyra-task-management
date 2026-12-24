import { issueIdentifier, type RelationType, type SyncedIssue } from "@clyra/domain";
import {
  Command,
  CommandEmpty,
  CommandGroup,
  CommandInput,
  CommandItem,
  CommandList,
} from "@clyra/ui/components/command";
import { Popover, PopoverContent, PopoverTrigger } from "@clyra/ui/components/popover";
import { Link } from "@tanstack/react-router";
import { useSelector } from "@tanstack/react-store";
import { Plus, X } from "lucide-react";
import { useMemo, useState } from "react";
import { createIssueRelation, deleteIssueRelation } from "../data/mutations.ts";
import { issuesStore } from "../data/store.ts";
import { StateIcon } from "./bits.tsx";

/** A relation as one issue sees it: "Blocked by" is the other side of "Blocks". */
type Kind = "blocks" | "blockedBy" | "related" | "duplicateOf" | "duplicatedBy";

const KINDS: { kind: Kind; label: string; add: string }[] = [
  { kind: "blocks", label: "Blocks", add: "Blocks…" },
  { kind: "blockedBy", label: "Blocked by", add: "Blocked by…" },
  { kind: "related", label: "Related", add: "Related to…" },
  { kind: "duplicateOf", label: "Duplicate of", add: "Duplicate of…" },
  { kind: "duplicatedBy", label: "Duplicated by", add: "Duplicated by…" },
];

/** The stored row for a kind: which side is `issueId`, and its type. */
function toRow(kind: Kind, me: string, other: string) {
  const type: RelationType =
    kind === "related" ? "related" : kind.startsWith("block") ? "blocks" : "duplicate";
  const mine = kind === "blocks" || kind === "related" || kind === "duplicateOf";
  return mine
    ? { issueId: me, relatedIssueId: other, type }
    : { issueId: other, relatedIssueId: me, type };
}

/**
 * The issue's links to other issues, grouped (Blocks, Blocked by, Related, Duplicate of…), each
 * opening the other issue, with remove on hover and an "Add relation" menu.
 */
export function IssueRelations({
  issue,
  workspaceKey,
}: {
  issue: SyncedIssue;
  workspaceKey: string;
}) {
  const relations = useSelector(issuesStore, (s) => s.relations);
  const issues = useSelector(issuesStore, (s) => s.issues);
  const teams = useSelector(issuesStore, (s) => s.teams);
  const states = useSelector(issuesStore, (s) => s.states);
  const [open, setOpen] = useState(false);
  const [adding, setAdding] = useState<Kind | null>(null);

  const identifierOf = useMemo(() => {
    const keys = new Map(teams.map((t) => [t.id, t.key]));
    return (i: SyncedIssue) => issueIdentifier(keys.get(i.teamId) ?? "?", i.number);
  }, [teams]);

  const groups = useMemo(() => {
    const byId = new Map(issues.map((i) => [i.id, i]));
    const out = new Map<Kind, { relationId: string; other: SyncedIssue }[]>();
    for (const r of relations) {
      if (r.issueId !== issue.id && r.relatedIssueId !== issue.id) continue;
      const mine = r.issueId === issue.id;
      const other = byId.get(mine ? r.relatedIssueId : r.issueId);
      if (!other) continue;
      const kind: Kind =
        r.type === "related"
          ? "related"
          : r.type === "blocks"
            ? mine
              ? "blocks"
              : "blockedBy"
            : mine
              ? "duplicateOf"
              : "duplicatedBy";
      out.set(kind, [...(out.get(kind) ?? []), { relationId: r.id, other }]);
    }
    return out;
  }, [relations, issues, issue.id]);

  // Issues it can link to: the same workspace, not itself, not linked already.
  const candidates = useMemo(() => {
    const linked = new Set([...groups.values()].flat().map((g) => g.other.id));
    return issues.filter(
      (i) => i.workspaceId === issue.workspaceId && i.id !== issue.id && !linked.has(i.id),
    );
  }, [issues, groups, issue.id, issue.workspaceId]);

  const add = (other: string) => {
    if (!adding) return;
    void createIssueRelation(issue.workspaceId, toRow(adding, issue.id, other));
    setOpen(false);
    setAdding(null);
  };

  return (
    <section aria-label="Relations" className="flex flex-col gap-2">
      {KINDS.filter(({ kind }) => groups.has(kind)).map(({ kind, label }) => (
        <div key={kind}>
          <h3 className="mb-0.5 text-[12px] text-muted-foreground">{label}</h3>
          <ul className="flex flex-col">
            {groups.get(kind)?.map(({ relationId, other }) => {
              const identifier = identifierOf(other);
              const state = states.find((s) => s.id === other.stateId);
              return (
                <li
                  key={relationId}
                  className="group/rel flex min-w-0 items-center gap-1.5 rounded-md px-1 py-1 text-[13px] hover:bg-accent/60"
                >
                  <StateIcon
                    state={state}
                    states={states.filter((s) => s.teamId === other.teamId)}
                    className="size-3.5 shrink-0"
                  />
                  <Link
                    to="/$workspace/issue/$identifier"
                    params={{ workspace: workspaceKey, identifier }}
                    className="flex min-w-0 flex-1 gap-1.5 hover:underline"
                  >
                    <span className="shrink-0 text-muted-foreground">{identifier}</span>
                    <span className="truncate">{other.title}</span>
                  </Link>
                  <button
                    type="button"
                    aria-label={`Remove relation to ${identifier}`}
                    title="Remove relation"
                    onClick={() => void deleteIssueRelation(issue.workspaceId, relationId)}
                    className="flex size-5 shrink-0 items-center justify-center rounded text-muted-foreground opacity-0 group-hover/rel:opacity-100 hover:text-foreground focus-visible:opacity-100"
                  >
                    <X className="size-3.5" aria-hidden="true" />
                  </button>
                </li>
              );
            })}
          </ul>
        </div>
      ))}

      <Popover
        open={open}
        onOpenChange={(o) => {
          setOpen(o);
          if (!o) setAdding(null);
        }}
      >
        <PopoverTrigger asChild>
          <button
            type="button"
            className="flex w-fit items-center gap-1.5 rounded-md px-1 py-1 text-[13px] text-muted-foreground hover:bg-accent/60 hover:text-foreground"
          >
            <Plus className="size-3.5" aria-hidden="true" />
            Add relation
          </button>
        </PopoverTrigger>
        <PopoverContent align="start" className="w-80 p-0">
          {/* Two steps in one popover: the kind of link, then the issue. */}
          <Command key={adding ?? "kind"}>
            {adding ? (
              <CommandInput
                placeholder={`${KINDS.find((k) => k.kind === adding)?.add} search issues`}
                aria-label="Search issues to link"
                className="h-9 text-[13px]"
              />
            ) : null}
            <CommandList>
              <CommandEmpty className="py-4 text-center text-[13px] text-muted-foreground">
                No issues
              </CommandEmpty>
              <CommandGroup>
                {adding
                  ? candidates.map((i) => {
                      const identifier = identifierOf(i);
                      return (
                        <CommandItem
                          key={i.id}
                          value={`${identifier} ${i.title} ${i.id}`}
                          onSelect={() => add(i.id)}
                          className="gap-2 text-[13px]"
                        >
                          <span className="shrink-0 text-muted-foreground">{identifier}</span>
                          <span className="truncate">{i.title}</span>
                        </CommandItem>
                      );
                    })
                  : KINDS.map(({ kind, add: text }) => (
                      <CommandItem
                        key={kind}
                        value={kind}
                        onSelect={() => setAdding(kind)}
                        className="text-[13px]"
                      >
                        {text}
                      </CommandItem>
                    ))}
              </CommandGroup>
            </CommandList>
          </Command>
        </PopoverContent>
      </Popover>
    </section>
  );
}
