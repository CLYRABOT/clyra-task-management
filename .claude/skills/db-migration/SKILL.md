---

name: db-migration
description: Change Clyra's Postgres schema safely with Drizzle (edit schema, generate, review SQL, migrate, test). Use for any table, column, index or enum change.
---

# Schema change

1. Edit `packages/db/src/schema/*.ts`. Conventions: UUID primary keys (UUIDv7 via `newId()`), snake_case columns,
   `created_at`/`updated_at` timestamptz, a `workspace_id` on every tenant table, plus indexes for every foreign key
   used in lookups.
2. `pnpm db:generate`, then **read the generated SQL** in `packages/db/drizzle/`. Never edit `drizzle/meta`.
3. Destructive changes (drop/rename/type change) use expand → migrate → contract across releases: add the new thing,
   backfill, switch reads/writes, drop later. Self-hosters upgrade across versions.
4. Apply locally: restart `pnpm dev` (the server migrates on boot with an advisory lock), or `pnpm db:migrate`.
5. If synced models changed, update the sync model list and the bootstrap/delta code in the same change.
6. Run the `check` skill.
