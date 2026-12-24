import { Switch } from "@clyra/ui/components/switch";
import { ThemeOptions } from "#/features/workspace/index.ts";
import { SettingsFrame, SettingsSection } from "#/shared/components/settings-frame.tsx";
import { setPreferences, usePreferences } from "#/shared/lib/theme.ts";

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
      <SettingsSection title="Theme">
        <div className="flex flex-col gap-6">
          <ThemeOptions />
        </div>
      </SettingsSection>
    </SettingsFrame>
  );
}
