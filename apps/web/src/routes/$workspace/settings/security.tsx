import { createFileRoute } from "@tanstack/react-router";
import { SecurityPage } from "#/features/settings/index.ts";

export const Route = createFileRoute("/$workspace/settings/security")({
  head: () => ({ meta: [{ title: "Security · Settings · Clyra" }] }),
  component: SecurityPage,
});
