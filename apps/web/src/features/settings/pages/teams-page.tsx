import { Link } from "@tanstack/react-router";
import { ChevronRight, Lock } from "lucide-react";
import { TeamIcon, useTeams } from "#/features/issues/index.ts";
import { SettingsFrame, SettingsSection } from "#/shared/components/settings-frame.tsx";
import { useCurrentWorkspace } from "#/shared/lib/use-workspace.ts";
import { AdminOnly } from "../components/admin-only.tsx";

export function TeamsPage() {
  const workspace = useCurrentWorkspace();
  const teams = useTeams(workspace.id);
  return (
    <AdminOnly title="Teams">
      <SettingsFrame
        title="Teams"
        description="Each team has its own workflow, cycles and members."
      >
        <SettingsSection title="Teams">
          <ul aria-label="Teams" className="divide-y rounded-lg border">
            {teams.map((t) => (
              <li key={t.id}>
                <Link
                  to="/$workspace/settings/teams/$teamKey"
                  params={{ workspace: workspace.urlKey, teamKey: t.key }}
                  className="flex items-center gap-3 px-4 py-2.5 text-[13px] hover:bg-accent/50"
                >
                  <TeamIcon team={t} />
                  <span className="flex-1 truncate font-medium">{t.name}</span>
                  {t.private && (
                    <Lock className="size-3.5 text-muted-foreground" aria-label="Private" />
                  )}
                  <span className="font-mono text-[12px] text-muted-foreground">{t.key}</span>
                  <ChevronRight className="size-4 text-muted-foreground" aria-hidden="true" />
                </Link>
              </li>
            ))}
          </ul>
        </SettingsSection>
      </SettingsFrame>
    </AdminOnly>
  );
}
