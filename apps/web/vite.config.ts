import tailwindcss from "@tailwindcss/vite";
import { tanstackStart } from "@tanstack/react-start/plugin/vite";
import react from "@vitejs/plugin-react";
import { defineConfig } from "vite";
import { rustFirst } from "./dev/rust-first.ts";

// TanStack Start in SPA mode (ADR-0008): the build prerenders one static shell, which the
// Clyra server serves. All data and writes go through the Hono API and the sync engine,
// never through Start server functions.
// CLYRA_API_URL points the dev proxy at another API, and VITE_CACHE_DIR gives a second dev server
// its own dependency cache, so a second stack on other ports never disturbs the main one.
const api = process.env.CLYRA_API_URL ?? "http://localhost:3000";
// The Rust server `pnpm dev` also starts (plan 09): tried first for the routes that moved to it.
const rust = process.env.CLYRA_RUST_URL ?? "http://localhost:3001";

export default defineConfig({
  cacheDir: process.env.VITE_CACHE_DIR,
  plugins: [
    tanstackStart({ spa: { enabled: true } }), // must come before react()
    react(),
    tailwindcss(),
    rustFirst(rust, api),
  ],
  // The SPA-shell prerender step runs a temporary preview server. Bind it to an explicit
  // IPv4 address: inside containers "localhost" can resolve differently for server and client.
  preview: { host: "127.0.0.1" },
  server: {
    port: 5183,
    allowedHosts: ["clyra.geeks-soft.uz"],
    proxy: {
      "/api": api,
      // Its WebSocket (/sync/ws) goes through rustFirst, which falls back to this same API.
      "/sync": api,
      "/collab": { target: api, ws: true },
      "/healthz": api,
      "/uploads": api,
    },
  },
});
