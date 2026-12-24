import { createFileRoute } from "@tanstack/react-router";
import { IssueLabelsPage } from "#/features/settings/index.ts";

export const Route = createFileRoute("/$workspace/settings/issue-labels")({
  head: () => ({ meta: [{ title: "Issue labels · Settings · Clyra" }] }),
  component: IssueLabelsPage,
});
