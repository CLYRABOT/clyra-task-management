import { describe, expect, it } from "vitest";
import { loginMethodAllowed, loginMethodOf, readWorkspaceSecurity } from "../../security.ts";

describe("workspace security", () => {
  const restricted = readWorkspaceSecurity({ allowedLoginMethods: ["google"] });

  it("defaults to everything allowed", () => {
    const open = readWorkspaceSecurity(undefined);
    expect(open).toEqual({ allowedLoginMethods: null, adminsBypassLoginRestriction: true });
    expect(loginMethodAllowed(open, "member", null)).toBe(true);
  });

  it("refuses members signed in another way, or an unknown way", () => {
    expect(loginMethodAllowed(restricted, "member", "google")).toBe(true);
    expect(loginMethodAllowed(restricted, "member", "password")).toBe(false);
    expect(loginMethodAllowed(restricted, "member", null)).toBe(false);
  });

  it("never locks out owners or directly invited guests; admins per the toggle", () => {
    expect(loginMethodAllowed(restricted, "owner", "password")).toBe(true);
    expect(loginMethodAllowed(restricted, "guest", "password")).toBe(true);
    expect(loginMethodAllowed(restricted, "admin", "password")).toBe(true);
    const strict = { ...restricted, adminsBypassLoginRestriction: false };
    expect(loginMethodAllowed(strict, "admin", "password")).toBe(false);
  });

  it("maps recorded auth methods to login methods", () => {
    expect(loginMethodOf("password")).toBe("password");
    expect(loginMethodOf("email_code")).toBe("email");
    expect(loginMethodOf("google")).toBe("google");
    expect(loginMethodOf("oidc")).toBe("oidc");
    expect(loginMethodOf("saml")).toBe("saml");
    expect(loginMethodOf("something-else")).toBe(null);
    expect(loginMethodOf(null)).toBe(null);
  });

  it("falls back to defaults for a corrupt stored value", () => {
    expect(readWorkspaceSecurity({ allowedLoginMethods: [] }).allowedLoginMethods).toBe(null);
  });
});
