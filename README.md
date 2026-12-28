# Clyra

A fast, self-hostable issue tracker for software teams.

> Status: early development (Phase 1, milestone M0). Not ready for use.

## Documentation

- [Market research](docs/research/01-market-research.md)
- [System design](docs/design/01-system-design.md)
- [Architecture decision records](docs/adr/README.md)
- [Implementation plan](docs/plan/01-implementation-plan.md)

## Self-hosting

[Run Clyra on a server with Docker](docs/self-hosting/docker.md) · [Single sign-on](docs/self-hosting/sso.md)

## Development

Requirements: Node.js 26, pnpm 12, Docker.

```sh
pnpm install
cp .env.example .env      # then set CLYRA_SECRET_KEY
pnpm db:up                # Postgres 17 + pgvector, Mailpit
pnpm dev                  # server on :3000, web on :5183
```

| Command            | What it does                                                    |
| ------------------ | --------------------------------------------------------------- |
| `pnpm lint`        | Biome lint + format check                                       |
| `pnpm typecheck`   | TypeScript across all packages                                  |
| `pnpm test`        | Unit tests; DB integration tests run when `DATABASE_URL` is set |
| `pnpm deps:check`  | Enforce module boundaries                                       |
| `pnpm db:generate` | Generate a SQL migration from schema changes                    |

## License

Clyra's core is licensed under [AGPL-3.0](LICENSE). Code in [`ee/`](ee/) is under the Clyra Enterprise License.
