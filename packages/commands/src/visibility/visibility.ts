/** Can the actor see the thing a favorite or subscription points at? */
import { schema } from "@clyra/db";
import type { FavoriteTarget, SubscriptionTarget } from "@clyra/domain";
import { and, eq, isNull } from "drizzle-orm";
import { requireDocument } from "../document-access/index.ts";
import { lockInitiative } from "../initiatives/index.ts";
import { lockProject } from "../projects/index.ts";
import type { Tx } from "../shared/context.ts";
import { CommandError } from "../shared/errors.ts";
import { type Actor, authorize, can } from "../shared/policy.ts";
import { canSeeView } from "../views/index.ts";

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
    case "view": {
      const [row] = await tx
        .select()
        .from(schema.view)
        .where(
          and(
            eq(schema.view.id, target.viewId),
            eq(schema.view.workspaceId, ws),
            isNull(schema.view.deletedAt),
          ),
        );
      if (!row || !canSeeView(actor, row)) throw notFound();
      return;
    }
  }
}
