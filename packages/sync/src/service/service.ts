import { CommandError, loadActor, type Who } from "@clyra/commands";
import type { Database } from "@clyra/db";
import { Hono } from "hono";
import { z } from "zod";
import { batch, bootstrap } from "../bootstrap/index.ts";
import { createSyncHub } from "../hub/index.ts";
import { mutate, mutateRequestSchema } from "../mutate/index.ts";
import { actorOf, identityOf } from "../shared/identity.ts";
import type { Identity, Log } from "../types/index.ts";

type Vars = { principalId: string; actor: Who };

const STATUS = {
  validation: 400,
  forbidden: 403,
  not_found: 404,
  conflict: 409,
  login_method_not_allowed: 403,
} as const;

/**
 * The sync service (design §5): HTTP routes for bootstrap, lazy batches and mutations, plus a
 * WebSocket hub for live deltas. Attach the hub to the HTTP server after `serve()`.
 */
export function createSyncService(deps: {
  db: Database;
  databaseUrl: string;
  allowedOrigins: string[];
  authenticate: (headers: Headers) => Promise<Identity>;
  log: Log;
}) {
  const { db } = deps;
  const hub = createSyncHub(deps);
  const routes = new Hono<{ Variables: Vars }>();

  routes.onError((err, c) => {
    if (err instanceof CommandError)
      return c.json(
        { error: { code: err.code, message: err.message, field: err.field } },
        STATUS[err.code],
      );
    deps.log.error({ err }, "sync request failed");
    return c.json({ error: { code: "internal", message: "Something went wrong" } }, 500);
  });

  routes.use("/sync/*", async (c, next) => {
    const who = identityOf(await deps.authenticate(c.req.raw.headers));
    if (!who) return c.json({ error: { code: "unauthorized", message: "Sign in required" } }, 401);
    c.set("principalId", who.principalId);
    c.set("actor", actorOf(who));
    await next();
  });

  const uuid = z.uuid();
  // A malformed id is the client's mistake: a 400 naming the field, as the Rust server answers.
  const id = (raw: string | undefined, field: string) => {
    const parsed = uuid.safeParse(raw);
    if (!parsed.success) throw new CommandError("validation", `Invalid ${field}`, field);
    return parsed.data;
  };

  // NDJSON: one model per line, the meta line (cursor, groups, schema version) last.
  routes.get("/sync/bootstrap", async (c) => {
    const workspaceId = id(c.req.query("workspaceId"), "workspaceId");
    const teamsParam = c.req.query("teams");
    const teams =
      teamsParam === undefined
        ? undefined
        : teamsParam.split(",").filter((t) => uuid.safeParse(t).success);
    const lines = await bootstrap(db, workspaceId, c.get("actor"), { teams });
    c.header("content-type", "application/x-ndjson; charset=utf-8");
    c.header("cache-control", "no-store");
    return c.body(`${lines.map((l) => JSON.stringify(l)).join("\n")}\n`);
  });

  routes.get("/sync/batch", async (c) => {
    const workspaceId = id(c.req.query("workspaceId"), "workspaceId");
    const actor = await loadActor(db, workspaceId, c.get("actor"));
    const model = c.req.query("model");
    const lines =
      model === "issue_history"
        ? await batch(db, actor, { model, issueId: id(c.req.query("issueId"), "issueId") })
        : model === "project_history"
          ? await batch(db, actor, { model, projectId: id(c.req.query("projectId"), "projectId") })
          : model === "closed_issues"
            ? await batch(db, actor, { model, teamId: id(c.req.query("teamId"), "teamId") })
            : [];
    c.header("cache-control", "no-store");
    return c.json({ lines });
  });

  routes.post("/sync/mutate", async (c) => {
    const parsed = mutateRequestSchema.safeParse(await c.req.json().catch(() => null));
    if (!parsed.success)
      return c.json({ error: { code: "validation", message: "Malformed mutation request" } }, 400);
    const { workspaceId, transactions } = parsed.data;
    const results = await mutate(
      db,
      c.get("actor"),
      workspaceId,
      transactions as Parameters<typeof mutate>[3],
    );
    return c.json({ results });
  });

  return { routes, hub };
}
