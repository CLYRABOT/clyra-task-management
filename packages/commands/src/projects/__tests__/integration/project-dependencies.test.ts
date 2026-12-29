import { createDb, runMigrations } from "@clyra/db";
import { newId } from "@clyra/domain";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { createProjectDependency, deleteProjectDependency } from "../../../index.ts";
import { outcome } from "../../../testing/index.ts";
import { aPlanningWorld, type PlanningWorld } from "./project-world.ts";

const url = process.env.DATABASE_URL ?? "";

describe.skipIf(!url)("Projects: blocking dependencies", () => {
  const { db, pool } = createDb(url || "postgres://unused");
  let w: PlanningWorld;

  beforeAll(async () => {
    await runMigrations(url);
    w = await aPlanningWorld(db);
  });
  afterAll(() => pool.end());

  /** `projectId` is blocked by `blockedById`, as the owner says. */
  const block = (projectId: string, blockedById: string) =>
    createProjectDependency(w.owner.as, w.ws, { id: newId(), projectId, blockedById });

  it("refuses a dependency that would close a loop", async () => {
    // Given A blocked by B, and B blocked by C
    const [a, b, c] = [await w.aProject(), await w.aProject(), await w.aProject()];
    await block(a.id, b.id);
    await block(b.id, c.id);
    // Then C can't be blocked by A
    expect(await outcome(block(c.id, a.id))).toBe("conflict");
  });

  it("refuses a project blocking itself", async () => {
    const a = await w.aProject();
    expect(await outcome(block(a.id, a.id))).toBe("validation");
  });

  it("refuses the same dependency twice", async () => {
    const [a, b] = [await w.aProject(), await w.aProject()];
    await block(a.id, b.id);
    expect(await outcome(block(a.id, b.id))).toBe("conflict");
  });

  it("hides dependencies from outsiders", async () => {
    const [a, c] = [await w.aProject(), await w.aProject()];
    const dependency = await block(a.id, c.id);
    expect(await outcome(deleteProjectDependency(w.outsider.as, w.ws, dependency.id))).toBe(
      "not_found",
    );
  });

  it("lets members remove a dependency", async () => {
    const [a, c] = [await w.aProject(), await w.aProject()];
    const dependency = await block(a.id, c.id);
    expect(await outcome(deleteProjectDependency(w.member.as, w.ws, dependency.id))).toBe("ok");
  });
});
