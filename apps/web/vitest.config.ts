import react from "@vitejs/plugin-react";
import { defineConfig } from "vitest/config";

// Unit and component tests. Kept apart from vite.config.ts so the TanStack Start plugin
// (routing, prerender) doesn't run under Vitest.
export default defineConfig({
  plugins: [react()],
  test: {
    environment: "jsdom",
    include: ["src/**/*.test.{ts,tsx}", "dev/**/*.test.ts"],
    setupFiles: ["./vitest.setup.ts"],
    css: false,
  },
});
