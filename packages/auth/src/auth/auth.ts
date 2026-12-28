import { passkey } from "@better-auth/passkey";
import { recordAuthEvent } from "@clyra/commands";
import { type Database, schema } from "@clyra/db";
import { generateUsername, loginMethodOf, newId } from "@clyra/domain";
import {
  changeEmailConfirmEmail,
  changeEmailVerifyEmail,
  type Mailer,
  resetPasswordEmail,
  signInCodeEmail,
  verifyEmail,
} from "@clyra/email";
import { type BetterAuthOptions, betterAuth } from "better-auth";
import { drizzleAdapter } from "better-auth/adapters/drizzle";
import { APIError, createAuthMiddleware } from "better-auth/api";
import { emailOTP } from "better-auth/plugins";
import { and, count, eq, gt, like, sql } from "drizzle-orm";
import { requestPath } from "./path.ts";
import { inSsoDomains, type SsoOptions, ssoGuard, ssoMethodOf, ssoPlugin } from "./sso.ts";

export type AuthOptions = {
  db: Database;
  /** Public URL of the app, e.g. https://clyra.example.com */
  baseUrl: string;
  secret: string;
  mailer: Mailer;
  google?: { clientId: string; clientSecret: string } | undefined;
  /** Company sign-in through OpenID Connect and/or SAML. */
  sso?: SsoOptions | undefined;
  /** Block password sign-in until the email is verified. */
  requireEmailVerification?: boolean;
  /** invite-only: after the first user, only emails with a pending invitation can sign up. */
  signup?: "open" | "invite-only";
  /** Per-IP throttling of auth endpoints. */
  rateLimit?: boolean;
  /** Redis-backed cache for session lookups and rate-limit counters, shared by all servers. */
  secondaryStorage?: BetterAuthOptions["secondaryStorage"];
};

