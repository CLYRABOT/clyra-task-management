# apps/web

TanStack Start in **SPA mode** (ADR-0008): every route has `ssr: false` or sits under one that does. The build
prerenders only the shell. Don't use Start server functions for app data. Data comes from `/api/v1` (TanStack
Query) and, from M1 on, the sync engine (TanStack DB).

## Structure (feature-sliced)

```
src/
  routes/                 File routes only. Thin: guards (beforeLoad), head, and one page component
  features/<name>/        One folder per product feature (auth, onboarding, workspace, issues, …)
    index.ts              The feature's PUBLIC API. Everything outside the feature imports from here
    components/           Feature UI
    pages.tsx | steps/    Screen-level components the routes render
    store.ts, guards.ts…  Feature state (TanStack Store), route guards, hooks, queries
    __tests__/            unit/ and integration/ tests for this feature (write-tests skill)
  shared/                 Cross-feature code. Must never import features or routes
    hooks/                Global React hooks used by more than one feature (useMediaQuery, useNow…)
    constants/            Global UI constants and label maps (as const objects, not TS enums)
    lib/                  api client (ApiError), auth client, query options (meQuery…), useMe
    form/                 Form kit: useAppForm (createFormHook), TextField, SwitchField, SubmitButton, errors
    components/           App-level components that aren't generic enough for @clyra/ui (ImagePicker…)
  router.tsx  styles.css  routeTree.gen.ts (generated, never edit)
```

dependency-cruiser enforces these rules:

- `shared/` never imports `features/` or `routes/`
- `features/` never imports `routes/`
- Outside a feature, import only its `index.ts`, never its internal files

Imports: use `#/…` for app code (`import { api } from "#/shared/lib/api.ts"`) and relative paths inside a feature.
Keep the `.ts`/`.tsx` extensions.

## Global hooks and constants

- **A hook needed by more than one feature lives in `shared/hooks/`**, one hook per file
  (`use-media-query.ts`). Before writing a hook, look there first. Generic browser hooks (media queries,
  clipboard, clocks, local storage, key handling) always go there, even if one feature needs them today.
  Feature-specific hooks (`useInboxFacets`) stay in the feature.
- **Constants and label maps shared by features live in `shared/constants/`**, grouped by topic
  (`workflow-states.ts`, `keyboard.ts`). TypeScript enums are not allowed (`erasableSyntaxOnly`): use
  `as const` arrays or objects with a derived type:

  ```ts
  export const STATUS_TYPE_LABELS = { triage: "Triage", backlog: "Backlog", unstarted: "Todo" } as const;
  export type StatusTypeLabel = (typeof STATUS_TYPE_LABELS)[keyof typeof STATUS_TYPE_LABELS];
  ```

- Values that define the business (workflow state types, priorities, roles, notification types) belong in
  `@clyra/domain`, so the server and browser share one list. `shared/constants/` holds only what the web
  adds on top: labels, colours, icons, key captions.
- Never copy a constant or hook into a feature. If one exists in a feature and another feature needs it,
  move it to `shared/` and import it from both.
- Already shared: `useMediaQuery`/`mediaMatches` with the `MEDIA` breakpoints, `useNow` (a ticking clock),
  `copyText`/`copyItem` in `shared/lib/clipboard.ts` (toasts failure too), `IS_MAC`/`MOD_KEY`, and the status
  type labels (`STATE_TYPE_LABELS` for issue views, `STATE_TYPE_NAMES` for settings). Some hooks still sit in
  `shared/lib/` (`use-me.ts`, `use-workspace.ts`, `shortcuts.ts`); move them when you change that code.

## Conventions

- **UI primitives come from `@clyra/ui`** (`@clyra/ui/components/<name>`). Need a new primitive? Add it there with
  the shadcn CLI (see packages/ui/README.md); don't hand-roll it in the app. Use tokens (`bg-primary`,
  `text-muted-foreground`, `bg-subtle`), not raw colors.
- **Logo**: `<Logo/>` / `<LogoMark/>` from `@clyra/ui/components/logo`. Both render `public/brand/clyra-logo.svg`:
  the original glyph from `branding/` in brushed metal on a dark 3D tile. Change the artwork only in that file,
  never with CSS filters or recolors, and regenerate `clyra-logo-180.png` (apple-touch icon) after changing it.
- **Forms**: `useAppForm` from `#/shared/form`, with `validators: { onSubmit: <domain zod schema> }`. Fields go
  through `<form.AppField name>{(f) => <f.TextField label … />}</form.AppField>`. Server errors go to
  `applyServerError(formApi.setFieldMeta, [fields], err)`, which puts them on the named field (`CommandError.field`);
  anything else goes in `<FormAlert>`.
- **Data**: define `queryOptions` next to their feature (or in `shared/lib/queries.ts` when cross-cutting). After a
  mutation that changes `me`, call `queryClient.fetchQuery({ ...meQuery, staleTime: 0 })` before navigating, because
  the guards read it.
- **Guards** live in `beforeLoad`: `requireSession`, `redirectIfSignedIn` (auth feature), and `guardStep`
  (onboarding). A layout route returns `{ me }` into the router context for its children.
- **Debounce/throttle** with `@tanstack/react-pacer`. **Local UI state shared across components** goes in
  `@tanstack/react-store`.
- **Accessibility**: every input has a label, icon buttons have `aria-label`, and decorative SVGs are `aria-hidden`.
  e2e tests select by role/label, so this is also how tests find elements.

## Adding a feature

Use the `new-feature` skill. In short: create `src/features/<name>/` with an `index.ts`, add thin route files under
`src/routes/`, run `pnpm --filter @clyra/web build` (it regenerates `routeTree.gen.ts`), then add an e2e spec in
`/e2e`.
