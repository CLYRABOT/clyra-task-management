import { Button } from "@clyra/ui/components/button";
import { useQuery } from "@tanstack/react-query";
import { Link } from "@tanstack/react-router";
import { CircleCheck, CircleDashed, ExternalLink } from "lucide-react";
import type { ReactNode } from "react";
import { useTeams, useUsers } from "#/features/issues/index.ts";
import { SettingsFrame, SettingsSection } from "#/shared/components/settings-frame.tsx";
import { configQuery } from "#/shared/lib/queries.ts";
import { useCurrentWorkspace } from "#/shared/lib/use-workspace.ts";
import { invitationsQuery } from "../data/members.ts";

const RELEASE_NOTES = "https://github.com/CLYRABOT/clyra-task-management/releases";

function SetupRow({
  done,
  title,
  description,
  action,
}: {
  done: boolean;
  title: string;
  description: string;
  action: ReactNode;
}) {
  const Icon = done ? CircleCheck : CircleDashed;
  return (
    <li className="flex items-center gap-3 px-4 py-3">
      <Icon
        className={done ? "size-4 shrink-0 text-success" : "size-4 shrink-0 text-muted-foreground"}
        aria-hidden="true"
      />
      <span className="min-w-0 flex-1">
        <span className="block text-[13px] font-medium">
          {title}
          {done && <span className="sr-only"> (done)</span>}
        </span>
        <span className="block text-[12px] text-muted-foreground">{description}</span>
      </span>
      {action}
    </li>
  );
}

/**
 * Settings home: what's left to set up (each row checks real state and hides once everything is
 * done), and which version is running.
 */
export function OverviewPage() {
  const workspace = useCurrentWorkspace();
  const admin = workspace.role === "owner" || workspace.role === "admin";
  const users = useUsers(workspace.id);
  const teams = useTeams(workspace.id);
  const invites = useQuery({ ...invitationsQuery(workspace.id), enabled: admin });
  const config = useQuery(configQuery);
  const params = { workspace: workspace.urlKey };

  const invited = users.length > 1 || (invites.data?.length ?? 0) > 0;
  const rows = [
    {
      id: "invite",
      done: invited,
      title: "Invite your teammates",
      description: "Clyra works best with your whole team in it.",
      action: (
        <Button asChild size="sm" variant="outline">
          <Link to="/$workspace/settings/members" params={params} search={{ invite: true }}>
            Invite
          </Link>
        </Button>
      ),
    },
    {
      id: "team",
      done: teams.length > 1,
      title: "Create a team for each group",
      description: "Teams have their own issues, workflow and cycles.",
      action: (
        <Button asChild size="sm" variant="outline">
          <Link to="/$workspace/settings/teams" params={params}>
            Create team
          </Link>
        </Button>
      ),
    },
  ];
  const showSetup = admin && rows.some((r) => !r.done);

  return (
    <SettingsFrame title="Overview" description={`Settings for you and for ${workspace.name}.`}>
      {showSetup && (
        <SettingsSection title="Complete setup">
          <ul aria-label="Setup steps" className="divide-y rounded-lg border">
            {rows.map(({ id, ...row }) => (
              <SetupRow key={id} {...row} />
            ))}
          </ul>
        </SettingsSection>
      )}
      <SettingsSection title="About">
        <div className="flex items-center justify-between gap-3 rounded-lg border px-4 py-3 text-[13px]">
          <span>
            Clyra <span className="text-muted-foreground">version</span>{" "}
            <span className="font-mono">{config.data?.version ?? "…"}</span>
          </span>
          <a
            href={RELEASE_NOTES}
            target="_blank"
            rel="noreferrer"
            className="flex items-center gap-1 text-muted-foreground hover:text-foreground"
          >
            Release notes <ExternalLink className="size-3.5" aria-hidden="true" />
          </a>
        </div>
      </SettingsSection>
    </SettingsFrame>
  );
}
