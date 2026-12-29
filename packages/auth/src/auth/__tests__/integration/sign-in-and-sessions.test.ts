import { createDb, runMigrations, schema } from "@clyra/db";
import { memoryMailer } from "@clyra/email";
import { eq, inArray } from "drizzle-orm";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { createAuth } from "../../index.ts";

const url = process.env.DATABASE_URL ?? "";

describe.skipIf(!url)("Auth: signing in and sessions", () => {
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

  /** Signs up with a password; returns the new account. */
  async function signUp(name: string, email: string) {
    const res = await auth.api.signUpEmail({
      body: { name, email, password: "correct-horse-battery" },
    });
    created.push(res.user.id);
    return { id: res.user.id, username: (res.user as unknown as { username: string }).username };
  }
  const loginMethodsOf = async (userId: string) =>
    (
      await db
        .select({ loginMethod: schema.session.loginMethod })
        .from(schema.session)
        .where(eq(schema.session.userId, userId))
    ).map((s) => s.loginMethod);

  /** Asks for a sign-in code by email; returns the code and the email it came in. */
  async function anEmailedCode(email: string) {
    await auth.api.sendVerificationOTP({ body: { email, type: "sign-in" } });
    await new Promise((r) => setTimeout(r, 50));
    const mail = mailer.sent.findLast((m) => m.to === email);
    return { code: mail?.subject.match(/(\d{6})$/)?.[1] ?? "", mail };
  }

  it("records a password sign-up's session as signed in with a password", async () => {
    const lou = await signUp("Lou", `lou.${tag}@example.com`);
    expect(await loginMethodsOf(lou.id)).toEqual(["password"]);
  });

  describe("emailed codes", () => {
    it("emails a link that fills the code in", async () => {
      const email = `link.${tag}@example.com`;
      const { code, mail } = await anEmailedCode(email);
      expect(mail?.text).toContain(`/login/code?email=${encodeURIComponent(email)}&code=${code}`);
    });

    it("signs in with the code and records it as an email sign-in", async () => {
      const email = `otp.${tag}@example.com`;
      const { code } = await anEmailedCode(email);
      const res = await auth.api.signInEmailOTP({ body: { email, otp: code } });
      created.push(res.user.id);
      expect(await loginMethodsOf(res.user.id)).toEqual(["email"]);
    });

    it("accepts each code only once", async () => {
      const email = `once.${tag}@example.com`;
      const { code } = await anEmailedCode(email);
      const res = await auth.api.signInEmailOTP({ body: { email, otp: code } });
      created.push(res.user.id);
      await expect(auth.api.signInEmailOTP({ body: { email, otp: code } })).rejects.toThrow();
    });
  });

  it("gives each new account a unique username made from its name", async () => {
    const name = `Zed ${tag}`;
    const first = await signUp(name, `zed1.${tag}@example.com`);
    const second = await signUp(name, `zed2.${tag}@example.com`);
    expect(first.username).toBe(`zed.${tag}`);
    expect(second.username).toBe(`zed.${tag}2`);
  });

  it("keeps a session through 30 days of inactivity, refreshing it daily", () => {
    expect(auth.options.session?.expiresIn).toBe(60 * 60 * 24 * 30);
    expect(auth.options.session?.updateAge).toBe(60 * 60 * 24);
  });
});
