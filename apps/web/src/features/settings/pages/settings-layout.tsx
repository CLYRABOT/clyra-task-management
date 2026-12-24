import { Outlet } from "@tanstack/react-router";

/** Settings pages fill the shell's panel; settings mode's sidebar replaces the app sidebar. */
export function SettingsLayout() {
  return <Outlet />;
}
