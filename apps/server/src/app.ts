import type { Hono as HonoType } from "hono";
import { Hono } from "hono";
import { requestId } from "hono/request-id";
import { secureHeaders } from "hono/secure-headers";

export interface AppDeps {
  /** Resolves true when every dependency needed to serve traffic is reachable. */
  isReady: () => Promise<boolean>;
  version: string;
  /** Better Auth request handler, mounted at /api/auth/*. */
  authHandler?: (req: Request) => Promise<Response>;
  /** REST API routes (/api/v1/*, /uploads/*). */
  // biome-ignore lint/suspicious/noExplicitAny: accepts a Hono app with any env bindings
  api?: HonoType<any>;
  /** Sync routes (/sync/bootstrap, /sync/batch, /sync/mutate). The WebSocket attaches separately. */
  // biome-ignore lint/suspicious/noExplicitAny: accepts a Hono app with any env bindings
  sync?: HonoType<any>;
  /** Public flags the web app needs before sign-in. */
  publicConfig?: {
    googleAuth: boolean;
    /** Company sign-in buttons to show. */
    sso: { id: "oidc" | "saml"; name: string }[];
    signup: "open" | "invite-only";
    requireEmailVerification: boolean;
    /** False when the server emails invitations only (CLYRA_EMAILS). */
    accountEmails: boolean;
    /** False when admins hand out invitation links themselves (CLYRA_EMAILS=none). */
    inviteEmails: boolean;
  };
}

export function createApp(deps: AppDeps) {
  const app = new Hono();

  app.use(requestId());
  app.use(secureHeaders({ crossOriginResourcePolicy: "same-origin" }));

  // Liveness: the process is up. Never touches dependencies.
  app.get("/healthz", (c) => c.json({ status: "ok", version: deps.version }));

  // Readiness: safe to route traffic here (DB reachable, migrations applied).
  app.get("/readyz", async (c) => {
    const ready = await deps.isReady();
    return c.json({ status: ready ? "ready" : "not_ready" }, ready ? 200 : 503);
  });

  app.get("/api/config", (c) =>
    c.json({
      ...(deps.publicConfig ?? {
        googleAuth: false,
        sso: [],
        signup: "open",
        requireEmailVerification: false,
        accountEmails: true,
        inviteEmails: true,
      }),
      version: deps.version,
    }),
  );

  if (deps.authHandler) {
    const handler = deps.authHandler;
    app.on(["GET", "POST"], "/api/auth/*", (c) => handler(c.req.raw));
  }
  if (deps.api) app.route("/", deps.api);
  if (deps.sync) app.route("/", deps.sync);

  return app;
}
