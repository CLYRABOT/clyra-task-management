import { describe, expect, it } from "vitest";
import { keyMayCall } from "../../index.ts";

const WS = "0190a000-0000-7000-8000-000000000001";
/** An API key for workspace WS with `scope`, valid for every team. */
const aKey = (scope: "read" | "write" | "admin") => ({
  id: "k",
  workspaceId: WS,
  scope,
  teamIds: null,
});
const readKey = aKey("read");
const writeKey = aKey("write");
const adminKey = aKey("admin");

describe("API keys: one workspace", () => {
  it("lets a key call its own workspace", () => {
    expect(keyMayCall(writeKey, "GET", `/api/v1/workspaces/${WS}/search`)).toBe(true);
  });

  it("refuses an admin key on another workspace", () => {
    expect(keyMayCall(adminKey, "GET", "/api/v1/workspaces/other/search")).toBe(false);
  });

  it("refuses an admin key on workspace routes outside its workspace", () => {
    expect(keyMayCall(adminKey, "GET", "/api/v1/workspaces/check-url")).toBe(false);
  });

  it("refuses an admin key creating a workspace", () => {
    expect(keyMayCall(adminKey, "POST", "/api/v1/workspaces")).toBe(false);
  });
});

describe("API keys: read and write scopes", () => {
  it("lets a read key read", () => {
    expect(keyMayCall(readKey, "GET", `/api/v1/workspaces/${WS}/members`)).toBe(true);
  });

  it("refuses a read key that tries to write", () => {
    expect(keyMayCall(readKey, "POST", `/api/v1/workspaces/${WS}/teams`)).toBe(false);
  });

  it("lets a write key write", () => {
    expect(keyMayCall(writeKey, "POST", `/api/v1/workspaces/${WS}/teams`)).toBe(true);
  });

  it("refuses an upload with a read key", () => {
    expect(keyMayCall(readKey, "POST", "/api/v1/uploads")).toBe(false);
  });

  it("allows an upload with a write key", () => {
    expect(keyMayCall(writeKey, "POST", "/api/v1/uploads")).toBe(true);
  });
});

describe("API keys: never keys or the account", () => {
  it("refuses even an admin key listing API keys", () => {
    expect(keyMayCall(adminKey, "GET", `/api/v1/workspaces/${WS}/api-keys`)).toBe(false);
  });

  it("refuses even an admin key creating an API key", () => {
    expect(keyMayCall(adminKey, "POST", `/api/v1/workspaces/${WS}/api-keys`)).toBe(false);
  });

  it("refuses even an admin key reading the account's sessions", () => {
    expect(keyMayCall(adminKey, "GET", "/api/v1/me/sessions")).toBe(false);
  });

  it("refuses even an admin key changing the profile", () => {
    expect(keyMayCall(adminKey, "PATCH", "/api/v1/me/profile")).toBe(false);
  });

  it("lets a read key ask who it acts for", () => {
    expect(keyMayCall(readKey, "GET", "/api/v1/me")).toBe(true);
  });
});
