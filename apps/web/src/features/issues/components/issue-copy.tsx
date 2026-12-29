/**
 * Copying an issue's URL, ID and git branch name: the three round buttons atop the issue's side
 * panel, the same items in its actions menu, and their shortcuts (Ctrl/Cmd+Shift+, for the URL,
 * Ctrl/Cmd+. for the ID, Ctrl/Cmd+Shift+. for the branch). Copying the branch can also start the
 * issue (Preferences → "Start issues when copying the branch name"); Alt skips that once.
 */
import { gitBranchName, type SyncedIssue, type SyncedWorkflowState } from "@clyra/domain";
import { Button } from "@clyra/ui/components/button";
import {
  DropdownMenuItem,
  DropdownMenuLabel,
  DropdownMenuSeparator,
  DropdownMenuShortcut,
  DropdownMenuSub,
  DropdownMenuSubContent,
  DropdownMenuSubTrigger,
} from "@clyra/ui/components/dropdown-menu";
import { Kbd } from "@clyra/ui/components/kbd";
import { toast } from "@clyra/ui/components/sonner";
import { Tooltip, TooltipContent, TooltipTrigger } from "@clyra/ui/components/tooltip";
import { Copy, GitBranch, IdCard, Link2, Type } from "lucide-react";
import type { ReactNode } from "react";
import { useShortcut } from "#/shared/lib/shortcuts.ts";
import { usePreferences } from "#/shared/lib/theme.ts";
import { useMe } from "#/shared/lib/use-me.ts";
import { useMediaQuery } from "#/shared/lib/use-media-query.ts";
import { useCurrentWorkspace } from "#/shared/lib/use-workspace.ts";
import { updateIssue } from "../data/mutations.ts";

const isMac = typeof navigator !== "undefined" && /mac/i.test(navigator.platform);
export const MOD = isMac ? "⌘" : "Ctrl";

async function writeClipboard(text: string): Promise<boolean> {
  try {
    await navigator.clipboard.writeText(text);
    return true;
  } catch {
    toast.error("Couldn't copy to the clipboard");
    return false;
  }
}

/** The team's first started status (lowest position), where "start working" moves an issue. */
function firstStarted(states: readonly SyncedWorkflowState[]): SyncedWorkflowState | undefined {
  return states.filter((s) => s.type === "started").sort((a, b) => a.position - b.position)[0];
}

export function useIssueCopy({
  issue,
  identifier,
  states,
}: {
  issue: SyncedIssue;
  identifier: string;
  /** The issue's team's workflow states. */
  states: readonly SyncedWorkflowState[];
}) {
  const workspace = useCurrentWorkspace();
  const me = useMe();
  const prefs = usePreferences();
  const branch = gitBranchName({
    format: workspace.features.gitBranchFormat,
    identifier,
    title: issue.title,
    username: me.user.username ?? me.user.name,
  });
  const url = `${window.location.origin}/${workspace.urlKey}/issue/${identifier}`;

  const copyUrl = async () => {
    if (await writeClipboard(url)) toast(`${identifier} link copied to clipboard`);
  };
  const copyId = async () => {
    if (await writeClipboard(identifier)) toast(`${identifier} copied to clipboard`);
  };
  const copyBranch = async (skipStart = false) => {
    if (!(await writeClipboard(branch))) return;
    let started = "";
    const current = states.find((s) => s.id === issue.stateId);
    const target = firstStarted(states);
    // Only issues not yet begun move: started or closed ones keep their status.
    if (
      prefs.branchCopyStarts &&
      !skipStart &&
      target &&
      (current?.type === "backlog" || current?.type === "unstarted" || current?.type === "triage")
    ) {
      void updateIssue(workspace.id, issue.id, {
        stateId: target.id,
        ...(issue.assigneeId ? {} : { assigneeId: me.user.id }),
      }).catch(() => toast.error("Couldn't move the issue to started"));
      started = ` ${identifier} moved to ${target.name}.`;
    }
    toast(branch, {
      description: `Branch name copied to clipboard. Paste it into your favorite git client.${started}`,
    });
  };

  const group = "Issue";
  useShortcut(
    { id: "issue.copy-url", keys: "ctrl+shift+,", label: "Copy issue URL", group },
    () => void copyUrl(),
  );
  useShortcut(
    { id: "issue.copy-url.mac", keys: "meta+shift+,", label: "Copy issue URL", group },
    () => void copyUrl(),
  );
  useShortcut(
    { id: "issue.copy-id", keys: "ctrl+.", label: "Copy issue ID", group },
    () => void copyId(),
  );
  useShortcut(
    { id: "issue.copy-id.mac", keys: "meta+.", label: "Copy issue ID", group },
    () => void copyId(),
  );
  useShortcut(
    { id: "issue.copy-branch", keys: "ctrl+shift+.", label: "Copy git branch name", group },
    () => void copyBranch(),
  );
  useShortcut(
    { id: "issue.copy-branch.mac", keys: "meta+shift+.", label: "Copy git branch name", group },
    () => void copyBranch(),
  );
  useShortcut(
    {
      id: "issue.copy-branch.skip",
      keys: "ctrl+alt+shift+.",
      label: "Copy git branch name without starting the issue",
      group,
    },
    () => void copyBranch(true),
  );
  useShortcut(
    {
      id: "issue.copy-branch.skip.mac",
      keys: "meta+alt+shift+.",
      label: "Copy git branch name without starting the issue",
      group,
    },
    () => void copyBranch(true),
  );

  return { branch, url, copyUrl, copyId, copyBranch };
}

