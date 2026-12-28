import { createDb, runMigrations, schema } from "@clyra/db";
import { memoryMailer } from "@clyra/email";
import { eq, inArray } from "drizzle-orm";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { authMethodOf, createAuth } from "../index.ts";
import { requestPath } from "../path.ts";

const url = process.env.DATABASE_URL ?? "";

describe("auth method of a request", () => {
  it("names the provider, which hooks only get as a route parameter", () => {
    const of = (path: string, params?: unknown) => authMethodOf(requestPath({ path, params }));
    expect(of("/callback/:id", { id: "google" })).toBe("google");
    expect(of("/sso/callback/:providerId", { providerId: "oidc" })).toBe("oidc");
    expect(of("/sso/saml2/sp/acs/:providerId", { providerId: "saml" })).toBe("saml");
    expect(of("/sign-in/email")).toBe("password");
  });
});

describe.skipIf(!url)("auth", () => {
  const { db, pool } = createDb(url || "postgres://unused");
  const tag = `${Date.now()}${Math.floor(Math.random() * 1e4)}`;
  const mailer = memoryMailer();
  const auth = createAuth({
    db,
    baseUrl: "http://localhost:3000",
    secret: "test-secret-test-secret-test-secret-123",
    mailer,
    rateLimit: false,
  });
  const created: string[] = [];

  beforeAll(async () => {
    await runMigrations(url);
  });

  afterAll(async () => {
    if (created.length) await db.delete(schema.user).where(inArray(schema.user.id, created));
    await pool.end();
  });

  async function signUp(name: string, email: string) {
    const res = await auth.api.signUpEmail({
      body: { name, email, password: "correct-horse-battery" },
    });
    created.push(res.user.id);
    return (res.user as unknown as { username: string }).username;
  }

  it("records how a session signed in", async () => {
    await signUp("Lou", `lou.${tag}@example.com`);
    const [row] = await db
      .select({ loginMethod: schema.session.loginMethod })
      .from(schema.session)
      .where(eq(schema.session.userId, created.at(-1) ?? ""));
    expect(row?.loginMethod).toBe("password");
  });

  it("signs in with an emailed code, once, and records the method", async () => {
    const email = `otp.${tag}@example.com`;
    await auth.api.sendVerificationOTP({ body: { email, type: "sign-in" } });
    await new Promise((r) => setTimeout(r, 50));
    const mail = mailer.sent.findLast((m) => m.to === email);
    const code = mail?.subject.match(/(\d{6})$/)?.[1] ?? "";
    expect(mail?.text).toContain(`/login/code?email=${encodeURIComponent(email)}&code=${code}`);
    const res = await auth.api.signInEmailOTP({ body: { email, otp: code } });
    created.push(res.user.id);
    const [row] = await db
      .select({ loginMethod: schema.session.loginMethod })
      .from(schema.session)
      .where(eq(schema.session.userId, res.user.id));
    expect(row?.loginMethod).toBe("email");
    await expect(auth.api.signInEmailOTP({ body: { email, otp: code } })).rejects.toThrow();
  });

  it("gives each new account a unique username from its name", async () => {
    const name = `Zed ${tag}`;
    const first = await signUp(name, `zed1.${tag}@example.com`);
    const second = await signUp(name, `zed2.${tag}@example.com`);
    expect(first).toBe(`zed.${tag}`);
    expect(second).toBe(`zed.${tag}2`);
  });

  it("keeps sessions for 30 days of inactivity, refreshed daily", () => {
    expect(auth.options.session?.expiresIn).toBe(60 * 60 * 24 * 30);
    expect(auth.options.session?.updateAge).toBe(60 * 60 * 24);
  });
});
