import { Field, FieldDescription, FieldLabel } from "@clyra/ui/components/field";
import { Input } from "@clyra/ui/components/input";
import { SettingsFrame, SettingsSection } from "#/shared/components/settings-frame.tsx";
import { useCurrentWorkspace } from "#/shared/lib/use-workspace.ts";
import { AdminOnly } from "../components/admin-only.tsx";
import { GitBranchFormatSection } from "../components/git-branch-format.tsx";

export function WorkspaceSettingsPage() {
  const workspace = useCurrentWorkspace();
  const host = typeof window === "undefined" ? "" : `${window.location.host}/`;
  return (
    <AdminOnly title="Workspace">
      <SettingsFrame title="Workspace">
        <SettingsSection title="General">
          <div className="flex flex-col gap-4">
            <Field>
              <FieldLabel htmlFor="ws-name">Name</FieldLabel>
              <Input id="ws-name" value={workspace.name} readOnly disabled />
            </Field>
            <Field>
              <FieldLabel htmlFor="ws-url">URL</FieldLabel>
              <Input id="ws-url" value={`${host}${workspace.urlKey}`} readOnly disabled />
              <FieldDescription>Renaming a workspace isn't available yet.</FieldDescription>
            </Field>
          </div>
        </SettingsSection>
        <GitBranchFormatSection />
      </SettingsFrame>
    </AdminOnly>
  );
}
