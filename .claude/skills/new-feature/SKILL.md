---

name: new-feature
description: Scaffold a new frontend feature module in apps/web (feature folder with public index.ts, thin routes, e2e spec) following Clyra's feature-sliced structure. Use when adding a new screen or product area to the web app.
---

# New web feature

Read `apps/web/CLAUDE.md` first. Steps for a feature called `<name>` (kebab-case):

1. **Backend first, if the feature writes data.** Use the `new-command` skill, then add the route in
   `packages/api/src/index.ts`.
2. Create `apps/web/src/features/<name>/`:
   - `index.ts`, the only file other code may import. Export page components, guards and hooks deliberately.
   - `components/` for UI built from `@clyra/ui` primitives. If a primitive is missing, use the `ui-component` skill.
   - `queries.ts` for `queryOptions` and API calls via `api()` from `#/shared/lib/api.ts`.
   - `store.ts` only for client state shared across components (`@tanstack/react-store`).
3. Forms use `useAppForm` from `#/shared/form/index.ts` with the shared Zod schema from `@clyra/domain`. Route server
   errors through `applyServerError`.
4. Add thin route files in `apps/web/src/routes/`, each with `ssr: false` (or under a layout that has it), guards in
   `beforeLoad` (`requireSession` from `#/features/auth/index.ts`), a `head` title, and `component: <Page>`.
5. Run `pnpm --filter @clyra/web build` to regenerate `routeTree.gen.ts` (never edit it by hand).
6. Add `e2e/<name>.spec.ts`. Select elements by role/label and cover the happy path plus one validation error.
7. Run the `check` skill, then look at the screens (`verify-ui` skill).
