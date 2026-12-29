import { describe, expect, it } from "vitest";
import { authMethodOf } from "../../index.ts";
import { requestPath } from "../../path.ts";

// Hooks get the provider only as a route parameter, so the method is read from path and params.
const methodOf = (path: string, params?: unknown) => authMethodOf(requestPath({ path, params }));

describe("Sign-in method of a request", () => {
  it("names the social provider of an OAuth callback", () => {
    expect(methodOf("/callback/:id", { id: "google" })).toBe("google");
  });

  it("names the SSO provider of an OIDC callback", () => {
    expect(methodOf("/sso/callback/:providerId", { providerId: "oidc" })).toBe("oidc");
  });

  it("names the SSO provider of a SAML assertion", () => {
    expect(methodOf("/sso/saml2/sp/acs/:providerId", { providerId: "saml" })).toBe("saml");
  });

  it("calls an email and password sign-in a password sign-in", () => {
    expect(methodOf("/sign-in/email")).toBe("password");
  });
});