function RoundButton({
  label,
  keys,
  onClick,
  children,
}: {
  label: string;
  keys: string[];
  onClick: (e: React.MouseEvent) => void;
  children: ReactNode;
}) {
  return (
    <Tooltip disableHoverableContent>
      <TooltipTrigger asChild>
        <Button
          variant="outline"
          size="icon-sm"
          className="size-8 rounded-full bg-transparent text-muted-foreground hover:text-foreground"
          aria-label={label}
          onClick={onClick}
        >
          {children}
        </Button>
      </TooltipTrigger>
      <TooltipContent side="bottom" className="flex items-center gap-1.5">
        {label}
        <span className="flex items-center gap-0.5">
          {keys.map((k) => (
            <Kbd key={k}>{k}</Kbd>
          ))}
        </span>
      </TooltipContent>
    </Tooltip>
  );
}

/** Copy issue URL, Copy issue ID and Copy git branch name, as round icon buttons. */
export function IssueCopyButtons({ copy }: { copy: ReturnType<typeof useIssueCopy> }) {
  return (
    <div className="flex items-center justify-end gap-1.5">
      <RoundButton
        label="Copy issue URL"
        keys={[MOD, "⇧", ","]}
        onClick={() => void copy.copyUrl()}
      >
        <Link2 className="size-4" aria-hidden="true" />
      </RoundButton>
      <RoundButton label="Copy issue ID" keys={[MOD, "."]} onClick={() => void copy.copyId()}>
        <IdCard className="size-4" aria-hidden="true" />
      </RoundButton>
      <RoundButton
        label="Copy git branch name"
        keys={[MOD, "⇧", "."]}
        onClick={(e) => void copy.copyBranch(e.altKey)}
      >
        <GitBranch className="size-4" aria-hidden="true" />
      </RoundButton>
    </div>
  );
}

function CopyItems({ copy, title }: { copy: ReturnType<typeof useIssueCopy>; title: string }) {
  return (
    <>
      <DropdownMenuItem className="text-[13px]" onSelect={() => void copy.copyUrl()}>
        <Link2 aria-hidden="true" /> Copy issue URL
        <DropdownMenuShortcut>{MOD} ⇧ ,</DropdownMenuShortcut>
      </DropdownMenuItem>
      <DropdownMenuItem className="text-[13px]" onSelect={() => void copy.copyId()}>
        <IdCard aria-hidden="true" /> Copy issue ID
        <DropdownMenuShortcut>{MOD} .</DropdownMenuShortcut>
      </DropdownMenuItem>
      <DropdownMenuItem className="text-[13px]" onSelect={() => void copy.copyBranch()}>
        <GitBranch aria-hidden="true" /> Copy git branch name
        <DropdownMenuShortcut>{MOD} ⇧ .</DropdownMenuShortcut>
      </DropdownMenuItem>
      <DropdownMenuItem
        className="text-[13px]"
        onSelect={() => {
          void writeClipboard(title).then((ok) => ok && toast("Issue title copied to clipboard"));
        }}
      >
        <Type aria-hidden="true" /> Copy issue title
      </DropdownMenuItem>
    </>
  );
}

/**
 * The copy items for an issue's actions menu: a submenu where there's room beside the menu, and
 * listed in place on narrow screens, where a side submenu would open off-screen.
 */
export function IssueCopyMenu({
  copy,
  title,
}: {
  copy: ReturnType<typeof useIssueCopy>;
  title: string;
}) {
  const wide = useMediaQuery("(min-width: 640px)");
  if (!wide)
    return (
      <>
        <DropdownMenuLabel className="text-[12px] font-normal text-muted-foreground">
          Copy
        </DropdownMenuLabel>
        <CopyItems copy={copy} title={title} />
        <DropdownMenuSeparator />
      </>
    );
  return (
    <DropdownMenuSub>
      <DropdownMenuSubTrigger className="text-[13px]">
        <Copy aria-hidden="true" /> Copy
      </DropdownMenuSubTrigger>
      <DropdownMenuSubContent className="w-64">
        <CopyItems copy={copy} title={title} />
      </DropdownMenuSubContent>
    </DropdownMenuSub>
  );
}
