/** Settings → Workspace → Git branches: the format "Copy git branch name" uses, with a preview. */
import { GIT_BRANCH_FORMATS, type GitBranchFormat, gitBranchName } from "@clyra/domain";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@clyra/ui/components/select";
import { toast } from "@clyra/ui/components/sonner";
import { useQueryClient } from "@tanstack/react-query";
import { useState } from "react";
import { SettingsSection } from "#/shared/components/settings-frame.tsx";
import { ApiError, api } from "#/shared/lib/api.ts";
import { meQuery } from "#/shared/lib/queries.ts";
import { useMe } from "#/shared/lib/use-me.ts";
import { useCurrentWorkspace } from "#/shared/lib/use-workspace.ts";

const LABELS: Record<GitBranchFormat, string> = {
  "username/identifier-title": "username/identifier-title",
  "identifier-title": "identifier-title",
  "username/identifier": "username/identifier",
  identifier: "identifier",
};

export function GitBranchFormatSection() {
  const workspace = useCurrentWorkspace();
  const me = useMe();
  const queryClient = useQueryClient();
  const [busy, setBusy] = useState(false);
  const format = workspace.features.gitBranchFormat;
  const example = (f: GitBranchFormat) =>
    gitBranchName({
      format: f,
      identifier: "ENG-123",
      title: "Fix login redirect",
      username: me.user.username ?? me.user.name,
    });

  const save = async (gitBranchFormat: GitBranchFormat) => {
    setBusy(true);
    try {
      await api(`/api/v1/workspaces/${workspace.id}/features`, {
        method: "PATCH",
        body: { gitBranchFormat },
      });
      await queryClient.fetchQuery({ ...meQuery, staleTime: 0 });
      toast.success("Branch format saved");
    } catch (e) {
      toast.error(e instanceof ApiError ? e.message : "Couldn't save the branch format");
    } finally {
      setBusy(false);
    }
  };

  return (
    <SettingsSection title="Git branches">
      <div className="rounded-lg border">
        <div className="flex flex-wrap items-center justify-between gap-4 px-4 py-3">
          <div className="min-w-0 flex-1 basis-60">
            <p id="ws-branch-format" className="text-[13px] font-medium">
              Branch format
            </p>
            <p className="text-[12px] text-muted-foreground">
              Used by "Copy git branch name" ({"Ctrl/⌘ ⇧ ."}) for everyone in the workspace.
            </p>
          </div>
          <Select
            value={format}
            disabled={busy}
            onValueChange={(v) => void save(v as GitBranchFormat)}
          >
            <SelectTrigger aria-labelledby="ws-branch-format" className="w-60 text-[13px]">
              <SelectValue />
            </SelectTrigger>
            <SelectContent>
              {GIT_BRANCH_FORMATS.map((f) => (
                <SelectItem key={f} value={f} className="text-[13px]">
                  {LABELS[f]}
                </SelectItem>
              ))}
            </SelectContent>
          </Select>
        </div>
        <div className="border-t px-4 py-2.5 text-[12px] text-muted-foreground">
          Example: <code className="font-mono text-foreground">{example(format)}</code>
        </div>
      </div>
    </SettingsSection>
  );
}
