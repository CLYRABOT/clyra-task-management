import { execFileSync } from "node:child_process";
import { describe, expect, it } from "vitest";
import { loadEnv } from "../../index.ts";

const valid = {
  CLYRA_SECRET_KEY: "x".repeat(32),
  DATABASE_URL: "postgres://u:p@localhost:5432/db",
};

describe("loadEnv", () => {
  it("applies defaults", () => {
    const env = loadEnv(valid);
    expect(env.CLYRA_PORT).toBe(3000);
    expect(env.CLYRA_ROLE).toBe("all");
    expect(env.NODE_ENV).toBe("development");
  });

  it("coerces the port", () => {
    expect(loadEnv({ ...valid, CLYRA_PORT: "8080" }).CLYRA_PORT).toBe(8080);
  });

  it("lists every problem in one error", () => {
    expect(() => loadEnv({ CLYRA_ROLE: "nope" })).toThrowError(
      /CLYRA_ROLE[\s\S]*CLYRA_SECRET_KEY[\s\S]*DATABASE_URL/,
    );
  });

  it.each(["invitations", "none"])(
    "CLYRA_EMAILS=%s is refused when sign-in needs an email",
    (v) => {
      const env = { ...valid, CLYRA_EMAILS: v };
      expect(loadEnv(valid).CLYRA_EMAILS).toBe("all");
      expect(loadEnv(env).CLYRA_EMAILS).toBe(v);
      expect(() => loadEnv({ ...env, CLYRA_REQUIRE_EMAIL_VERIFICATION: "true" })).toThrowError(
        /CLYRA_EMAILS/,
      );
    },
  );

  describe("SSO", () => {
    const oidc = {
      ...valid,
      SSO_DOMAINS: "Acme.com, acme.io",
      OIDC_ISSUER_URL: "https://login.acme.com",
      OIDC_CLIENT_ID: "id",
      OIDC_CLIENT_SECRET: "secret",
    };

    it("is off by default, also when compose passes empty values", () => {
      expect(loadEnv({ ...valid, SSO_DOMAINS: "", OIDC_ISSUER_URL: "" }).SSO_DOMAINS).toBe(
        undefined,
      );
    });

    it("reads domains as a list", () => {
      expect(loadEnv(oidc).SSO_DOMAINS).toEqual(["acme.com", "acme.io"]);
      expect(() => loadEnv({ ...oidc, SSO_DOMAINS: "*" })).toThrowError(/SSO_DOMAINS/);
    });

    it("refuses half a configuration, naming what is missing", () => {
      expect(() => loadEnv({ ...oidc, OIDC_CLIENT_SECRET: "" })).toThrowError(/OIDC_CLIENT_SECRET/);
      expect(() => loadEnv({ ...oidc, SSO_DOMAINS: undefined })).toThrowError(/SSO_DOMAINS/);
    });

    it("needs https in production", () => {
      const http = { ...oidc, OIDC_ISSUER_URL: "http://login.acme.com" };
      expect(loadEnv(http).OIDC_ISSUER_URL).toBe("http://login.acme.com");
      expect(() => loadEnv({ ...http, NODE_ENV: "production" })).toThrowError(/https/);
    });

    it("accepts a certificate as PEM, one-line PEM or bare base64, and several of them", () => {
      const pem = execFileSync(
        "openssl",
        // biome-ignore format: one flag per value reads worse
        ["req", "-x509", "-newkey", "rsa:2048", "-nodes", "-subj", "/CN=idp", "-keyout", "/dev/null"],
        { encoding: "utf8", stdio: ["ignore", "pipe", "ignore"] },
      )
        .trim()
        // openssl on Windows ends lines with CRLF; the parsed certificate uses LF.
        .replaceAll("\r\n", "\n");
      const saml = {
        ...valid,
        SSO_DOMAINS: "acme.com",
        SAML_IDP_ENTITY_ID: "https://idp",
        SAML_IDP_SSO_URL: "https://idp/sso",
      };
      const bare = pem.replace(/-----[A-Z ]+-----|\s/g, "");
      const read = (SAML_IDP_CERT: string) => loadEnv({ ...saml, SAML_IDP_CERT }).SAML_IDP_CERT;
      expect(read(pem)).toEqual([pem]);
      expect(read(pem.replaceAll("\n", "\\n"))).toEqual([pem]);
      expect(read(`${bare},${bare}`)).toEqual([pem, pem]);
      expect(() => read("not a certificate")).toThrowError(/SAML_IDP_CERT/);
    });
  });
});
