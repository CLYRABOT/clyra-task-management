import { describe, expect, it } from "vitest";
import { inSsoDomains } from "../../sso.ts";

const inAcme = (email: string) => inSsoDomains(email, ["acme.com"]);

describe("SSO: which emails belong to the listed domains", () => {
  it("accepts an address in a listed domain", () => {
    expect(inAcme("ann@acme.com")).toBe(true);
  });

  it("accepts its subdomains, in any letter case", () => {
    expect(inAcme("Ann@EU.Acme.com")).toBe(true);
  });

  it("refuses domains that only look like a listed one", () => {
    expect(inAcme("ann@notacme.com")).toBe(false);
    expect(inAcme("ann@acme.com.evil.io")).toBe(false);
    expect(inAcme("ann@acme.com@evil.io")).toBe(false);
  });

  it("refuses something that isn't an email address", () => {
    expect(inAcme("ann")).toBe(false);
  });
});
