import { describe, expect, it } from "vitest";
import { createApp } from "../../app.ts";

describe("health endpoints", () => {
  it("/healthz is always ok", async () => {
    const app = createApp({ version: "test", isReady: async () => false });
    const res = await app.request("/healthz");
    expect(res.status).toBe(200);
    expect(await res.json()).toEqual({ status: "ok", version: "test" });
  });

  it("/readyz reflects dependency state", async () => {
    const down = createApp({ version: "test", isReady: async () => false });
    expect((await down.request("/readyz")).status).toBe(503);
    const up = createApp({ version: "test", isReady: async () => true });
    expect((await up.request("/readyz")).status).toBe(200);
  });

  it("sets security headers and a request id", async () => {
    const app = createApp({ version: "test", isReady: async () => true });
    const res = await app.request("/healthz");
    expect(res.headers.get("x-content-type-options")).toBe("nosniff");
    expect(res.headers.get("x-request-id")).toBeTruthy();
  });
});
