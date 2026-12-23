import { Hono } from "hono";
import { requestId } from "hono/request-id";
import { secureHeaders } from "hono/secure-headers";

export interface AppDeps {
  /** Resolves true when every dependency needed to serve traffic is reachable. */
  isReady: () => Promise<boolean>;
  version: string;
}

export function createApp(deps: AppDeps) {
  const app = new Hono();

  app.use(requestId());
  app.use(secureHeaders());

  // Liveness: the process is up. Never touches dependencies.
  app.get("/healthz", (c) => c.json({ status: "ok", version: deps.version }));

  // Readiness: safe to route traffic here (DB reachable, migrations applied).
  app.get("/readyz", async (c) => {
    const ready = await deps.isReady();
    return c.json({ status: ready ? "ready" : "not_ready" }, ready ? 200 : 503);
  });

  return app;
}
