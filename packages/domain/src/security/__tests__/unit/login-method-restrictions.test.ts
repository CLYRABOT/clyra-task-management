import { describe, expect, it } from "vitest";
import { loginMethodAllowed, loginMethodOf, readWorkspaceSecurity } from "../../index.ts";

const googleOnly = readWorkspaceSecurity({ allowedLoginMethods: ["google"] });

describe("Workspace login restrictions", () => {
  it("allows every login method in a workspace that set no restriction", () => {
    const open = readWorkspaceSecurity(undefined);
    expect(open).toEqual({ allowedLoginMethods: null, adminsBypassLoginRestriction: true });
    expect(loginMethodAllowed(open, "member", null)).toBe(true);
  });

  it("lets a member in who signed in with an allowed method", () => {
    expect(loginMethodAllowed(googleOnly, "member", "google")).toBe(true);
  });

  it("refuses a member who signed in another way", () => {
    expect(loginMethodAllowed(googleOnly, "member", "password")).toBe(false);
  });

  it("refuses a member whose sign-in method is unknown", () => {
    expect(loginMethodAllowed(googleOnly, "member", null)).toBe(false);
  });

  it("never locks out the workspace owner", () => {
    expect(loginMethodAllowed(googleOnly, "owner", "password")).toBe(true);
  });

  it("never locks out a directly invited guest", () => {
    expect(loginMethodAllowed(googleOnly, "guest", "password")).toBe(true);
  });

  it("lets admins bypass the restriction by default", () => {
    expect(loginMethodAllowed(googleOnly, "admin", "password")).toBe(true);
  });

  it("holds admins to the restriction when the bypass is turned off", () => {
    const strict = { ...googleOnly, adminsBypassLoginRestriction: false };
    expect(loginMethodAllowed(strict, "admin", "password")).toBe(false);
  });

  it("treats a corrupt stored restriction (no methods at all) as no restriction", () => {
    expect(readWorkspaceSecurity({ allowedLoginMethods: [] }).allowedLoginMethods).toBe(null);
  });
});

describe("Login method of a session", () => {
  it.each([
    ["password", "password"],
    ["email_code", "email"],
    ["google", "google"],
    ["oidc", "oidc"],
    ["saml", "saml"],
  ])("counts a session signed in with %s as the %s login method", (recorded, method) => {
    expect(loginMethodOf(recorded)).toBe(method);
  });

  it("knows no login method for an unrecognised or missing sign-in record", () => {
    expect(loginMethodOf("something-else")).toBe(null);
    expect(loginMethodOf(null)).toBe(null);
  });
});
