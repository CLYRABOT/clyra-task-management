import { createFileRoute } from "@tanstack/react-router";
import { MembersPage } from "#/features/settings/index.ts";

export const Route = createFileRoute("/$workspace/settings/members")({
  // ?invite=1 (workspace menu → "Invite and manage members") focuses the invite box.
  validateSearch: (s: Record<string, unknown>): { invite?: boolean } =>
    s.invite === true || s.invite === 1 || s.invite === "1" ? { invite: true } : {},
  head: () => ({ meta: [{ title: "Members · Settings · Clyra" }] }),
  component: MembersPage,
});
