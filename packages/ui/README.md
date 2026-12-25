# @clyra/ui

Clyra's design system: [shadcn/ui](https://ui.shadcn.com) components (new-york style) on Tailwind v4 and Radix,
with Clyra tokens in `src/styles/globals.css`. Primary color is blue.

## Use

```css
/* app stylesheet */
@import "@clyra/ui/globals.css";
@source "../src"; /* the app's own files */
```

```tsx
import { Button } from "@clyra/ui/components/button";
import { cn } from "@clyra/ui/lib/utils";
```

## Add a shadcn component

```sh
cd packages/ui
pnpm dlx shadcn@latest add <component> -y
# The CLI mis-resolves the utils alias in this monorepo. After adding:
sed -i 's#from "cn"#from "../lib/utils.ts"#' src/components/*.tsx
sed -i -E 's#from "@clyra/ui/components/([a-z-]+)"#from "./\1.tsx"#' src/components/*.tsx
pnpm remove cn next-themes   # if the CLI added them
```

## Rules

- Components are owned code: edit them freely, keep the shadcn API shape.
- Tokens, not raw colors: use `bg-primary`, `text-muted-foreground`, `border-border`, etc.
- Every interactive component must be keyboard accessible (Radix handles most of it).

## Composition

`src/composition/` holds larger components composed from the primitives above, imported as
`@clyra/ui/composition/<name>`. Each one is a folder with an `index.ts`, its parts, and
`__tests__/` (Vitest + jsdom + Testing Library: `pnpm --filter @clyra/ui test`).

- `picker`: the universal "choose from a list" popover (priority, status, assignee, labels…). See
  `docs/plan/05-composition-picker.md` for the API and what it covers.
