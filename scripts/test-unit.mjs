// Unit tests only: runs every package's Vitest suite with the database and Redis variables
// removed, so integration tests skip themselves. Used by the pre-push hook.
import { spawnSync } from "node:child_process";

const env = { ...process.env };
delete env.DATABASE_URL;
delete env.REDIS_URL;
const res = spawnSync("pnpm", ["turbo", "run", "test", ...process.argv.slice(2)], {
  stdio: "inherit",
  env,
  shell: process.platform === "win32",
});
process.exit(res.status ?? 1);
