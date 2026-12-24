import { createDb, runMigrations, schema } from "@clyra/db";
import { memoryMailer } from "@clyra/email";
import { eq, inArray } from "drizzle-orm";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { createAuth } from "./index.ts";

const url = process.env.DATABASE_URL ?? "";

describe.skipIf(!url)("auth", () => {
  const { db, pool } = createDb(url || "postgres://unused");
  const tag = `${Date.now()}${Math.floor(Math.random() * 1e4)}`;
  const auth = createAuth({
    db,
    baseUrl: "http://localhost:3000",
    secret: "test-secret-test-secret-test-secret-123",
    mailer: memoryMailer(),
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
