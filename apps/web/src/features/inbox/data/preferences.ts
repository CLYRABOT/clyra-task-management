/** Notification settings: read from and saved to the account (not synced; one person, rare edits). */
import {
  mergeNotificationPreferences,
  type NotificationPreferences,
  type NotificationPreferencesPatch,
} from "@clyra/domain";
import { toast } from "@clyra/ui/components/sonner";
import { queryOptions, useQueryClient } from "@tanstack/react-query";
import { api } from "#/shared/lib/api.ts";

const PATH = "/api/v1/me/notification-preferences";

export const notificationPreferencesQuery = queryOptions({
  // Not under "me": code watching the me query reads its user from every "me…" key.
  queryKey: ["notification-preferences"],
  queryFn: async () => (await api<{ preferences: NotificationPreferences }>(PATH)).preferences,
});

/** Applies a change at once and saves it; a failed save puts the server's copy back. */
export function useSaveNotificationPreferences() {
  const queryClient = useQueryClient();
  const key = notificationPreferencesQuery.queryKey;
  return async (patch: NotificationPreferencesPatch) => {
    const prev = queryClient.getQueryData<NotificationPreferences>(key);
    if (prev) queryClient.setQueryData(key, mergeNotificationPreferences(prev, patch));
    try {
      const { preferences } = await api<{ preferences: NotificationPreferences }>(PATH, {
        method: "PATCH",
        body: patch,
      });
      queryClient.setQueryData(key, preferences);
    } catch {
      toast.error("Couldn't save your notification settings");
      await queryClient.invalidateQueries({ queryKey: key });
    }
  };
}
