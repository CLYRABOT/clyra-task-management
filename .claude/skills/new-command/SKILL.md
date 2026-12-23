---

name: new-command
description: Add a write operation (mutation) to Clyra's command layer in packages/commands with validation, permission check, transaction and sync actions, plus its API route and tests. Use for any new create/update/delete on the server.
---

# New command

Every write goes through `packages/commands`. Pattern (see `src/workspace.ts` for real examples):

1. **Schema** in `packages/domain/src/<area>.ts`: a Zod schema plus inferred type, exported from `index.ts`. The web
   form will use the same schema. Add a unit test for non-trivial rules.
2. **Command** in `packages/commands/src/<area>.ts`:

   ```ts
   export async function doThing(ctx: CommandContext, workspaceId: string, input: ThingInput) {
     const data = parse(thingSchema, input);              // → CommandError("validation", msg, field)
     return ctx.db.transaction(async (tx) => {
       // 1. membership/role check → CommandError("not_found") for outsiders, ("forbidden") for low role
       // 2. writes (ids from newId())
       // 3. await appendSyncActions(tx, workspaceId, ctx.principalId, [{ model, modelId, action, data, group }])
       // 4. if something should happen afterwards (notify, webhook, email): await emit(tx, workspaceId,
       //    ctx.principalId, [{ topic, payload }]). Never send email or call out from inside the command
     });
   }
   ```

   - Outsiders get `not_found` rather than `forbidden`, so they can't probe for existence.
   - Map unique violations (pg code `23505`) to `CommandError("conflict", msg, field)`.
   - Pick sync groups carefully: `groups.workspace(id)`, `groups.team(id)`, `groups.user(id)`. Private-team
     data must go only to the team group.
   - Side effects go through the outbox: add the event type to `DomainEvent` in `packages/commands/src/outbox.ts`,
     `emit` it in the transaction, and handle it with a job in `packages/jobs` (`onEvent({ name, on, handle })`,
     registered in `JOBS`). Handlers must be idempotent; jobs are retried.
3. Export it from `packages/commands/src/index.ts`.
4. **Route** in `packages/api/src/index.ts`: parse params/body → call command → `c.json(result, 201)`. No logic here.
5. **Tests**: a command test against Postgres (skipped without `DATABASE_URL`) covering success, validation,
   permission and conflict.
6. Run the `check` skill.
