import { ShieldOff } from "lucide-react";
import type { ReactNode } from "react";
import { SettingsFrame } from "#/shared/components/settings-frame.tsx";
import { useCurrentWorkspace } from "#/shared/lib/use-workspace.ts";

/** Admin pages render this for anyone else (the server refuses their requests regardless). */
export function AdminOnly({
  title,
  ownerOnly = false,
  children,
}: {
  title: string;
  ownerOnly?: boolean;
  children: ReactNode;
}) {
  const { role } = useCurrentWorkspace();
  const allowed = ownerOnly ? role === "owner" : role === "owner" || role === "admin";
  if (allowed) return children;
  return (
    <SettingsFrame title={title}>
      <div className="flex flex-col items-center gap-3 py-16 text-center">
        <ShieldOff className="size-6 text-muted-foreground" aria-hidden="true" />
        <p className="text-[13px] text-muted-foreground">
          Only workspace {ownerOnly ? "owners" : "owners and admins"} can open this page.
        </p>
      </div>
    </SettingsFrame>
  );
}
