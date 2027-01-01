//! Server configuration: the same business cases as `packages/config` (server-configuration.test.ts).
#![expect(
    clippy::unwrap_used,
    reason = "a test fails loudly on what it didn't expect"
)]

use clyra_config::{AppEnv, Config, ConfigError, Emails, Role, Source, load_from};

/// The least a server needs to start.
fn minimal() -> Source {
    Source::from([
        ("CLYRA_SECRET_KEY".into(), "x".repeat(32)),
        (
            "DATABASE_URL".into(),
            "postgres://u:p@localhost:5432/db".into(),
        ),
    ])
}

fn with(mut base: Source, pairs: &[(&str, &str)]) -> Source {
    for (k, v) in pairs {
        base.insert((*k).into(), (*v).into());
    }
    base
}

fn ok(source: &Source) -> Config {
    load_from(source).unwrap()
}

fn refused(source: &Source) -> ConfigError {
    load_from(source).unwrap_err()
}

fn names(err: &ConfigError) -> Vec<&str> {
    err.problems.iter().map(|(k, _)| k.as_str()).collect()
}

mod defaults {
    use super::*;

    #[test]
    fn listens_on_port_3000_by_default() {
        assert_eq!(ok(&minimal()).port, 3000);
    }

    #[test]
    fn runs_both_web_and_worker_roles_by_default() {
        let role = ok(&minimal()).role;
        assert_eq!(role, Role::All);
        assert!(role.serves_http() && role.runs_jobs());
    }

    #[test]
    fn assumes_development_unless_told_otherwise() {
        assert_eq!(ok(&minimal()).app_env, AppEnv::Development);
    }

    #[test]
    fn reads_the_port_from_text_as_the_environment_gives_it() {
        assert_eq!(ok(&with(minimal(), &[("CLYRA_PORT", "8080")])).port, 8080);
    }

    #[test]
    fn names_every_problem_in_one_error_so_an_operator_can_fix_them_all_at_once() {
        let err = refused(&Source::from([("CLYRA_ROLE".into(), "nope".into())]));
        assert_eq!(
            names(&err),
            ["CLYRA_ROLE", "CLYRA_SECRET_KEY", "DATABASE_URL"]
        );
        let text = err.to_string();
        assert!(
            text.starts_with("Invalid configuration:\n  - CLYRA_ROLE: "),
            "{text}"
        );
    }

    #[test]
    fn refuses_a_database_that_isnt_postgres() {
        let err = refused(&with(
            minimal(),
            &[("DATABASE_URL", "mysql://localhost/db")],
        ));
        assert_eq!(names(&err), ["DATABASE_URL"]);
    }

    #[test]
    fn keeps_secrets_out_of_its_debug_output() {
        let config = ok(&with(
            minimal(),
            &[("CLYRA_SECRET_KEY", "s3cr3t-s3cr3t-s3cr3t-s3cr3t-s3cr3t")],
        ));
        let shown = format!("{config:?}");
        assert!(
            !shown.contains("s3cr3t") && !shown.contains("u:p@"),
            "{shown}"
        );
    }

    #[test]
    fn rate_limits_sign_in_in_production_only_unless_told_otherwise() {
        assert!(!ok(&minimal()).rate_limits_auth());
        assert!(ok(&with(minimal(), &[("NODE_ENV", "production")])).rate_limits_auth());
        let off = with(
            minimal(),
            &[
                ("NODE_ENV", "production"),
                ("CLYRA_AUTH_RATE_LIMIT", "false"),
            ],
        );
        assert!(!ok(&off).rate_limits_auth());
    }
}

mod which_emails_are_sent {
    use super::*;

    #[test]
    fn sends_every_email_by_default() {
        assert_eq!(ok(&minimal()).emails, Emails::All);
    }

    #[test]
    fn accepts_invitations_only_or_none() {
        assert_eq!(
            ok(&with(minimal(), &[("CLYRA_EMAILS", "invitations")])).emails,
            Emails::Invitations
        );
        assert_eq!(
            ok(&with(minimal(), &[("CLYRA_EMAILS", "none")])).emails,
            Emails::None
        );
    }

    #[test]
    fn refuses_fewer_emails_when_sign_up_needs_a_verified_email() {
        for v in ["invitations", "none"] {
            let env = with(
                minimal(),
                &[
                    ("CLYRA_EMAILS", v),
                    ("CLYRA_REQUIRE_EMAIL_VERIFICATION", "true"),
                ],
            );
            assert_eq!(names(&refused(&env)), ["CLYRA_EMAILS"]);
        }
    }
}

