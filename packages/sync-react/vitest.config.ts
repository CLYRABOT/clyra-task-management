import { defineConfig } from "vitest/config";

// Hooks are rendered with Testing Library in jsdom.
export default defineConfig({
  test: {
    environment: "jsdom",
    include: ["src/**/*.test.{ts,tsx}"],
  },
});
