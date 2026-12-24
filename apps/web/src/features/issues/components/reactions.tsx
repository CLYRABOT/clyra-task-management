import { Tooltip, TooltipContent, TooltipTrigger } from "@clyra/ui/components/tooltip";
import { cn } from "@clyra/ui/lib/utils";
import { type ReactionGroup, useIssueReactions, useUsers } from "../data/hooks.ts";
import { toggleReaction } from "../data/mutations.ts";

function names(ids: string[], users: Map<string, string>, viewerId: string): string {
  const list = ids.map((id) => (id === viewerId ? "You" : (users.get(id) ?? "Someone")));
  if (list.length <= 3) return list.join(", ").replace(/, ([^,]*)$/, " and $1");
  return `${list.slice(0, 3).join(", ")} and ${list.length - 3} more`;
}

/** Reaction pills on an issue: emoji and count; click to add or take back your own. */
export function ReactionPills({
  workspaceId,
  issueId,
  viewerId,
}: {
  workspaceId: string;
  issueId: string;
  viewerId: string;
}) {
  const groups = useIssueReactions(issueId, viewerId);
  return (
    <ReactionList
      groups={groups}
      workspaceId={workspaceId}
      viewerId={viewerId}
      onToggle={(emoji) => void toggleReaction(workspaceId, issueId, emoji)}
    />
  );
}

/** Reaction pills for any target (issue, comment). */
export function ReactionList({
  groups,
  workspaceId,
  viewerId,
  onToggle,
  size = "md",
}: {
  groups: ReactionGroup[];
  workspaceId: string;
  viewerId: string;
  onToggle: (emoji: string) => void;
  size?: "sm" | "md";
}) {
  const users = useUsers(workspaceId);
  const byId = new Map(users.map((u) => [u.id, u.name]));
  if (groups.length === 0) return null;
  return (
    <ul aria-label="Reactions" className="flex flex-wrap items-center gap-1">
      {groups.map((g) => (
        <li key={g.emoji}>
          <Tooltip>
            <TooltipTrigger asChild>
              <button
                type="button"
                aria-pressed={Boolean(g.mine)}
                aria-label={`${g.emoji} ${g.count}, reacted by ${names(g.userIds, byId, viewerId)}`}
                onClick={() => onToggle(g.emoji)}
                className={cn(
                  "flex items-center gap-1.5 rounded-full border font-medium tabular-nums transition-colors hover:bg-accent",
                  size === "sm" ? "h-6 px-1.5 text-[11px]" : "h-7 px-2 text-[12px]",
                  g.mine
                    ? "border-primary/40 bg-primary/10 text-foreground"
                    : "bg-background text-muted-foreground",
                )}
              >
                <span className={cn("leading-none", size === "sm" ? "text-[13px]" : "text-[14px]")}>
                  {g.emoji}
                </span>
                {g.count}
              </button>
            </TooltipTrigger>
            <TooltipContent>{names(g.userIds, byId, viewerId)}</TooltipContent>
          </Tooltip>
        </li>
      ))}
    </ul>
  );
}