/** Authentication only ("who is this"). Authorization lives in the command layer (ADR-0005). */
export function createAuth(opts: AuthOptions) {
  const { db, mailer } = opts;

  // Email delivery must never fail the request, and its timing must not reveal whether an
  // account exists, so send in the background.
  const sendLater = (p: Promise<void>) => {
    p.catch((err) => console.error("email delivery failed", err));
  };

  return betterAuth({
    baseURL: opts.baseUrl,
    basePath: "/api/auth",
    secret: opts.secret,
    trustedOrigins: [
      new URL(opts.baseUrl).origin,
      // Lets the server reach an identity provider on a private network.
      ...(opts.sso?.oidc ? [new URL(opts.sso.oidc.issuer).origin] : []),
    ],
    telemetry: { enabled: false },
    ...(opts.secondaryStorage && {
      secondaryStorage: opts.secondaryStorage,
      // Postgres stays the source of truth: losing Redis loses no reset or verification link.
      verification: { storeInDatabase: true },
    }),
    database: drizzleAdapter(db, {
      provider: "pg",
      schema: {
        user: schema.user,
        session: schema.session,
        account: schema.account,
        verification: schema.verification,
        passkey: schema.passkey,
      },
    }),
    advanced: {
      database: { generateId: () => newId() },
    },
    emailAndPassword: {
      enabled: true,
      minPasswordLength: 8,
      maxPasswordLength: 128,
      autoSignIn: !opts.requireEmailVerification,
      requireEmailVerification: Boolean(opts.requireEmailVerification),
      resetPasswordTokenExpiresIn: 60 * 60, // 1 hour
      revokeSessionsOnPasswordReset: true,
      sendResetPassword: async ({ user, url }) => {
        sendLater(mailer.send(resetPasswordEmail(user.email, url)));
      },
    },
    emailVerification: {
      sendOnSignUp: true,
      sendOnSignIn: Boolean(opts.requireEmailVerification),
      autoSignInAfterVerification: true,
      expiresIn: 60 * 60 * 24, // 24 hours
      sendVerificationEmail: async ({ user, url }) => {
        // A verified account getting this mail is changing its address: this is step 2 (P4).
        sendLater(
          mailer.send(
            user.emailVerified
              ? changeEmailVerifyEmail(user.email, url)
              : verifyEmail(user.email, url),
          ),
        );
      },
    },
    account: {
      accountLinking: {
        enabled: true,
        // Google verifies email ownership, so a Google sign-in may attach to an existing
        // account with the same email, but only if that account's email is verified too
        // (Better Auth's pre-registration takeover guard).
        trustedProviders: ["google"],
      },
    },
    plugins: [
      // WebAuthn sign-in (A2). The relying party is the app's own host.
      passkey({
        rpID: new URL(opts.baseUrl).hostname,
        rpName: "Clyra",
        origin: new URL(opts.baseUrl).origin,
      }),
      // "Continue with email" without a password: one email holds a code and a link that
      // carries it to /login/code. Hashed at rest, single use, 10 minutes (A3).
      emailOTP({
        otpLength: 6,
        expiresIn: 10 * 60,
        allowedAttempts: 5,
        storeOTP: "hashed",
        sendVerificationOTP: async ({ email, otp, type }) => {
          if (type !== "sign-in") return;
          const url = new URL("/login/code", opts.baseUrl);
          url.searchParams.set("email", email);
          url.searchParams.set("code", otp);
          sendLater(mailer.send(signInCodeEmail(email, otp, url.toString())));
        },
      }),
      ...(opts.sso ? [ssoPlugin(opts.sso, opts.baseUrl)] : []),
    ],
    hooks: {
      before: createAuthMiddleware(async (ctx) => {
        if (opts.sso) ssoGuard(opts.sso, { ...ctx, path: requestPath(ctx) ?? "" });
      }),
      // Passkey changes reach the audit log through the same one command as sign-ins (ADR-0012).
      after: createAuthMiddleware(async (ctx) => {
        const type =
          ctx.path === "/passkey/verify-registration"
            ? "passkey.added"
            : ctx.path === "/passkey/delete-passkey"
              ? "passkey.removed"
              : null;
        const returned = ctx.context.returned;
        const userId = ctx.context.session?.user.id;
        if (!type || !userId || !returned || returned instanceof APIError) return;
        const id =
          type === "passkey.added"
            ? (returned as { id?: string }).id
            : (ctx.body as { id?: string })?.id;
        await recordAuthEvent(db, {
          userId,
          type,
          request: {
            ip: ctx.headers?.get("x-forwarded-for")?.split(",")[0]?.trim() ?? null,
            userAgent: ctx.headers?.get("user-agent") ?? null,
          },
          metadata: { passkeyId: id ?? null },
        }).catch((err) => console.error("audit passkey change failed", err));
      }),
    },
    // Send OAuth/verification errors to our sign-in page instead of Better Auth's default page.
    onAPIError: { errorURL: new URL("/login", opts.baseUrl).toString() },
    socialProviders: opts.google
      ? { google: { clientId: opts.google.clientId, clientSecret: opts.google.clientSecret } }
      : {},
    rateLimit: {
      enabled: opts.rateLimit ?? true,
      // Shared counters across servers when Redis is there; per-process memory otherwise.
      storage: opts.secondaryStorage ? "secondary-storage" : "memory",
      window: 60,
      max: 100,
      customRules: {
        "/sign-in/email": { window: 60, max: 10 },
        "/sign-up/email": { window: 60, max: 5 },
        "/request-password-reset": { window: 60, max: 3 },
        "/send-verification-email": { window: 60, max: 3 },
        "/email-otp/send-verification-otp": { window: 60, max: 3 },
        "/sign-in/email-otp": { window: 60, max: 10 },
      },
    },
    user: {
      // Both addresses must approve: the current one first, then the new one (P4). An existing
      // address gets no mail, and the API doesn't say so, so emails can't be probed.
      changeEmail: {
        enabled: true,
        sendChangeEmailConfirmation: async ({ user, newEmail, url }) => {
          sendLater(mailer.send(changeEmailConfirmEmail(user.email, newEmail, url)));
        },
      },
      additionalFields: {
        profileCompletedAt: { type: "date", required: false, input: false },
        username: { type: "string", required: false, input: false },
        productUpdates: { type: "boolean", required: false, defaultValue: false, input: false },
      },
    },
    session: {
      expiresIn: 60 * 60 * 24 * 30, // 30 days
      updateAge: 60 * 60 * 24, // refresh daily
      // With Redis, sessions are cached there but still written to Postgres, so losing Redis
      // signs nobody out (lookups fall back to the database).
      storeSessionInDatabase: true,
      additionalFields: {
        loginMethod: { type: "string", required: false, input: false },
      },
    },
    databaseHooks: {
      // Sign-in and sign-out reach the audit log through one command (ADR-0012).
      session: {
        create: {
          // Workspaces may restrict how members sign in (W2), so remember how this session did.
          before: async (session, context) => ({
            data: { ...session, loginMethod: loginMethodOf(authMethodOf(requestPath(context))) },
          }),
          after: async (session, context) => {
            await recordAuthEvent(db, {
              userId: session.userId,
              type: "user.login",
              request: {
                ip: session.ipAddress ?? null,
                userAgent: session.userAgent ?? null,
                authMethod: authMethodOf(requestPath(context)),
              },
            }).catch((err) => console.error("audit login failed", err));
          },
        },
        delete: {
          after: async (session, context) => {
            // Revocations are recorded by the sessions API; expiry cleanup isn't an event.
            if (context?.path !== "/sign-out") return;
            await recordAuthEvent(db, {
              userId: session.userId,
              type: "user.logout",
              request: { ip: session.ipAddress ?? null, userAgent: session.userAgent ?? null },
            }).catch((err) => console.error("audit logout failed", err));
          },
        },
      },
      user: {
        update: {
          after: async (user, context) => {
            if (context?.path !== "/verify-email") return;
            const change = changeEmailToken(context.query?.token);
            if (!change) return;
            await recordAuthEvent(db, {
              userId: user.id,
              type: "user.email_changed",
              metadata: { from: change.email, to: change.updateTo },
            }).catch((err) => console.error("audit email change failed", err));
          },
        },
        create: {
          before: async (user, context) => {
            const viaSso = ssoMethodOf(requestPath(context)) !== null;
            if (viaSso && !inSsoDomains(user.email, opts.sso?.domains ?? [])) {
              throw new APIError("FORBIDDEN", {
                code: "SSO_DOMAIN_NOT_ALLOWED",
                message: "Your email address isn't in a domain this server accepts for SSO.",
              });
            }
            if (opts.signup === "invite-only" && !(await maySignUp(db, user.email))) {
              throw new APIError("FORBIDDEN", {
                code: "SIGNUP_INVITE_ONLY",
                message: "Sign-up is by invitation only. Ask a workspace admin to invite you.",
              });
            }
            const email = user.email.toLowerCase();
            const username = await freeUsername(db, user.name, email);
            // The operator vouches for these domains, so there is nothing left to confirm by email.
            const verified = viaSso ? { emailVerified: true } : {};
            return { data: { ...user, ...verified, email, username } };
          },
          // Every user is also a principal, so agents can join the same tables later.
          after: async (created) => {
            await db
              .insert(schema.principal)
              .values({ id: created.id, kind: "user" })
              .onConflictDoNothing();
          },
        },
      },
    },
  });
}

