/**
 * Runs the parity suite against both servers (plan 09 R1.8): starts the Node server and the Rust
 * one on the same database with the same throwaway secret, waits until both are ready, then runs
 * every case against each. Fails if either server fails a case.
 *
 *   DATABASE_URL=postgres://… node scripts/run.ts [node] [rust]
 *
 * Both run with CLYRA_ROLE=web, so no jobs start. The Rust binary is built first and started
 * directly; set CARGO_TARGET_DIR (relative to server/) when another build holds the default one.
 */
import { type ChildProcess, spawn, spawnSync } from "node:child_process";
import { randomBytes } from "node:crypto";
import { createServer } from "node:net";
import { dirname, resolve } from "node:path";
import { fileURLToPath } from "node:url";

const here = dirname(fileURLToPath(import.meta.url));
const parity = resolve(here, "..");
const serverDir = resolve(parity, "..");
const root = resolve(serverDir, "..");

const databaseUrl = process.env.DATABASE_URL;
if (!databaseUrl) {
  console.error("DATABASE_URL is required");
  process.exit(2);
}
const wanted = process.argv.slice(2).filter((a) => a === "node" || a === "rust");
const targets = wanted.length > 0 ? wanted : ["node", "rust"];
const secret = randomBytes(32).toString("hex");

function freePort(): Promise<number> {
  return new Promise((ok, fail) => {
    const s = createServer();
    s.once("error", fail);
    s.listen(0, "127.0.0.1", () => {
      const address = s.address();
      s.close(() => (typeof address === "object" && address ? ok(address.port) : fail()));
    });
  });
}

const children: ChildProcess[] = [];
function stopAll() {
  for (const c of children) if (c.exitCode === null) c.kill();
}
process.on("exit", stopAll);
process.on("SIGINT", () => process.exit(130));

function start(name: string, command: string, args: string[], port: number, cwd: string) {
  // No cache: both fall back to memory, so one server's cached answers can't serve the other.
  const { REDIS_URL: _redis, ...inherited } = process.env;
  const child = spawn(command, args, {
    cwd,
    env: {
      ...inherited,
      NODE_ENV: "test",
      CLYRA_ROLE: "web",
      CLYRA_PORT: String(port),
      CLYRA_URL: `http://localhost:${port}`,
      CLYRA_SECRET_KEY: secret,
      CLYRA_VERSION: "parity",
      DATABASE_URL: databaseUrl,
      LOG_LEVEL: "warn",
      RUST_LOG: "warn",
    },
    stdio: ["ignore", "inherit", "inherit"],
  });
  child.once("exit", (code) => {
    if (code !== null && code !== 0) console.error(`${name} server exited with ${code}`);
  });
  children.push(child);
  return child;
}

async function ready(name: string, url: string, child: ChildProcess, ms = 120_000) {
  const until = Date.now() + ms;
  while (Date.now() < until) {
    if (child.exitCode !== null) throw new Error(`${name} server stopped before it was ready`);
    const ok = await fetch(`${url}/readyz`).then(
      (r) => r.ok,
      () => false,
    );
    if (ok) return;
    await new Promise((r) => setTimeout(r, 250));
  }
  throw new Error(`${name} server wasn't ready within ${ms / 1000} s`);
}

async function launch(target: string) {
  const port = await freePort();
  const url = `http://localhost:${port}`;
  if (target === "node") {
    const child = start(
      "node",
      process.execPath,
      ["src/main.ts"],
      port,
      resolve(root, "apps/server"),
    );
    await ready("node", url, child);
    return url;
  }
  const targetDir = resolve(serverDir, process.env.CARGO_TARGET_DIR ?? "target");
  const built = spawnSync("cargo", ["build", "--quiet", "--locked", "--bin", "clyra"], {
    cwd: serverDir,
    env: { ...process.env, CARGO_TARGET_DIR: targetDir },
    stdio: "inherit",
  });
  if (built.status !== 0) throw new Error("the Rust server didn't build");
  const binary = resolve(targetDir, "debug", process.platform === "win32" ? "clyra.exe" : "clyra");
  const child = start("rust", binary, [], port, serverDir);
  await ready("rust", url, child);
  return url;
}

let failed: string[] = [];
try {
  for (const target of targets) {
    const url = await launch(target);
    console.log(`\n==> Parity cases against the ${target} server (${url})`);
    const run = spawnSync(
      process.execPath,
      [resolve(root, "node_modules/vitest/vitest.mjs"), "run"],
      {
        cwd: parity,
        env: {
          ...process.env,
          PARITY_URL: url,
          CLYRA_SECRET_KEY: secret,
          DATABASE_URL: databaseUrl,
        },
        stdio: "inherit",
      },
    );
    if (run.status !== 0) failed = [...failed, target];
    stopAll();
  }
} catch (err) {
  console.error((err as Error).message);
  failed = [...failed, "setup"];
}
stopAll();
if (failed.length > 0) {
  console.error(`\nParity failed for: ${failed.join(", ")}`);
  process.exit(1);
}
console.log(`\nParity holds for: ${targets.join(", ")}`);
