/** Can the actor see the thing a favorite or subscription points at? */
import { schema } from "@clyra/db";
import type { FavoriteTarget, SubscriptionTarget } from "@clyra/domain";
import { and, eq, isNull } from "drizzle-orm";
import type { Tx } from "./context.ts";
import { requireDocument } from "./documents-access.ts";
import { CommandError } from "./errors.ts";
import { lockInitiative } from "./initiatives.ts";
import { type Actor, authorize, can } from "./policy.ts";
import { lockProject } from "./projects.ts";

const notFound = () => new CommandError("not_found", "Not found");

/** Throws not_found unless the actor can see `target`. */
export async function assertVisible(
  tx: Tx,
  actor: Actor,
  target: FavoriteTarget | SubscriptionTarget,
) {
  const ws = actor.workspaceId;
  switch (target.kind) {
    case "issue": {
      const [row] = await tx
        .select({ teamId: schema.issue.teamId })
        .from(schema.issue)
        .where(
          and(
            eq(schema.issue.id, target.issueId),
            eq(schema.issue.workspaceId, ws),
            isNull(schema.issue.deletedAt),
          ),
        );
      if (!row || !can(actor, "issue.read", { teamId: row.teamId })) throw notFound();
      return;
    }
    case "project":
      await lockProject(tx, actor, target.projectId, "share");
      return;
    case "initiative":
      if (!can(actor, "initiative.read")) throw notFound();
      await lockInitiative(tx, ws, target.initiativeId, "share");
      return;
    case "cycle": {
      const [row] = await tx
        .select({ teamId: schema.cycle.teamId })
        .from(schema.cycle)
        .where(and(eq(schema.cycle.id, target.cycleId), eq(schema.cycle.workspaceId, ws)));
      if (!row || !can(actor, "issue.read", { teamId: row.teamId })) throw notFound();
      return;
    }
    case "team_issues":
      if (!actor.teamIds.has(target.teamId)) throw notFound();
      return;
    case "page":
      if (target.view === "initiatives") authorize(actor, "initiative.read");
      return;
    case "document":
      await requireDocument(tx, actor, target.documentId, "view");
      return;
  }
}
