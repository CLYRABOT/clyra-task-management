import { describe, expect, it } from "vitest";
import { authMethodOf } from "../../index.ts";
import { requestPath } from "../../path.ts";

describe("auth method of a request", () => {
  it("names the provider, which hooks only get as a route parameter", () => {
    const of = (path: string, params?: unknown) => authMethodOf(requestPath({ path, params }));
    expect(of("/callback/:id", { id: "google" })).toBe("google");
    expect(of("/sso/callback/:providerId", { providerId: "oidc" })).toBe("oidc");
    expect(of("/sso/saml2/sp/acs/:providerId", { providerId: "saml" })).toBe("saml");
    expect(of("/sign-in/email")).toBe("password");
  });
});
