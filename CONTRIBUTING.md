# Contributing

Clyra is in early development and not yet accepting outside contributions. A contributor agreement
(CLA or DCO, to be decided) will be required before the first external pull request.

## Conventions

- Branches: `feat/…`, `fix/…`, `chore/…`, `docs/…`
- Commits: [Conventional Commits](https://www.conventionalcommits.org/), e.g. `feat(sync): add bootstrap endpoint`
- Every PR passes `pnpm lint`, `pnpm typecheck`, `pnpm test` and `pnpm deps:check`
- All writes go through the command layer; schema changes follow expand → migrate → contract
- Significant decisions get an ADR in `docs/adr/`
- Only free, open-source dependencies compatible with AGPL-3.0. No Tiptap Pro extensions or other paid packages
