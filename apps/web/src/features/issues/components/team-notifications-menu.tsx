/**
 * The bell on a team's issues page: which of the team's events reach your inbox. Settings are
 * yours alone (synced to your user group). Slack delivery comes later, so its row is disabled.
 */
import { Badge } from "@clyra/ui/components/badge";
import { Button } from "@clyra/ui/components/button";
import {
  DropdownMenu,
  DropdownMenuCheckboxItem,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuLabel,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from "@clyra/ui/components/dropdown-menu";
import { Bell, BellDot, Hash } from "lucide-react";
import { useCurrentWorkspace } from "#/shared/lib/use-workspace.ts";
import { setTeamNotificationSetting, useTeamNotificationSetting } from "../data/subscriptions.ts";

const OPTIONS = [
  { key: "issueAdded", label: "An issue is added to the team" },
  { key: "issueDone", label: "An issue is marked completed or canceled" },
] as const;

export function TeamNotificationsMenu({ teamId, teamName }: { teamId: string; teamName: string }) {
  const workspace = useCurrentWorkspace();
  const setting = useTeamNotificationSetting(workspace.id, teamId);
  const on = Boolean(setting?.issueAdded || setting?.issueDone);
  const Icon = on ? BellDot : Bell;

  return (
    <DropdownMenu>
      <DropdownMenuTrigger asChild>
        <Button
          variant="ghost"
          size="icon-sm"
          className="size-7 text-muted-foreground"
          aria-label={`${teamName} notifications`}
          title="Team notifications"
        >
          <Icon className="size-4" aria-hidden="true" />
        </Button>
      </DropdownMenuTrigger>
      <DropdownMenuContent align="end" className="w-80">
        <DropdownMenuLabel className="text-[12px] font-normal text-muted-foreground">
          Send inbox notifications for
        </DropdownMenuLabel>
        {OPTIONS.map((o) => (
          <DropdownMenuCheckboxItem
            key={o.key}
            className="text-[13px]"
            checked={Boolean(setting?.[o.key])}
            // Keep the menu open so both options can be set in one go.
            onSelect={(e) => e.preventDefault()}
            onCheckedChange={(checked) =>
              void setTeamNotificationSetting(workspace.id, teamId, { [o.key]: checked }).catch(
                () => {},
              )
            }
          >
            {o.label}
          </DropdownMenuCheckboxItem>
        ))}
        <DropdownMenuSeparator />
        <DropdownMenuItem disabled className="text-[13px]">
          <Hash aria-hidden="true" />
          Slack notifications
          <Badge variant="secondary" className="ml-auto text-[11px]">
            Coming soon
          </Badge>
        </DropdownMenuItem>
      </DropdownMenuContent>
    </DropdownMenu>
  );
}