mod single_sign_on {
    use super::*;

    fn oidc() -> Source {
        with(
            minimal(),
            &[
                ("SSO_DOMAINS", "Acme.com, acme.io"),
                ("OIDC_ISSUER_URL", "https://login.acme.com"),
                ("OIDC_CLIENT_ID", "id"),
                ("OIDC_CLIENT_SECRET", "secret"),
            ],
        )
    }

    #[test]
    fn is_off_by_default_also_when_compose_passes_empty_values() {
        let config = ok(&with(
            minimal(),
            &[("SSO_DOMAINS", ""), ("OIDC_ISSUER_URL", "")],
        ));
        assert_eq!(config.sso_domains, None);
        assert_eq!(config.oidc, None);
    }

    #[test]
    fn reads_the_sso_domains_as_a_lowercase_list() {
        assert_eq!(ok(&oidc()).sso_domains.unwrap(), ["acme.com", "acme.io"]);
    }

    #[test]
    fn refuses_a_wildcard_domain() {
        assert_eq!(
            names(&refused(&with(oidc(), &[("SSO_DOMAINS", "*")]))),
            ["SSO_DOMAINS"]
        );
    }

    #[test]
    fn refuses_an_oidc_setup_without_its_client_secret_naming_it() {
        let err = refused(&with(oidc(), &[("OIDC_CLIENT_SECRET", "")]));
        assert_eq!(names(&err), ["OIDC_CLIENT_SECRET"]);
        assert!(err.to_string().contains("because OIDC_ISSUER_URL is set"));
    }

    #[test]
    fn refuses_an_oidc_setup_without_sso_domains_naming_them() {
        let mut env = oidc();
        env.remove("SSO_DOMAINS");
        assert_eq!(names(&refused(&env)), ["SSO_DOMAINS"]);
    }

    #[test]
    fn allows_a_plain_http_identity_provider_in_development() {
        let config = ok(&with(
            oidc(),
            &[("OIDC_ISSUER_URL", "http://login.acme.com")],
        ));
        assert_eq!(config.oidc.unwrap().issuer_url, "http://login.acme.com");
    }

    #[test]
    fn requires_an_https_identity_provider_in_production() {
        let env = with(
            oidc(),
            &[
                ("OIDC_ISSUER_URL", "http://login.acme.com"),
                ("NODE_ENV", "production"),
            ],
        );
        assert!(refused(&env).to_string().contains("https"));
    }

    mod the_saml_identity_providers_certificate {
        use super::*;

        const PEM: &str = include_str!("fixtures/idp-cert.pem");

        fn pem() -> String {
            PEM.trim().replace("\r\n", "\n")
        }
        fn bare() -> String {
            pem()
                .replace("-----BEGIN CERTIFICATE-----", "")
                .replace("-----END CERTIFICATE-----", "")
                .split_whitespace()
                .collect()
        }
        fn certs_from(value: &str) -> Result<Vec<String>, ConfigError> {
            let env = with(
                minimal(),
                &[
                    ("SSO_DOMAINS", "acme.com"),
                    ("SAML_IDP_ENTITY_ID", "https://idp"),
                    ("SAML_IDP_SSO_URL", "https://idp/sso"),
                    ("SAML_IDP_CERT", value),
                ],
            );
            load_from(&env).map(|c| c.saml.unwrap().idp_certs)
        }

        #[test]
        fn accepts_a_pem_certificate() {
            assert_eq!(certs_from(&pem()).unwrap(), [pem()]);
        }

        #[test]
        fn accepts_a_pem_squeezed_onto_one_line_with_backslash_n_escapes() {
            assert_eq!(certs_from(&pem().replace('\n', "\\n")).unwrap(), [pem()]);
        }

        #[test]
        fn accepts_several_bare_base64_certificates_separated_by_commas() {
            assert_eq!(
                certs_from(&format!("{},{}", bare(), bare())).unwrap(),
                [pem(), pem()]
            );
        }

        #[test]
        fn refuses_something_that_isnt_a_certificate() {
            assert_eq!(
                names(&certs_from("not a certificate").unwrap_err()),
                ["SAML_IDP_CERT"]
            );
        }
    }
}
