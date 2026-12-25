import { describe, expect, it } from "vitest";
import { loadEnv } from "../index.ts";

const valid = {
  CLYRA_SECRET_KEY: "x".repeat(32),
  DATABASE_URL: "postgres://u:p@localhost:5432/db",
};

describe("loadEnv", () => {
  it("applies defaults", () => {
    const env = loadEnv(valid);
    expect(env.CLYRA_PORT).toBe(3000);
    expect(env.CLYRA_ROLE).toBe("all");
    expect(env.NODE_ENV).toBe("development");
  });

  it("coerces the port", () => {
    expect(loadEnv({ ...valid, CLYRA_PORT: "8080" }).CLYRA_PORT).toBe(8080);
  });

  it("lists every problem in one error", () => {
    expect(() => loadEnv({ CLYRA_ROLE: "nope" })).toThrowError(
      /CLYRA_ROLE[\s\S]*CLYRA_SECRET_KEY[\s\S]*DATABASE_URL/,
    );
  });
});
