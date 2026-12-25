/**
 * Settings → Documents → Document sharing (DOC20, D21): who may publish documents to the web, and
 * every public link with who published it, whether it works right now, and Revoke. Admins only
 * (the server refuses everyone else). The policy lives with the workspace feature switches, which
 * every member reads from /me, so the share popover can tell whether publishing is allowed.
 */
import type { PublicDocumentLink, PublishPolicy } from "@clyra/domain";
import { Badge } from "@clyra/ui/components/badge";
import { Button } from "@clyra/ui/components/button";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@clyra/ui/components/select";
import { Skeleton } from "@clyra/ui/components/skeleton";
import { toast } from "@clyra/ui/components/sonner";
import { queryOptions, useQuery, useQueryClient } from "@tanstack/react-query";
import { Link } from "@tanstack/react-router";
import { FileText } from "lucide-react";
import { useState } from "react";
import { shortDate, useUsers } from "#/features/issues/index.ts";
import { SettingsSection } from "#/shared/components/settings-frame.tsx";
import { UserAvatar } from "#/shared/components/user-avatar.tsx";
import { ApiError, api } from "#/shared/lib/api.ts";
import { meQuery } from "#/shared/lib/queries.ts";
import { useCurrentWorkspace } from "#/shared/lib/use-workspace.ts";
import { documentPath } from "../model/link.ts";

const publicDocumentsQuery = (workspaceId: string) =>
  queryOptions({
    queryKey: ["documents", workspaceId, "public"],
    queryFn: async () =>
      (
        await api<{ documents: PublicDocumentLink[] }>(
          `/api/v1/workspaces/${workspaceId}/public-documents`,
        )
      ).documents,
  });

const message = (e: unknown) => (e instanceof ApiError ? e.message : "Something went wrong");

function PolicyRow({
  id,
  label,
  hint,
  value,
  busy,
  onChange,
}: {
  id: string;
  label: string;
  hint: string;
  value: PublishPolicy;
  busy: boolean;
  onChange: (v: PublishPolicy) => void;
}) {
  return (
    <div className="flex flex-wrap items-center justify-between gap-4 px-4 py-3">
      <div>
        <p id={id} className="text-[13px] font-medium">
          {label}
        </p>
        <p className="text-[12px] text-muted-foreground">{hint}</p>
      </div>
      <Select value={value} disabled={busy} onValueChange={(v) => onChange(v as PublishPolicy)}>
        <SelectTrigger aria-labelledby={id} className="w-56 text-[13px]">
          <SelectValue />
        </SelectTrigger>
        <SelectContent>
          <SelectItem value="editors">Anyone who can edit</SelectItem>
          <SelectItem value="admins">Only admins</SelectItem>
          <SelectItem value="nobody">Nobody</SelectItem>
        </SelectContent>
      </Select>
    </div>
  );
}

export function DocumentSharingSettings() {
  const workspace = useCurrentWorkspace();
  const queryClient = useQueryClient();
  const users = useUsers(workspace.id);
  const [busy, setBusy] = useState(false);
  const { data: links, isPending } = useQuery(publicDocumentsQuery(workspace.id));

  const refreshLinks = () =>
    queryClient.invalidateQueries({ queryKey: publicDocumentsQuery(workspace.id).queryKey });

  async function save(patch: {
    documentPublish?: PublishPolicy;
    workspaceDocumentPublish?: PublishPolicy;
  }) {
    setBusy(true);
    try {
      await api(`/api/v1/workspaces/${workspace.id}/document-sharing`, {
        method: "PATCH",
        body: patch,
      });
      await queryClient.fetchQuery({ ...meQuery, staleTime: 0 });
      await refreshLinks();
      toast.success("Document sharing settings saved");
    } catch (e) {
      toast.error(message(e));
    } finally {
      setBusy(false);
    }
  }

  async function revoke(link: PublicDocumentLink) {
    try {
      await api(`/api/v1/workspaces/${workspace.id}/documents/${link.id}/publish`, {
        method: "DELETE",
      });
      await refreshLinks();
      toast.success(`"${link.title || "Untitled"}" is no longer public`);
    } catch (e) {
      toast.error(message(e));
    }
  }

  const userOf = (id: string | null) => users.find((u) => u.id === id);

  return (
    <>
      <SettingsSection title="Publishing to the web">
        <div className="divide-y rounded-lg border">
          <PolicyRow
            id="doc-publish"
            label="Team, project and initiative documents"
            hint="Who can make these documents public. Only documents every member can see qualify."
            value={workspace.features.documentPublish}
            busy={busy}
            onChange={(documentPublish) => void save({ documentPublish })}
          />
          <PolicyRow
            id="doc-publish-workspace"
            label="Workspace documents"
            hint="Who can make documents in the Workspace tab public."
            value={workspace.features.workspaceDocumentPublish}
            busy={busy}
            onChange={(workspaceDocumentPublish) => void save({ workspaceDocumentPublish })}
          />
        </div>
        <p className="mt-2 text-[12px] text-muted-foreground">
          Choosing Nobody pauses existing public links instead of removing them. They work again if
          publishing is allowed later.
        </p>
      </SettingsSection>

      <SettingsSection title="Public links">
        {isPending ? (
          <Skeleton className="h-24 w-full" />
        ) : !links?.length ? (
          <p className="rounded-lg border px-4 py-6 text-center text-[13px] text-muted-foreground">
            No documents are public.
          </p>
        ) : (
          <table className="w-full text-[13px]" aria-label="Public links">
            <thead className="text-left text-[12px] text-muted-foreground">
              <tr className="border-b">
                <th className="py-2 pr-3 font-medium">Document</th>
                <th className="py-2 pr-3 font-medium">Published by</th>
                <th className="py-2 pr-3 font-medium">Date</th>
                <th className="py-2 pr-3 font-medium">Status</th>
                <th className="py-2 font-medium">
                  <span className="sr-only">Actions</span>
                </th>
              </tr>
            </thead>
            <tbody>
              {links.map((l) => {
                const by = userOf(l.publishedBy);
                return (
                  <tr key={l.id} className="border-b last:border-0">
                    <td className="py-2 pr-3">
                      <Link
                        {...documentPath(workspace.urlKey, { id: l.id, title: l.title })}
                        className="flex items-center gap-2 hover:underline"
                      >
                        {l.icon ? (
                          <span aria-hidden="true">{l.icon}</span>
                        ) : (
                          <FileText className="size-4 text-muted-foreground" aria-hidden="true" />
                        )}
                        <span className="truncate">{l.title || "Untitled"}</span>
                      </Link>
                    </td>
                    <td className="py-2 pr-3">
                      {by ? (
                        <span className="flex items-center gap-2">
                          <UserAvatar id={by.id} name={by.name} image={by.image} />
                          {by.name}
                        </span>
                      ) : (
                        <span className="text-muted-foreground">Someone</span>
                      )}
                    </td>
                    <td className="py-2 pr-3 text-muted-foreground">
                      {l.publishedAt ? shortDate(l.publishedAt) : "—"}
                    </td>
                    <td className="py-2 pr-3">
                      {l.paused ? (
                        <Badge variant="outline" title={l.paused}>
                          Paused · {l.paused}
                        </Badge>
                      ) : (
                        <Badge variant="secondary">Live</Badge>
                      )}
                    </td>
                    <td className="py-2 text-right">
                      <Button
                        size="sm"
                        variant="outline"
                        aria-label={`Revoke ${l.title || "Untitled"}`}
                        onClick={() => void revoke(l)}
                      >
                        Revoke
                      </Button>
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        )}
      </SettingsSection>
    </>
  );
}
