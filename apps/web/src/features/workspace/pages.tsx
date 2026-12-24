import { Button } from "@clyra/ui/components/button";
import { Link } from "@tanstack/react-router";
import { useMe } from "#/shared/lib/use-me.ts";

export function WorkspaceNotFound() {
  const me = useMe();
  const first = me.workspaces[0];
  return (
    <div className="flex min-h-dvh flex-col items-center justify-center gap-3 p-6 text-center">
      <h1 className="text-lg font-semibold">Workspace not found</h1>
      <p className="text-sm text-muted-foreground">It doesn't exist, or you aren't a member.</p>
      {first && (
        <Button asChild variant="outline" size="sm">
          <Link to="/$workspace" params={{ workspace: first.urlKey }}>
            Go to {first.name}
          </Link>
        </Button>
      )}
    </div>
  );
}
