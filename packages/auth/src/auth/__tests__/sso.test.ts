import { execFileSync } from "node:child_process";
import { createSign, generateKeyPairSync, randomUUID } from "node:crypto";
import { mkdtempSync, readFileSync, rmSync } from "node:fs";
import { createServer, type Server } from "node:http";
import type { AddressInfo } from "node:net";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { inflateRawSync } from "node:zlib";
import { createDb, runMigrations, schema } from "@clyra/db";
import { memoryMailer } from "@clyra/email";
import { eq, like } from "drizzle-orm";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { SignedXml } from "xml-crypto";
import { type Auth, createAuth } from "../index.ts";
import { inSsoDomains } from "../sso.ts";

const url = process.env.DATABASE_URL ?? "";
const BASE = "http://localhost:3000";
const IDP = "https://idp.example.test/entity";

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

/** A self-signed certificate and its key, as an identity provider would have. */
function identity() {
  const dir = mkdtempSync(join(tmpdir(), "clyra-saml-"));
  try {
    const [key, cert] = [join(dir, "key.pem"), join(dir, "cert.pem")];
    execFileSync(
      "openssl",
      // biome-ignore format: one flag per value reads worse
      ["req", "-x509", "-newkey", "rsa:2048", "-nodes", "-days", "2", "-subj", "/CN=idp", "-keyout", key, "-out", cert],
      { stdio: "ignore" },
    );
    return { key: readFileSync(key, "utf8"), cert: readFileSync(cert, "utf8") };
  } finally {
    rmSync(dir, { recursive: true });
  }
}

