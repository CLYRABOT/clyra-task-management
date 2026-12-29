import { describe, expect, it } from "vitest";
import { keyMayCall } from "../../api-key-access.ts";

const WS = "0190a000-0000-7000-8000-000000000001";
const grant = (scope: "read" | "write" | "admin") => ({
  id: "k",
  workspaceId: WS,
  scope,
  teamIds: null,
});

describe("keyMayCall", () => {
  it("holds a key to its workspace", () => {
    expect(keyMayCall(grant("write"), "GET", `/api/v1/workspaces/${WS}/search`)).toBe(true);
    expect(keyMayCall(grant("admin"), "GET", "/api/v1/workspaces/other/search")).toBe(false);
    expect(keyMayCall(grant("admin"), "GET", "/api/v1/workspaces/check-url")).toBe(false);
  });

  it("lets read keys only read", () => {
    expect(keyMayCall(grant("read"), "GET", `/api/v1/workspaces/${WS}/members`)).toBe(true);
    expect(keyMayCall(grant("read"), "POST", `/api/v1/workspaces/${WS}/teams`)).toBe(false);
    expect(keyMayCall(grant("write"), "POST", `/api/v1/workspaces/${WS}/teams`)).toBe(true);
  });

  it("never lets a key manage keys or the account", () => {
    expect(keyMayCall(grant("admin"), "GET", `/api/v1/workspaces/${WS}/api-keys`)).toBe(false);
    expect(keyMayCall(grant("admin"), "POST", `/api/v1/workspaces/${WS}/api-keys`)).toBe(false);
    expect(keyMayCall(grant("admin"), "GET", "/api/v1/me/sessions")).toBe(false);
    expect(keyMayCall(grant("admin"), "PATCH", "/api/v1/me/profile")).toBe(false);
    expect(keyMayCall(grant("admin"), "POST", "/api/v1/workspaces")).toBe(false);
    expect(keyMayCall(grant("read"), "GET", "/api/v1/me")).toBe(true);
    expect(keyMayCall(grant("read"), "POST", "/api/v1/uploads")).toBe(false);
    expect(keyMayCall(grant("write"), "POST", "/api/v1/uploads")).toBe(true);
  });
});
