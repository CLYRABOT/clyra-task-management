import { createFileRoute } from "@tanstack/react-router";
import { MyIssuesPage } from "#/features/issues/index.ts";

export const Route = createFileRoute("/$workspace/my-issues")({
  head: () => ({ meta: [{ title: "My issues · Clyra" }] }),
  component: MyIssuesPage,
});
