import tailwindcss from "@tailwindcss/vite";
import { tanstackStart } from "@tanstack/react-start/plugin/vite";
import react from "@vitejs/plugin-react";
import { defineConfig } from "vite";

// TanStack Start in SPA mode (ADR-0008): the build prerenders one static shell, which the
// Clyra server serves. All data and writes go through the Hono API and the sync engine,
// never through Start server functions.
export default defineConfig({
  plugins: [
    tanstackStart({ spa: { enabled: true } }), // must come before react()
    react(),
    tailwindcss(),
  ],
  server: {
    port: 5173,
    proxy: {
      "/api": "http://localhost:3000",
      "/sync": { target: "http://localhost:3000", ws: true },
      "/healthz": "http://localhost:3000",
    },
  },
});
