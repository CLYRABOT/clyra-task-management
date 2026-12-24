import { createFileRoute } from "@tanstack/react-router";
import { AccountSecurityPage } from "#/features/settings/index.ts";

export const Route = createFileRoute("/$workspace/settings/account-security")({
  head: () => ({ meta: [{ title: "Security & access · Settings · Clyra" }] }),
  component: AccountSecurityPage,
});