describe.skipIf(!url)("SSO sign-in", () => {
  const { db, pool } = createDb(url || "postgres://unused");
  const tag = `${Date.now()}${Math.floor(Math.random() * 1e4)}`;
  const domain = `sso${tag}.test`;
  const mailer = memoryMailer();
  const { key: idpKey, cert } = identity();
  const oidcKeys = generateKeyPairSync("rsa", { modulusLength: 2048 });
  /** Who the fake OIDC provider says is signing in. */
  let claims: Record<string, unknown> = {};
  let provider: Server;
  let auth: Auth;
  let inviteOnly: Auth;

  beforeAll(async () => {
    await runMigrations(url);
    provider = createServer((req, res) => {
      const issuer = `http://localhost:${(provider.address() as AddressInfo).port}`;
      const json = (body: unknown) => {
        res.setHeader("content-type", "application/json");
        res.end(JSON.stringify(body));
      };
      if (req.url?.startsWith("/.well-known"))
        return json({
          issuer,
          authorization_endpoint: `${issuer}/authorize`,
          token_endpoint: `${issuer}/token`,
          jwks_uri: `${issuer}/jwks`,
          token_endpoint_auth_methods_supported: ["client_secret_basic"],
        });
      if (req.url === "/jwks")
        return json({
          keys: [
            { ...oidcKeys.publicKey.export({ format: "jwk" }), kid: "k", alg: "RS256", use: "sig" },
          ],
        });
      const part = (o: unknown) => Buffer.from(JSON.stringify(o)).toString("base64url");
      const now = Math.floor(Date.now() / 1000);
      const body = `${part({ alg: "RS256", kid: "k" })}.${part({
        iss: issuer,
        aud: "clyra",
        iat: now,
        exp: now + 60,
        ...claims,
      })}`;
      const signature = createSign("RSA-SHA256")
        .update(body)
        .sign(oidcKeys.privateKey, "base64url");
      json({ access_token: "at", token_type: "Bearer", id_token: `${body}.${signature}` });
    });
    await new Promise<void>((r) => provider.listen(0, "localhost", r));
    const options = {
      db,
      baseUrl: BASE,
      secret: "test-secret-test-secret-test-secret-123",
      mailer,
      rateLimit: false,
      sso: {
        domains: [domain],
        oidc: {
          issuer: `http://localhost:${(provider.address() as AddressInfo).port}`,
          clientId: "clyra",
          clientSecret: "s",
        },
        saml: { entityId: IDP, ssoUrl: "https://idp.example.test/sso", certs: [cert] },
      },
    };
    auth = createAuth(options);
    inviteOnly = createAuth({ ...options, signup: "invite-only" });
  });

  afterAll(async () => {
    await db.delete(schema.user).where(like(schema.user.email, `%${tag}%`));
    provider.close();
    await pool.end();
  });

  const post = (a: Auth, path: string, body: unknown, headers: Record<string, string> = {}) =>
    a.handler(
      new Request(`${BASE}/api/auth${path}`, {
        method: "POST",
        headers: { "content-type": "application/json", origin: BASE, ...headers },
        body: JSON.stringify(body),
      }),
    );

  async function start(a: Auth, providerId: "oidc" | "saml") {
    const res = await post(a, "/sign-in/sso", {
      providerId,
      callbackURL: "/login?redirect=%2F",
      errorCallbackURL: "/login?redirect=%2F",
    });
    expect(res.status).toBe(200);
    const cookie = res.headers
      .getSetCookie()
      .map((c) => c.split(";")[0])
      .join("; ");
    return { to: new URL(((await res.json()) as { url: string }).url), cookie };
  }

  /** Where the browser lands, and whether it got a session. */
  const outcome = (res: Response) => ({
    status: res.status,
    location: res.headers.get("location") ?? "",
    signedIn: res.headers.getSetCookie().some((c) => c.includes("session_token=")),
  });

  async function oidc(who: Record<string, unknown>, a = auth) {
    claims = who;
    const { to, cookie } = await start(a, "oidc");
    const callback = new URL(to.searchParams.get("redirect_uri") ?? "");
    expect(callback.toString()).toBe(`${BASE}/api/auth/sso/callback/oidc`);
    callback.searchParams.set("code", "c");
    callback.searchParams.set("state", to.searchParams.get("state") ?? "");
    return outcome(await a.handler(new Request(callback, { headers: { cookie } })));
  }

  type SamlTweaks = {
    key?: string;
    audience?: string;
    sign?: boolean;
    inResponseTo?: string | null;
    tamper?: (xml: string) => string;
  };

  function samlResponse(email: string, requestId: string, t: SamlTweaks = {}) {
    const acs = `${BASE}/api/auth/sso/saml2/sp/acs/saml`;
    const at = (ms: number) => new Date(Date.now() + ms).toISOString();
    const id = `_${randomUUID()}`;
    const reply = t.inResponseTo === null ? "" : `InResponseTo="${t.inResponseTo ?? requestId}"`;
    const audience = t.audience ?? `${BASE}/api/auth/sso/saml2/sp/metadata?providerId=saml`;
    const xml = `<samlp:Response xmlns:samlp="urn:oasis:names:tc:SAML:2.0:protocol" xmlns:saml="urn:oasis:names:tc:SAML:2.0:assertion" ID="_${randomUUID()}" Version="2.0" IssueInstant="${at(0)}" Destination="${acs}" ${reply}><saml:Issuer>${IDP}</saml:Issuer><samlp:Status><samlp:StatusCode Value="urn:oasis:names:tc:SAML:2.0:status:Success"/></samlp:Status><saml:Assertion ID="${id}" Version="2.0" IssueInstant="${at(0)}"><saml:Issuer>${IDP}</saml:Issuer><saml:Subject><saml:NameID Format="urn:oasis:names:tc:SAML:1.1:nameid-format:emailAddress">${email}</saml:NameID><saml:SubjectConfirmation Method="urn:oasis:names:tc:SAML:2.0:cm:bearer"><saml:SubjectConfirmationData NotOnOrAfter="${at(60_000)}" Recipient="${acs}" ${reply}/></saml:SubjectConfirmation></saml:Subject><saml:Conditions NotBefore="${at(-1000)}" NotOnOrAfter="${at(60_000)}"><saml:AudienceRestriction><saml:Audience>${audience}</saml:Audience></saml:AudienceRestriction></saml:Conditions><saml:AuthnStatement AuthnInstant="${at(0)}" SessionIndex="s1"><saml:AuthnContext><saml:AuthnContextClassRef>urn:oasis:names:tc:SAML:2.0:ac:classes:Password</saml:AuthnContextClassRef></saml:AuthnContext></saml:AuthnStatement><saml:AttributeStatement><saml:Attribute Name="givenName"><saml:AttributeValue>Sam</saml:AttributeValue></saml:Attribute><saml:Attribute Name="surname"><saml:AttributeValue>Lee</saml:AttributeValue></saml:Attribute></saml:AttributeStatement></saml:Assertion></samlp:Response>`;
    let signed = xml;
    if (t.sign !== false) {
      const s = new SignedXml({
        privateKey: t.key ?? idpKey,
        publicCert: cert,
        signatureAlgorithm: "http://www.w3.org/2001/04/xmldsig-more#rsa-sha256",
        canonicalizationAlgorithm: "http://www.w3.org/2001/10/xml-exc-c14n#",
      });
      s.addReference({
        xpath: "//*[local-name(.)='Assertion']",
        digestAlgorithm: "http://www.w3.org/2001/04/xmlenc#sha256",
        transforms: [
          "http://www.w3.org/2000/09/xmldsig#enveloped-signature",
          "http://www.w3.org/2001/10/xml-exc-c14n#",
        ],
      });
      s.computeSignature(xml, {
        location: {
          reference: "//*[local-name(.)='Assertion']/*[local-name(.)='Issuer']",
          action: "after",
        },
      });
      signed = s.getSignedXml();
    }
    return Buffer.from(t.tamper ? t.tamper(signed) : signed).toString("base64");
  }

  /** The identity provider's cross-site form post: no cookies, and its own origin. */
  const postAcs = async (a: Auth, SAMLResponse: string, RelayState: string) =>
    outcome(
      await a.handler(
        new Request(`${BASE}/api/auth/sso/saml2/sp/acs/saml`, {
          method: "POST",
          headers: {
            "content-type": "application/x-www-form-urlencoded",
            origin: "https://idp.example.test",
          },
          body: new URLSearchParams({ SAMLResponse, RelayState }),
        }),
      ),
    );

  async function saml(email: string, tweaks: SamlTweaks = {}, a = auth) {
    const { to } = await start(a, "saml");
    const request = inflateRawSync(
      Buffer.from(to.searchParams.get("SAMLRequest") ?? "", "base64"),
    ).toString();
    const response = samlResponse(email, request.match(/ ID="([^"]+)"/)?.[1] ?? "", tweaks);
    const relay = to.searchParams.get("RelayState") ?? "";
    return { ...(await postAcs(a, response, relay)), response, relay };
  }

  const userOf = async (email: string) =>
    (await db.select().from(schema.user).where(eq(schema.user.email, email)))[0];
  const methodsOf = async (userId: string) =>
    (
      await db
        .select({ m: schema.session.loginMethod })
        .from(schema.session)
        .where(eq(schema.session.userId, userId))
    ).map((s) => s.m);

  it("OIDC: creates a verified account, records the method, and signs in again", async () => {
    const email = `ann@${domain}`;
    const who = { sub: "ann", email, name: "Ann Lee" };
    expect(await oidc(who)).toMatchObject({ location: "/login?redirect=%2F", signedIn: true });
    const user = await userOf(email);
    expect(user).toMatchObject({ name: "Ann Lee", emailVerified: true });
    expect(mailer.sent.filter((m) => m.to === email)).toEqual([]);
    expect((await oidc(who)).signedIn).toBe(true);
    expect(await methodsOf(user?.id ?? "")).toEqual(["oidc", "oidc"]);
  });

  it("SAML: creates a verified account from a signed assertion and records the method", async () => {
    const email = `sam@${domain}`;
    expect(await saml(email)).toMatchObject({ status: 302, signedIn: true });
    const user = await userOf(email);
    expect(user).toMatchObject({ name: "Sam Lee", emailVerified: true });
    expect(await methodsOf(user?.id ?? "")).toEqual(["saml"]);
  });

  it("refuses emails outside the listed domains", async () => {
    const outside = `eve@other${tag}.test`;
    // Claiming the address is verified doesn't help: the domain decides.
    const o = await oidc({ sub: "eve", email: outside, email_verified: true });
    expect(o.signedIn).toBe(false);
    expect(o.location).toMatch(/error=/);
    expect((await saml(outside)).signedIn).toBe(false);
    expect(await userOf(outside)).toBeUndefined();
  });

  it("links an existing account only when the domain is listed and its email is verified", async () => {
    const password = "correct-horse-battery";
    const signUp = (email: string) =>
      auth.api.signUpEmail({ body: { name: "Existing", email, password } });
    const [mine, unverified, outside] = [
      `bob@${domain}`,
      `squat@${domain}`,
      `carl@other${tag}.test`,
    ];
    for (const email of [mine, unverified, outside]) await signUp(email);
    for (const email of [mine, outside])
      await db.update(schema.user).set({ emailVerified: true }).where(eq(schema.user.email, email));

    expect((await oidc({ sub: "bob", email: mine })).signedIn).toBe(true);
    expect((await saml(mine)).signedIn).toBe(true);
    // Someone else may have registered this address first: they must not end up sharing it.
    expect((await oidc({ sub: "squat", email: unverified })).signedIn).toBe(false);
    expect((await saml(unverified)).signedIn).toBe(false);
    const taken = await oidc({ sub: "carl", email: outside, email_verified: true });
    expect(taken.signedIn).toBe(false);
    expect((await saml(outside)).signedIn).toBe(false);
  });

  it("SAML: refuses forged, altered, unsigned, misaddressed, unsolicited and replayed responses", async () => {
    const email = `mallory@${domain}`;
    const refused = async (t: SamlTweaks) => expect((await saml(email, t)).signedIn).toBe(false);
    await refused({ key: identity().key });
    await refused({ tamper: (xml) => xml.replace("mallory@", "admin@") });
    await refused({ sign: false });
    await refused({ audience: "https://another-app.test" });
    await refused({ inResponseTo: null });
    await refused({ inResponseTo: "_never-sent" });
    expect(await userOf(email)).toBeUndefined();

    const first = await saml(email);
    expect(first.signedIn).toBe(true);
    expect((await postAcs(auth, first.response, first.relay)).signedIn).toBe(false);
  });

  it("keeps invite-only servers invite-only", async () => {
    const email = `uninvited@${domain}`;
    const res = await oidc({ sub: "uninvited", email }, inviteOnly);
    expect(res.signedIn).toBe(false);
    expect(res.location).toMatch(/error=/);
    expect((await saml(email, {}, inviteOnly)).signedIn).toBe(false);
    expect(await userOf(email)).toBeUndefined();
  });

  it("closes the plugin's provider management, even to signed-in users", async () => {
    const signedIn = await post(auth, "/sign-up/email", {
      name: "Reg",
      email: `reg@other${tag}.test`,
      password: "correct-horse-battery",
    });
    const cookie = signedIn.headers
      .getSetCookie()
      .map((c) => c.split(";")[0])
      .join("; ");
    for (const path of ["/sso/register", "/sso/update-provider", "/sso/delete-provider"])
      expect((await post(auth, path, { providerId: "x" }, { cookie })).status, path).toBe(404);
    expect((await post(auth, "/sign-in/sso", { providerId: "x", callbackURL: "/" })).status).toBe(
      404,
    );
    const get = (path: string) =>
      auth.handler(new Request(`${BASE}/api/auth${path}`, { headers: { cookie } }));
    expect((await get("/sso/providers")).status).toBe(404);
    expect((await get("/sso/saml2/sp/metadata?providerId=x")).status).toBe(404);
    const metadata = await get("/sso/saml2/sp/metadata?providerId=saml");
    expect(await metadata.text()).toContain(`${BASE}/api/auth/sso/saml2/sp/acs/saml`);
  });
});
