import { createFileRoute } from "@tanstack/react-router";
import { OverviewPage } from "#/features/settings/index.ts";

export const Route = createFileRoute("/$workspace/settings/")({
  head: () => ({ meta: [{ title: "Settings · Clyra" }] }),
  component: OverviewPage,
});
