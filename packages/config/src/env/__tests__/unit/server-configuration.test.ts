import { execFileSync } from "node:child_process";
import { beforeAll, describe, expect, it } from "vitest";
import { loadEnv } from "../../index.ts";

/** The least a server needs to start. */
const minimal = {
  CLYRA_SECRET_KEY: "x".repeat(32),
  DATABASE_URL: "postgres://u:p@localhost:5432/db",
};

describe("Server configuration: defaults", () => {
  it("listens on port 3000 by default", () => {
    expect(loadEnv(minimal).CLYRA_PORT).toBe(3000);
  });

  it("runs both web and worker roles by default", () => {
    expect(loadEnv(minimal).CLYRA_ROLE).toBe("all");
  });

  it("assumes development unless told otherwise", () => {
    expect(loadEnv(minimal).NODE_ENV).toBe("development");
  });

  it("reads the port from text, as the environment gives it", () => {
    expect(loadEnv({ ...minimal, CLYRA_PORT: "8080" }).CLYRA_PORT).toBe(8080);
  });

  it("names every problem in one error, so an operator can fix them all at once", () => {
    expect(() => loadEnv({ CLYRA_ROLE: "nope" })).toThrowError(
      /CLYRA_ROLE[\s\S]*CLYRA_SECRET_KEY[\s\S]*DATABASE_URL/,
    );
  });
});

describe("Server configuration: which emails are sent", () => {
  it("sends every email by default", () => {
    expect(loadEnv(minimal).CLYRA_EMAILS).toBe("all");
  });

  it.each(["invitations", "none"])("accepts CLYRA_EMAILS=%s", (v) => {
    expect(loadEnv({ ...minimal, CLYRA_EMAILS: v }).CLYRA_EMAILS).toBe(v);
  });

  it.each(["invitations", "none"])(
    "refuses CLYRA_EMAILS=%s when sign-up needs a verified email",
    (v) => {
      const env = { ...minimal, CLYRA_EMAILS: v, CLYRA_REQUIRE_EMAIL_VERIFICATION: "true" };
      expect(() => loadEnv(env)).toThrowError(/CLYRA_EMAILS/);
    },
  );
});

describe("Server configuration: single sign-on", () => {
  const oidc = {
    ...minimal,
    SSO_DOMAINS: "Acme.com, acme.io",
    OIDC_ISSUER_URL: "https://login.acme.com",
    OIDC_CLIENT_ID: "id",
    OIDC_CLIENT_SECRET: "secret",
  };

  it("is off by default, also when compose passes empty values", () => {
    expect(loadEnv({ ...minimal, SSO_DOMAINS: "", OIDC_ISSUER_URL: "" }).SSO_DOMAINS).toBe(
      undefined,
    );
  });

  it("reads the SSO domains as a lowercase list", () => {
    expect(loadEnv(oidc).SSO_DOMAINS).toEqual(["acme.com", "acme.io"]);
  });

  it("refuses a wildcard domain", () => {
    expect(() => loadEnv({ ...oidc, SSO_DOMAINS: "*" })).toThrowError(/SSO_DOMAINS/);
  });

  it("refuses an OIDC setup without its client secret, naming it", () => {
    expect(() => loadEnv({ ...oidc, OIDC_CLIENT_SECRET: "" })).toThrowError(/OIDC_CLIENT_SECRET/);
  });

  it("refuses an OIDC setup without SSO domains, naming them", () => {
    expect(() => loadEnv({ ...oidc, SSO_DOMAINS: undefined })).toThrowError(/SSO_DOMAINS/);
  });

  it("allows a plain-http identity provider in development", () => {
    const http = { ...oidc, OIDC_ISSUER_URL: "http://login.acme.com" };
    expect(loadEnv(http).OIDC_ISSUER_URL).toBe("http://login.acme.com");
  });

  it("requires an https identity provider in production", () => {
    const http = { ...oidc, OIDC_ISSUER_URL: "http://login.acme.com", NODE_ENV: "production" };
    expect(() => loadEnv(http)).toThrowError(/https/);
  });

  describe("the SAML identity provider's certificate", () => {
    let pem = "";
    let bare = "";
    beforeAll(() => {
      pem = execFileSync(
        "openssl",
        // biome-ignore format: one flag per value reads worse
        ["req", "-x509", "-newkey", "rsa:2048", "-nodes", "-subj", "/CN=idp", "-keyout", "/dev/null"],
        { encoding: "utf8", stdio: ["ignore", "pipe", "ignore"] },
      )
        .trim()
        // openssl on Windows ends lines with CRLF; the parsed certificate uses LF.
        .replaceAll("\r\n", "\n");
      bare = pem.replace(/-----[A-Z ]+-----|\s/g, "");
    });
    const saml = {
      ...minimal,
      SSO_DOMAINS: "acme.com",
      SAML_IDP_ENTITY_ID: "https://idp",
      SAML_IDP_SSO_URL: "https://idp/sso",
    };
    const certsFrom = (SAML_IDP_CERT: string) => loadEnv({ ...saml, SAML_IDP_CERT }).SAML_IDP_CERT;

    it("accepts a PEM certificate", () => {
      expect(certsFrom(pem)).toEqual([pem]);
    });

    it("accepts a PEM squeezed onto one line with \\n escapes", () => {
      expect(certsFrom(pem.replaceAll("\n", "\\n"))).toEqual([pem]);
    });

    it("accepts several bare base64 certificates, separated by commas", () => {
      expect(certsFrom(`${bare},${bare}`)).toEqual([pem, pem]);
    });

    it("refuses something that isn't a certificate", () => {
      expect(() => certsFrom("not a certificate")).toThrowError(/SAML_IDP_CERT/);
    });
  });
});
