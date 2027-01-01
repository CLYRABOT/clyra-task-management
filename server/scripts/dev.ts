/**
 * `pnpm dev` runs this: the Rust server on port 3001, from the same `.env` as the Node server,
 * for the routes that moved to it (plan 09). Vite tries it first for those routes and falls back
 * to Node, so without Cargo this only says so and the app still works.
 */
import { spawn, spawnSync } from "node:child_process";

const port = process.env.CLYRA_RUST_PORT ?? "3001";

if (spawnSync("cargo", ["--version"], { stdio: "ignore", shell: true }).status !== 0) {
  console.log("cargo isn't installed: the Rust server doesn't run, and Node answers every route.");
  process.exit(0);
}

const args = ["run", "--quiet", "--bin", "clyra", "--"];
const child = spawn("cargo", [...args, "--env-file-if-exists", "../.env", "--port", port], {
  stdio: "inherit",
  shell: process.platform === "win32",
});
for (const signal of ["SIGINT", "SIGTERM"] as const) process.on(signal, () => child.kill(signal));
child.on("exit", (code) => process.exit(code ?? 0));
