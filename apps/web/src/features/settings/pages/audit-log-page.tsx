import { AUDIT_EVENT_TYPES, type AuditEntryView, type AuditEventType } from "@clyra/domain";
import { Button } from "@clyra/ui/components/button";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@clyra/ui/components/select";
import { Skeleton } from "@clyra/ui/components/skeleton";
import { Switch } from "@clyra/ui/components/switch";
import { useInfiniteQuery } from "@tanstack/react-query";
import { ChevronDown } from "lucide-react";
import { useState } from "react";
import { SettingsFrame, SettingsSection } from "#/shared/components/settings-frame.tsx";
import { ApiError } from "#/shared/lib/api.ts";
import { useCurrentWorkspace } from "#/shared/lib/use-workspace.ts";
import { AdminOnly } from "../components/admin-only.tsx";
import { type AuditFilter, auditQuery } from "../data/audit.ts";

const when = new Intl.DateTimeFormat(undefined, { dateStyle: "medium", timeStyle: "short" });
const TYPES = Object.entries(AUDIT_EVENT_TYPES) as [AuditEventType, string][];

function Entry({ entry }: { entry: AuditEntryView }) {
  const [open, setOpen] = useState(false);
  const detailsId = `audit-${entry.id}`;
  const metadata = Object.entries(entry.metadata);
  return (
    <li>
      <button
        type="button"
        className="flex w-full items-center gap-3 px-4 py-2.5 text-left outline-none hover:bg-accent/50 focus-visible:bg-accent/50"
        aria-expanded={open}
        aria-controls={detailsId}
        onClick={() => setOpen((o) => !o)}
      >
        <span className="min-w-0 flex-1">
          <span className="block truncate text-[13px]">
            <span className="font-medium">{entry.actorName ?? "Deleted user"}</span>{" "}
            <span className="text-muted-foreground">
              {AUDIT_EVENT_TYPES[entry.type]?.toLowerCase() ?? entry.type}
            </span>
          </span>
          <span className="block truncate font-mono text-[11px] text-muted-foreground">
            {entry.type}
          </span>
        </span>
        <time dateTime={entry.createdAt} className="shrink-0 text-[12px] text-muted-foreground">
          {when.format(new Date(entry.createdAt))}
        </time>
        <ChevronDown
          className={`size-4 shrink-0 text-muted-foreground transition-transform ${open ? "rotate-180" : ""}`}
          aria-hidden="true"
        />
      </button>
      {open && (
        <dl
          id={detailsId}
          className="grid grid-cols-[auto_1fr] gap-x-4 gap-y-1 px-4 pb-3 text-[12px] [&>dd]:break-all"
        >
          <dt className="text-muted-foreground">IP address</dt>
          <dd>{entry.ip ?? "Unknown"}</dd>
          {entry.userAgent && (
            <>
              <dt className="text-muted-foreground">User agent</dt>
              <dd>{entry.userAgent}</dd>
            </>
          )}
          {entry.authMethod && (
            <>
              <dt className="text-muted-foreground">Method</dt>
              <dd>{entry.authMethod}</dd>
            </>
          )}
          {metadata.map(([key, value]) => (
            <div key={key} className="contents">
              <dt className="text-muted-foreground">{key}</dt>
              <dd className="font-mono">
                {typeof value === "string" ? value : JSON.stringify(value)}
              </dd>
            </div>
          ))}
        </dl>
      )}
    </li>
  );
}

function AuditLog() {
  const workspace = useCurrentWorkspace();
  const [filter, setFilter] = useState<AuditFilter>({ type: "all", hideAuth: false });
  const query = useInfiniteQuery(auditQuery(workspace.id, filter));
  const entries = query.data?.pages.flatMap((p) => p.entries) ?? [];
  return (
    <SettingsFrame
      title="Audit log"
      description="Security-relevant events in this workspace: sign-ins, member and team changes. Entries are kept for a limited time, set by the server operator."
    >
      <SettingsSection
        title="Events"
        actions={
          <div className="flex items-center gap-4">
            <div className="flex items-center gap-2">
              <Switch
                id="audit-hide-auth"
                checked={filter.hideAuth}
                onCheckedChange={(hideAuth) => setFilter((f) => ({ ...f, hideAuth }))}
              />
              <label htmlFor="audit-hide-auth" className="text-[12px] text-muted-foreground">
                Hide sign-in events
              </label>
            </div>
            <Select
              value={filter.type}
              onValueChange={(type) =>
                setFilter((f) => ({ ...f, type: type as AuditFilter["type"] }))
              }
            >
              <SelectTrigger aria-label="Event type" size="sm" className="w-48 text-[13px]">
                <SelectValue />
              </SelectTrigger>
              <SelectContent className="max-h-72">
                <SelectItem value="all" className="text-[13px]">
                  All events
                </SelectItem>
                {TYPES.map(([type, label]) => (
                  <SelectItem key={type} value={type} className="text-[13px]">
                    {label}
                  </SelectItem>
                ))}
              </SelectContent>
            </Select>
          </div>
        }
      >
        {query.isPending ? (
          <div className="flex flex-col gap-2">
            <Skeleton className="h-12" />
            <Skeleton className="h-12" />
            <Skeleton className="h-12" />
          </div>
        ) : query.isError ? (
          <p className="text-[13px] text-destructive">
            {query.error instanceof ApiError ? query.error.message : "Could not load the audit log"}
          </p>
        ) : entries.length === 0 ? (
          <p className="rounded-lg border px-4 py-8 text-center text-[13px] text-muted-foreground">
            No events match.
          </p>
        ) : (
          <>
            <ul aria-label="Audit events" className="divide-y rounded-lg border">
              {entries.map((e) => (
                <Entry key={e.id} entry={e} />
              ))}
            </ul>
            {query.hasNextPage && (
              <Button
                variant="outline"
                size="sm"
                className="mt-3"
                disabled={query.isFetchingNextPage}
                onClick={() => void query.fetchNextPage()}
              >
                Load more
              </Button>
            )}
          </>
        )}
      </SettingsSection>
    </SettingsFrame>
  );
}

/** Owner-only: the server refuses everyone else and records the attempt. */
export function AuditLogPage() {
  return (
    <AdminOnly title="Audit log" ownerOnly>
      <AuditLog />
    </AdminOnly>
  );
}
