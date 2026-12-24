import { createFileRoute } from "@tanstack/react-router";
import { MembersPage } from "#/features/settings/index.ts";

export const Route = createFileRoute("/$workspace/settings/members")({
  head: () => ({ meta: [{ title: "Members · Settings · Clyra" }] }),
  component: MembersPage,
});
