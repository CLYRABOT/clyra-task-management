/** "View recently deleted documents": what the viewer deleted or owns, with Restore (30 days). */
import type { SyncedDocument } from "@clyra/domain";
import { Button } from "@clyra/ui/components/button";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogHeader,
  DialogTitle,
} from "@clyra/ui/components/dialog";
import { toast } from "@clyra/ui/components/sonner";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { FileText } from "lucide-react";
import { fetchDeletedDocuments, relativeTime, restoreDocument } from "#/features/issues/index.ts";

export function RecentlyDeletedDialog({
  workspaceId,
  open,
  onOpenChange,
}: {
  workspaceId: string;
  open: boolean;
  onOpenChange: (open: boolean) => void;
}) {
  const queryClient = useQueryClient();
  const key = ["documents", workspaceId, "deleted"];
  const deleted = useQuery({
    queryKey: key,
    queryFn: () => fetchDeletedDocuments(workspaceId),
    enabled: open,
    staleTime: 0,
  });
  const restore = async (doc: SyncedDocument) => {
    try {
      await restoreDocument(workspaceId, doc.id);
      queryClient.setQueryData<SyncedDocument[]>(key, (rows) =>
        rows?.filter((r) => r.id !== doc.id),
      );
      toast.success(`Restored ${doc.title || "Untitled"}`);
    } catch (e) {
      toast.error(e instanceof Error ? e.message : "Couldn't restore the document");
    }
  };
  const rows = deleted.data ?? [];
  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="sm:max-w-lg">
        <DialogHeader>
          <DialogTitle>Recently deleted documents</DialogTitle>
          <DialogDescription>
            Deleted documents are removed for good after 30 days.
          </DialogDescription>
        </DialogHeader>
        {deleted.isPending ? (
          <p className="py-6 text-center text-sm text-muted-foreground">Loading…</p>
        ) : rows.length === 0 ? (
          <p className="py-6 text-center text-sm text-muted-foreground">
            No recently deleted documents
          </p>
        ) : (
          <ul aria-label="Recently deleted documents" className="max-h-80 overflow-y-auto">
            {rows.map((doc) => (
              <li key={doc.id} className="flex items-center gap-2 py-1.5 text-[13px]">
                <span className="flex size-4 items-center justify-center" aria-hidden="true">
                  {doc.icon ?? <FileText className="size-4 text-muted-foreground" />}
                </span>
                <span className="min-w-0 flex-1 truncate">{doc.title || "Untitled"}</span>
                <span className="text-[12px] text-muted-foreground">
                  {doc.deletedAt ? relativeTime(doc.deletedAt) : ""}
                </span>
                <Button
                  variant="outline"
                  size="xs"
                  onClick={() => void restore(doc)}
                  aria-label={`Restore ${doc.title || "Untitled"}`}
                >
                  Restore
                </Button>
              </li>
            ))}
          </ul>
        )}
      </DialogContent>
    </Dialog>
  );
}
