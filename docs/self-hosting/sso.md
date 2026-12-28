# Single sign-on (OIDC and SAML)

Let people sign in to Clyra with your company's identity provider (IdP): Okta, Microsoft Entra ID, Google Workspace,
Keycloak, Authentik and others. Both protocols are free and part of the core. If your IdP offers both, pick **OIDC**: it
has fewer moving parts.

You configure SSO with environment variables, for the whole server: one OIDC provider, one SAML provider, or both.
Restart Clyra after changing them. If something is missing, the server stops at startup and says what.

In the examples, replace `https://clyra.example.com` with your `CLYRA_URL`.

## Which emails may use SSO

```sh
SSO_DOMAINS=example.com,example.org
```

Required. Only addresses in these domains and their subdomains can sign in through SSO for the first time. **List only
domains your company controls**: Clyra trusts the IdP for every address in them.

## OIDC

1. In your IdP, create an OpenID Connect **web application** with this redirect URL:
   `https://clyra.example.com/api/auth/sso/callback/oidc`
2. Copy the issuer URL, client ID and client secret:

```sh
OIDC_ISSUER_URL=https://login.example.com
OIDC_CLIENT_ID=...
OIDC_CLIENT_SECRET=...
OIDC_NAME=Example           # optional: the button says "Continue with Example"
```

Copy the issuer exactly as the IdP shows it, including any trailing slash. The IdP must share the `email` claim.

| IdP              | Issuer URL                                                  |
| ---------------- | ----------------------------------------------------------- |
| Okta             | `https://<org>.okta.com`                                    |
| Entra ID         | `https://login.microsoftonline.com/<tenant-id>/v2.0`        |
| Google Workspace | `https://accounts.google.com`                               |
| Keycloak         | `https://<host>/realms/<realm>`                             |
| Authentik        | `https://<host>/application/o/<app>/` (with the last slash) |

## SAML

1. In your IdP, create a SAML 2.0 application:

   | Setting                      | Value                                                                      |
   | ---------------------------- | -------------------------------------------------------------------------- |
   | ACS URL (single sign-on URL) | `https://clyra.example.com/api/auth/sso/saml2/sp/acs/saml`                 |
   | Entity ID (audience)         | `https://clyra.example.com/api/auth/sso/saml2/sp/metadata?providerId=saml` |
   | Name ID                      | Email address                                                              |
   | Signing                      | **Sign the assertion**, with SHA-256                                       |

2. Copy the IdP's entity ID (issuer), sign-on URL and signing certificate:

```sh
SAML_IDP_ENTITY_ID=https://idp.example.com/metadata
SAML_IDP_SSO_URL=https://idp.example.com/sso
SAML_IDP_CERT=MIIC...       # one line, without the BEGIN/END lines
SAML_NAME=Example           # optional: the button says "Continue with Example"
```

- **Names:** send `givenName` and `surname` attributes to fill in people's names.
- **Email:** Clyra reads the `email` attribute, else the Name ID. If yours has another name, set `SAML_EMAIL_ATTRIBUTE`.
- **Certificate rotation:** list the old and new certificates in `SAML_IDP_CERT`, separated by a comma.
- **Starting from the IdP's app dashboard isn't supported.** People start on Clyra's login page. Most IdPs can put a
  link to `https://clyra.example.com/login` on the dashboard instead.

## Requiring SSO

In **Settings → Administration → Security**, turn on "Restrict sign-in methods" and leave only OpenID Connect or SAML
on. Owners can always sign in any way, so a broken IdP can't lock you out. Guests are exempt.

## Good to know

- SSO decides who can **sign in**. People still join a workspace by invitation.
- With `CLYRA_SIGNUP=invite-only`, new people need an invitation before their first SSO sign-in.
- Removing someone from the IdP stops new sign-ins, but doesn't end the session they have. Suspend them in **Settings →
  Administration → Members** to cut access at once.

## Troubleshooting

| What you see                                               | What to check                                                                                                       |
| ---------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------- |
| "Your email address isn't in a domain this server accepts" | Add the domain to `SSO_DOMAINS`                                                                                     |
| "This email already has a Clyra account"                   | That account's email isn't verified. Sign in the old way and verify it, then SSO links to it                        |
| "Couldn't reach your company's sign-in"                    | The server can't load `<issuer>/.well-known/openid-configuration`, or the issuer doesn't match exactly              |
| "Sign-in didn't work" with SAML                            | The assertion must be signed with SHA-256, the entity ID must match exactly, and both servers' clocks must be right |
