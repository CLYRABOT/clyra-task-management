import { describe, expect, it } from "vitest";
import { inSsoDomains } from "../../sso.ts";

describe("SSO domains", () => {
  it("accepts listed domains and their subdomains, and nothing that only looks like them", () => {
    const at = (email: string) => inSsoDomains(email, ["acme.com"]);
    expect(at("ann@acme.com")).toBe(true);
    expect(at("Ann@EU.Acme.com")).toBe(true);
    expect(at("ann@notacme.com")).toBe(false);
    expect(at("ann@acme.com.evil.io")).toBe(false);
    expect(at("ann@acme.com@evil.io")).toBe(false);
    expect(at("ann")).toBe(false);
  });
});
