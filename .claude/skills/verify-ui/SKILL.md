---

name: verify-ui
description: Visually verify Clyra web screens by driving the running app with Playwright, taking screenshots and reviewing them. Use after UI changes, when asked to "show", "screenshot" or "check how it looks".
---

# Verify UI

1. Make sure the stack is up: `curl -s localhost:3000/healthz`, and `curl -s -o /dev/null -w "%{http_code}" localhost:5173/login`
   should return 200. If not, ask the user to run `pnpm dev`, or start it in the background yourself.
2. Write a throwaway Playwright script in the session scratchpad (not the repo) that signs up a unique user
   (`ui.<timestamp>@example.com`), walks to the screen, and saves screenshots at 1440×900, and at 390×844 for mobile
   checks. Run it from the repo root so `@playwright/test` resolves: copy it in, run `node`, delete it.
3. Read every screenshot. Check alignment, spacing rhythm, truncation, contrast, empty, error and loading states,
   and that the logo is the original artwork.
4. Fix issues, re-shoot, then report what you saw with the screenshot paths.

Turn durable flows into `e2e/*.spec.ts`; screenshots are for review only.
