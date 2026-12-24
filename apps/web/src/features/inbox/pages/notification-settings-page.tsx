/** Which kinds of notifications reach your inbox. Team-specific options live on each team's bell. */
import { NOTIFICATION_CATEGORIES, type NotificationCategory } from "@clyra/domain";
import { Skeleton } from "@clyra/ui/components/skeleton";
import { Switch } from "@clyra/ui/components/switch";
import { useQuery } from "@tanstack/react-query";
import { SettingsFrame, SettingsSection } from "#/shared/components/settings-frame.tsx";
import {
  notificationPreferencesQuery,
  useSaveNotificationPreferences,
} from "../data/preferences.ts";

const CATEGORY_TEXT: Record<NotificationCategory, { label: string; hint: string }> = {
  assignments: { label: "Assignments", hint: "An issue is assigned to you" },
  mentions: { label: "Mentions", hint: "Someone @mentions you in a comment or description" },
  comments: { label: "Comments", hint: "New comments and replies on issues you follow" },
  changes: {
    label: "Status and priority",
    hint: "Issues you follow change status or become urgent",
  },
  updates: { label: "Updates", hint: "New updates on projects and initiatives you follow" },
  reminders: { label: "Reminders", hint: "Reminders you set" },
};

export function NotificationSettingsPage() {
  const { data: prefs } = useQuery(notificationPreferencesQuery);
  const save = useSaveNotificationPreferences();
  return (
    <SettingsFrame title="Notifications">
      <SettingsSection
        title="Inbox"
        description="What shows up in your inbox. Team options are on each team's bell, on its issues page."
      >
        <ul aria-label="Inbox notifications" className="divide-y rounded-lg border">
          {NOTIFICATION_CATEGORIES.map((c) => {
            const id = `inbox-${c}`;
            return (
              <li key={c} className="flex items-center gap-4 px-4 py-3">
                <div className="min-w-0 flex-1">
                  <label htmlFor={id} className="text-[13px] font-medium">
                    {CATEGORY_TEXT[c].label}
                  </label>
                  <p className="text-[12px] text-muted-foreground">{CATEGORY_TEXT[c].hint}</p>
                </div>
                {prefs ? (
                  <Switch
                    id={id}
                    checked={prefs.inbox[c]}
                    onCheckedChange={(on) => void save({ inbox: { [c]: on } })}
                  />
                ) : (
                  <Skeleton className="h-[1.15rem] w-8 rounded-full" />
                )}
              </li>
            );
          })}
        </ul>
      </SettingsSection>
    </SettingsFrame>
  );
}
