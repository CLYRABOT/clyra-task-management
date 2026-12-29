import { Button } from "@clyra/ui/components/button";
import { Switch } from "@clyra/ui/components/switch";
import { SettingsFrame, SettingsSection } from "#/shared/components/settings-frame.tsx";
import { resetPreferences, setPreferences, usePreferences } from "#/shared/lib/theme.ts";
import { ThemeOptions } from "../components/theme-options.tsx";

export function PreferencesPage() {
  const prefs = usePreferences();
  return (
    <SettingsFrame
      title="Preferences"
      description="Changes apply straight away and follow you to your other devices."
    >
      <SettingsSection title="People">
        <div className="flex items-center justify-between gap-4 rounded-lg border px-4 py-3">
          <div>
            <label htmlFor="pref-full-names" className="text-[13px] font-medium">
              Display full names
            </label>
            <p className="text-[12px] text-muted-foreground">
              Show people by their full name. Turn off to show usernames instead.
            </p>
          </div>
          <Switch
            id="pref-full-names"
            checked={prefs.fullNames}
            onCheckedChange={(fullNames) => setPreferences({ fullNames })}
          />
        </div>
      </SettingsSection>
      <SettingsSection title="Workflow">
        <div className="flex items-center justify-between gap-4 rounded-lg border px-4 py-3">
          <div>
            <label htmlFor="pref-branch-starts" className="text-[13px] font-medium">
              Start issues when copying the branch name
            </label>
            <p className="text-[12px] text-muted-foreground">
              Copying an issue's git branch name moves it to its team's first started status and
              assigns it to you if nobody has it. Hold Alt while copying to skip this once.
            </p>
          </div>
          <Switch
            id="pref-branch-starts"
            checked={prefs.branchCopyStarts}
            onCheckedChange={(branchCopyStarts) => setPreferences({ branchCopyStarts })}
          />
        </div>
      </SettingsSection>
      <SettingsSection
        title="Theme"
        actions={
          <Button variant="ghost" size="sm" onClick={resetPreferences}>
            Reset to defaults
          </Button>
        }
      >
        <div className="flex flex-col gap-6">
          <ThemeOptions />
        </div>
      </SettingsSection>
    </SettingsFrame>
  );
}
