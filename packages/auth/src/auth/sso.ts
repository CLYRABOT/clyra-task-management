import { type SSOOptions, sso } from "@better-auth/sso";
import { APIError } from "better-auth/api";

/** Company sign-in for the whole server, configured by its operator (ADR-0014). */
export type SsoOptions = {
  /** Email domains (and their subdomains) the identity providers speak for. */
  domains: string[];
  oidc?: { issuer: string; clientId: string; clientSecret: string } | undefined;
  saml?:
    | {
        entityId: string;
        ssoUrl: string;
        /** PEM signing certificates; any of them may have signed. */
        certs: string[];
        emailAttribute?: string | undefined;
      }
    | undefined;
};

const OIDC_CALLBACK = "/sso/callback/oidc";
const SAML_ACS = "/sso/saml2/sp/acs/saml";
const SAML_METADATA = "/sso/saml2/sp/metadata";

export function ssoPlugin(opts: SsoOptions, baseUrl: string) {
  const domain = opts.domains.join(",");
  const providers: NonNullable<SSOOptions["defaultSSO"]> = [];
  if (opts.oidc) {
    const issuer = opts.oidc.issuer;
    providers.push({
      providerId: "oidc",
      domain,
      oidcConfig: {
        issuer,
        clientId: opts.oidc.clientId,
        clientSecret: opts.oidc.clientSecret,
        discoveryEndpoint: `${issuer.replace(/\/$/, "")}/.well-known/openid-configuration`,
        pkce: true,
        // No offline_access: we only need to know who signed in, not to keep acting for them.
        scopes: ["openid", "email", "profile"],
      },
    });
  }
  if (opts.saml) {
    const { entityId, ssoUrl, certs, emailAttribute } = opts.saml;
    providers.push({
      providerId: "saml",
      domain,
      samlConfig: {
        issuer: samlEntityId(baseUrl),
        entryPoint: ssoUrl,
        cert: certs,
        idpMetadata: { entityID: entityId },
        wantAssertionsSigned: true,
        ...(emailAttribute && {
          mapping: { email: emailAttribute },
        }),
      },
    });
  }
  const plugin = sso({
    defaultSSO: providers,
    // Providers come from the environment only; `ssoGuard` also closes the registration API.
    providersLimit: 0,
    // With this on, an SSO sign-in may attach to an existing account only when its email is in
    // `domain`. The operator vouches for these domains by listing them.
    domainVerification: { enabled: true },
    saml: {
      allowIdpInitiated: false,
      requireTimestamps: true,
      algorithms: { onDeprecated: "reject" },
    },
  });
  // The plugin's table holds providers registered at runtime. We have none, and `ssoGuard` lets
  // only configured ones through, so nothing ever looks there.
  return { ...plugin, schema: {} };
}

/** Our SAML entity ID, which is also where our metadata is served. */
export function samlEntityId(baseUrl: string): string {
  return new URL(`/api/auth${SAML_METADATA}?providerId=saml`, baseUrl).toString();
}

/**
 * The plugin also has endpoints to register and manage providers, for any signed-in user. We use
 * three of them, so everything else under /sso is refused, including ones added by later versions.
 */
export function ssoGuard(
  opts: SsoOptions,
  request: { path: string; body?: unknown; query?: unknown },
): void {
  const { path } = request;
  const providerOf = (v: unknown) => (v as { providerId?: unknown } | undefined)?.providerId;
  const known = (id: unknown) => (id === "oidc" && opts.oidc) || (id === "saml" && opts.saml);
  const ok =
    path === "/sign-in/sso"
      ? known(providerOf(request.body))
      : path === "/sso" || path.startsWith("/sso/")
        ? (path === OIDC_CALLBACK && opts.oidc) ||
          (path === SAML_ACS && opts.saml) ||
          (path === SAML_METADATA && opts.saml && providerOf(request.query) === "saml")
        : true;
  if (!ok) throw new APIError("NOT_FOUND", { message: "Not found" });
}

/** Which provider a request came back from, if it is an SSO callback. */
export function ssoMethodOf(path: string | undefined): "oidc" | "saml" | null {
  if (path === OIDC_CALLBACK) return "oidc";
  if (path === SAML_ACS) return "saml";
  return null;
}

/** Is this address in one of the domains (or a subdomain), as the plugin matches them? */
export function inSsoDomains(email: string, domains: string[]): boolean {
  const [local, host, ...rest] = email.toLowerCase().split("@");
  if (!local || !host || rest.length > 0) return false;
  return domains.some((d) => host === d || host.endsWith(`.${d}`));
}
