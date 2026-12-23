---

name: ui-component
description: Add or change a design-system component in packages/ui (shadcn/ui + Tailwind v4 + Radix), including the post-install fixes this monorepo needs. Use when the web app needs a UI primitive that @clyra/ui doesn't have yet.
---

# Design-system component

1. Check whether it already exists: `ls packages/ui/src/components`.
2. Add it with the shadcn CLI:

   ```sh
   cd packages/ui && pnpm dlx shadcn@latest add <component> -y   # add -o to overwrite existing deps like label
   sed -i 's#from "cn"#from "../lib/utils.ts"#' src/components/*.tsx
   sed -i -E 's#from "@clyra/ui/components/([a-z-]+)"#from "./\1.tsx"#' src/components/*.tsx
   git diff --stat package.json   # remove `cn` / `next-themes` if the CLI added them: pnpm remove cn next-themes
   ```
3. Custom components (no shadcn equivalent) follow the shadcn shape: function components, `data-slot`, `cn()` for
   className merging, cva for variants, Radix for behaviour, tokens instead of raw colors.
4. Re-export library helpers the apps need (e.g. `toast` from `sonner.tsx`) so apps don't depend on the libraries
   directly.
5. Run `pnpm --filter @clyra/ui typecheck` and `pnpm lint`.
