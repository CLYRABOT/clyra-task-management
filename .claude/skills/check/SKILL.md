---

name: check
description: Run Clyra's full quality gate (lint, typecheck, tests, module boundaries, build, and e2e when UI changed) and fix what fails. Use before saying work is done, before committing, or when asked to "check", "verify" or "run CI locally".
---

# Full check

Run from the repo root, in this order, and stop at the first failure to fix it:

1. `pnpm lint`. If it fails on formatting only, run `pnpm exec biome check --write .` and re-run.
2. `pnpm typecheck`
3. `pnpm test`. DB integration tests need `DATABASE_URL` (from `.env`). Start Postgres with `pnpm db:up` if needed.
4. `pnpm deps:check`. A violation means the code crosses a module boundary. Fix the import (use the feature's
   `index.ts`, move shared code to `shared/` or a package). Never loosen the rule to get a pass.
5. `pnpm build`
6. If anything under `apps/web`, `packages/ui` or `packages/api` changed: `pnpm e2e` (needs the API on :3000;
   Playwright reuses `pnpm dev` if it's running).

Report each step as pass/fail with the actual error output for failures. Don't claim success for steps you skipped.
