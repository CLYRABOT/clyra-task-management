/** The right pane: the issue, project, initiative or document a row is about, as its page shows it. */
import { issueIdentifier } from "@clyra/domain";
import { DocumentPage } from "#/features/documents/index.ts";
import { InitiativePage } from "#/features/initiatives/index.ts";
import { IssuePage, useIssue, useTeams } from "#/features/issues/index.ts";
import { ProjectPage } from "#/features/projects/index.ts";
import { useCurrentWorkspace } from "#/shared/lib/use-workspace.ts";
import type { InboxSubject } from "../model/rows.ts";

function IssueDetail({ issueId }: { issueId: string }) {
  const workspace = useCurrentWorkspace();
  const issue = useIssue(issueId);
  const team = useTeams(workspace.id).find((t) => t.id === issue?.teamId);
  if (!issue || !team) return null;
  return <IssuePage identifier={issueIdentifier(team.key, issue.number)} />;
}

export function InboxDetail({ subject }: { subject: InboxSubject }) {
  switch (subject.kind) {
    case "issue":
      return <IssueDetail key={subject.id} issueId={subject.id} />;
    case "project":
      return <ProjectPage key={subject.id} projectId={subject.id} tab="overview" />;
    case "initiative":
      return <InitiativePage key={subject.id} initiativeId={subject.id} />;
    case "document":
      // The page finds a document by the id's short tail, as its URL does.
      return <DocumentPage key={subject.id} slugId={subject.id.replace(/-/g, "").slice(-12)} />;
  }
}
