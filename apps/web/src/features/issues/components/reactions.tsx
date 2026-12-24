import { Tooltip, TooltipContent, TooltipTrigger } from "@clyra/ui/components/tooltip";
import { cn } from "@clyra/ui/lib/utils";
import { useIssueReactions, useUsers } from "../data/hooks.ts";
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
                onClick={() => void toggleReaction(workspaceId, issueId, g.emoji)}
                className={cn(
                  "flex h-7 items-center gap-1.5 rounded-full border px-2 text-[12px] font-medium tabular-nums transition-colors hover:bg-accent",
                  g.mine
                    ? "border-primary/40 bg-primary/10 text-foreground"
                    : "bg-background text-muted-foreground",
                )}
              >
                <span className="text-[14px] leading-none">{g.emoji}</span>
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
