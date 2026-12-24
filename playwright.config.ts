import { defineConfig, devices } from "@playwright/test";

/**
 * End-to-end tests against the real stack (API + web dev server + Postgres).
 * `pnpm e2e` reuses servers already running from `pnpm dev`, or starts them.
 */
export default defineConfig({
  testDir: "./e2e",
  fullyParallel: true,
  // Every worker drives a browser against one shared dev stack (API, Vite, collab, Postgres).
  // Past a few at once they starve each other and time out, and the runs get slower, not faster.
  workers: 4,
  forbidOnly: Boolean(process.env.CI),
  retries: process.env.CI ? 1 : 0,
  reporter: process.env.CI ? "github" : "list",
  use: {
    baseURL: process.env.E2E_BASE_URL ?? "http://localhost:5173",
    trace: "retain-on-failure",
    screenshot: "only-on-failure",
  },
  projects: [
    {
      name: "chromium",
      testIgnore: /latency\.spec\.ts/,
      use: { ...devices["Desktop Chrome"], viewport: { width: 1440, height: 900 } },
    },
    {
      // Timing checks run alone, after everything else, so parallel tests don't skew them.
      name: "latency",
      testMatch: /latency\.spec\.ts/,
      dependencies: ["chromium"],
      use: { ...devices["Desktop Chrome"], viewport: { width: 1440, height: 900 } },
    },
  ],
  webServer: {
    command: "pnpm dev",
    url: "http://localhost:5173/login",
    reuseExistingServer: true,
    timeout: 120_000,
  },
});
