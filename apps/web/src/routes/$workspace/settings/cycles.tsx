import { createFileRoute } from "@tanstack/react-router";
import { CyclesSettingsPage } from "#/features/settings/index.ts";

export const Route = createFileRoute("/$workspace/settings/cycles")({
  head: () => ({ meta: [{ title: "Cycles · Settings · Clyra" }] }),
  component: CyclesSettingsPage,
});
