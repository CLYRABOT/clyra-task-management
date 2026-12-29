import { issueIdentifier, type RelationType, type SyncedIssue } from "@clyra/domain";
import { useRows, useRowsByIds } from "@clyra/sync-react";
import {
  Picker,
  PickerContent,
  PickerEmpty,
  PickerItem,
  PickerList,
  PickerSearch,
  PickerTrigger,
  usePicker,
} from "@clyra/ui/composition/picker";
import { Link } from "@tanstack/react-router";
import { useSelector } from "@tanstack/react-store";
import { Plus, X } from "lucide-react";
import { useMemo, useState } from "react";
import { topMatches } from "#/shared/lib/top-matches.ts";
import { createIssueRelation, deleteIssueRelation } from "../data/mutations.ts";
import { issuesStore } from "../data/store.ts";
import { useSource } from "../data/sync.ts";
import { StateIcon } from "./bits.tsx";
import { IssuePreview } from "./picker-previews.tsx";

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

const NO_ISSUES: SyncedIssue[] = [];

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
  const source = useSource<SyncedIssue>("issue", issue.workspaceId);
  const teams = useSelector(issuesStore, (s) => s.teams);
  const states = useSelector(issuesStore, (s) => s.states);
  const [open, setOpen] = useState(false);
  const [adding, setAdding] = useState<Kind | null>(null);

  const identifierOf = useMemo(() => {
    const keys = new Map(teams.map((t) => [t.id, t.key]));
    return (i: SyncedIssue) => issueIdentifier(keys.get(i.teamId) ?? "?", i.number);
  }, [teams]);

  // Only this issue's links and the issues on their other end: an edit elsewhere wakes nothing.
  const links = useMemo(
    () => relations.filter((r) => r.issueId === issue.id || r.relatedIssueId === issue.id),
    [relations, issue.id],
  );
  const others = useRowsByIds(
    source,
    useMemo(
      () => links.map((r) => (r.issueId === issue.id ? r.relatedIssueId : r.issueId)),
      [links, issue.id],
    ),
  );
  const groups = useMemo(() => {
    const byId = new Map(others.map((i) => [i.id, i]));
    const out = new Map<Kind, { relationId: string; other: SyncedIssue }[]>();
    for (const r of links) {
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
  }, [links, others, issue.id]);

  // Issues it can link to: the same workspace, not itself, not linked already.
  // Read only while the picker is open: a closed issue page doesn't follow every issue.
  const candidates = useRows(
    source,
    (issues) => {
      if (!open) return NO_ISSUES;
      const linked = new Set([...groups.values()].flat().map((g) => g.other.id));
      return issues.filter((i) => i.id !== issue.id && !linked.has(i.id));
    },
    [open, groups, issue.id],
  );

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

      <Picker
        value={null}
        closeOnSelect={false}
        open={open}
        onOpenChange={(o) => {
          setOpen(o);
          if (!o) setAdding(null);
        }}
      >
        <PickerTrigger asChild tooltip="Add relation">
          <button
            type="button"
            className="flex w-fit items-center gap-1.5 rounded-md px-1 py-1 text-[13px] text-muted-foreground hover:bg-accent/60 hover:text-foreground"
          >
            <Plus className="size-3.5" aria-hidden="true" />
            Add relation
          </button>
        </PickerTrigger>
        <PickerContent label={adding ? "Search issues to link" : "Add relation"} className="w-80">
          {/* Two steps in one popover: the kind of link, then the issue. */}
          <RelationSteps
            adding={adding}
            onKind={setAdding}
            candidates={candidates}
            identifierOf={identifierOf}
            onIssue={add}
          />
        </PickerContent>
      </Picker>
    </section>
  );
}

function RelationSteps({
  adding,
  onKind,
  candidates,
  identifierOf,
  onIssue,
}: {
  adding: Kind | null;
  onKind: (kind: Kind) => void;
  candidates: SyncedIssue[];
  identifierOf: (i: SyncedIssue) => string;
  onIssue: (id: string) => void;
}) {
  const { query, setQuery } = usePicker("RelationSteps");
  const kind = KINDS.find((k) => k.kind === adding);
  // A workspace can hold thousands of issues: render the first matches only.
  const capped = kind
    ? topMatches(candidates, (i) => `${identifierOf(i)} ${i.title}`, query, 50)
    : { shown: [], total: 0 };
  return (
    <>
      <PickerSearch
        key={adding ?? "kind"}
        placeholder={kind ? `${kind.add} search issues` : "Add relation…"}
      />
      <PickerList>
        <PickerEmpty>{kind ? "No issues" : "No matching relations"}</PickerEmpty>
        {kind
          ? capped.shown.map((i) => {
              const identifier = identifierOf(i);
              return (
                <PickerItem
                  key={i.id}
                  value={i.id}
                  textValue={`${identifier} ${i.title}`}
                  onSelect={onIssue}
                  preview={<IssuePreview issue={i} />}
                  previewClassName="w-72 p-0"
                >
                  <span className="mr-1.5 text-muted-foreground">{identifier}</span>
                  {i.title}
                </PickerItem>
              );
            })
          : KINDS.map(({ kind, add }) => (
              <PickerItem
                key={kind}
                value={kind}
                textValue={add}
                onSelect={() => {
                  setQuery("");
                  onKind(kind);
                }}
              >
                {add}
              </PickerItem>
            ))}
        {capped.total > capped.shown.length && (
          <p className="px-2 py-1.5 text-[12px] text-muted-foreground">
            Showing {capped.shown.length} of {capped.total}. Type to narrow down.
          </p>
        )}
      </PickerList>
    </>
  );
}
