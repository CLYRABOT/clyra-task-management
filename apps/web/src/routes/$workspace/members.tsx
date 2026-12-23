import { createFileRoute } from "@tanstack/react-router";
import { MembersPage } from "#/features/workspace/index.ts";

export const Route = createFileRoute("/$workspace/members")({
  head: () => ({ meta: [{ title: "Members · Clyra" }] }),
  component: MembersPage,
});
