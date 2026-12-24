import { Outlet } from "@tanstack/react-router";
import { SettingsNav } from "../components/settings-nav.tsx";

export function SettingsLayout() {
  return (
    <div className="flex min-h-0 flex-1 flex-col md:flex-row">
      <SettingsNav />
      <Outlet />
    </div>
  );
}
