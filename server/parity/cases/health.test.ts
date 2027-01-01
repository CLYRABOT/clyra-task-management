import { describe, expect, it } from "vitest";
import { configured, get, json } from "../harness.ts";

const SECURITY_HEADERS = {
  "x-content-type-options": "nosniff",
  "x-frame-options": "SAMEORIGIN",
  "referrer-policy": "no-referrer",
  "cross-origin-resource-policy": "same-origin",
  "cross-origin-opener-policy": "same-origin",
  "strict-transport-security": "max-age=15552000; includeSubDomains",
  "x-xss-protection": "0",
};

describe.skipIf(!configured)("Health and the headers every answer carries", () => {
  it("says it is alive, with the version it runs", async () => {
    const answer = await get("/healthz");
    expect(answer.status).toBe(200);
    expect(answer.headers.get("content-type")).toBe("application/json");
    expect(json(answer)).toEqual({ status: "ok", version: expect.any(String) });
  });

  it("says it is ready while its database answers", async () => {
    const answer = await get("/readyz");
    expect(answer.status).toBe(200);
    expect(json(answer)).toEqual({ status: "ready" });
  });

  it("sends the security headers, and a request id, on answers and on refusals", async () => {
    for (const path of ["/healthz", "/sync/bootstrap?workspaceId=x"]) {
      const { headers } = await get(path);
      for (const [name, value] of Object.entries(SECURITY_HEADERS))
        expect(headers.get(name), `${name} on ${path}`).toBe(value);
      expect(headers.get("x-request-id"), path).toMatch(/^[0-9a-f-]{36}$/);
    }
  });
});