/**
 * A free username for a new account. Reads the taken names that share the base in one query; a
 * race with a concurrent sign-up ends in a unique violation, and the user can simply retry.
 */
async function freeUsername(db: Database, name: string | null | undefined, email: string) {
  const base = generateUsername(name, email, () => false);
  const rows = await db
    .select({ username: schema.user.username })
    .from(schema.user)
    // Numbered candidates may shorten a long base, so match on a prefix that leaves room.
    .where(like(schema.user.username, `${escapeLike(base.slice(0, 28))}%`));
  const taken = new Set(rows.map((r) => r.username));
  return generateUsername(name, email, (c) => taken.has(c));
}

/** How a session was started, from the auth endpoint that created it. */
export function authMethodOf(path: string | undefined): string | null {
  if (!path) return null;
  const sso = ssoMethodOf(path);
  if (sso) return sso;
  // Before the password check: "/sign-in/email-otp" also starts with "/sign-in/email".
  if (path.includes("email-otp")) return "email_code";
  if (path === "/sign-in/email" || path === "/sign-up/email") return "password";
  if (path.startsWith("/callback/")) return path.slice("/callback/".length) || "oauth";
  if (path.includes("passkey")) return "passkey";
  if (path.startsWith("/verify-email")) return "email_link";
  if (path.startsWith("/reset-password")) return "password_reset";
  return path.replace(/^\//, "") || null;
}

/**
 * The payload of a change-email verification link. Better Auth has verified the token by the time
 * the user row is updated, so reading it here is safe.
 */
function changeEmailToken(token: unknown): { email: string; updateTo: string } | null {
  if (typeof token !== "string") return null;
  try {
    const payload = JSON.parse(Buffer.from(token.split(".")[1] ?? "", "base64url").toString());
    // Verified accounts confirm on both addresses ("change-email-verification" is the last
    // step); unverified ones only on the new one (no request type).
    const last = payload.requestType === "change-email-verification" || !payload.requestType;
    return last && payload.updateTo ? { email: payload.email, updateTo: payload.updateTo } : null;
  } catch {
    return null;
  }
}

const escapeLike = (s: string) => s.replace(/[\\%_]/g, (m) => `\\${m}`);

/** Invite-only installs: the very first user (the admin), or anyone with a live invitation. */
async function maySignUp(db: Database, email: string): Promise<boolean> {
  const [users] = await db.select({ n: count() }).from(schema.user);
  if ((users?.n ?? 0) === 0) return true;
  const [inv] = await db
    .select({ id: schema.invitation.id })
    .from(schema.invitation)
    .where(
      and(
        sql`lower(${schema.invitation.email}) = ${email.toLowerCase()}`,
        eq(schema.invitation.status, "pending"),
        gt(schema.invitation.expiresAt, new Date()),
      ),
    )
    .limit(1);
  return Boolean(inv);
}

export type Auth = ReturnType<typeof createAuth>;
export type Session = Auth["$Infer"]["Session"];
