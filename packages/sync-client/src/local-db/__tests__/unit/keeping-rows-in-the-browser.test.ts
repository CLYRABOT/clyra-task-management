import { IDBFactory } from "fake-indexeddb";
import { beforeEach, describe, expect, it } from "vitest";
import { deleteLocalDbs, listLocalDbs, openLocalDb } from "../../index.ts";

const ALICE = "user-alice";
const BOB = "user-bob";
const WS = "ws-1";

describe("Local database: keeping confirmed rows in the browser", () => {
  let factory: IDBFactory;
  beforeEach(() => {
    factory = new IDBFactory();
  });
  const opened = (userId = ALICE, schemaVersion = 7, workspaceId = WS) =>
    openLocalDb({ userId, workspaceId, schemaVersion, factory });

  it("has nothing to start from before the first bootstrap was stored", async () => {
    const db = await opened();
    expect(await db?.load()).toBeNull();
  });

  it("gives back the rows and the sync cursor they were stored with", async () => {
    // Given a bootstrap stored at sync id 42
    const db = await opened();
    await db?.write({
      reset: true,
      puts: [
        { model: "team", row: { id: "t1", name: "Core" } },
        { model: "issue", row: { id: "i1", title: "Crash on save" } },
      ],
      deletes: [],
      lastSyncId: 42,
    });
    db?.close();
    // When the next visit opens it
    const next = await opened();
    const snapshot = await next?.load();
    // Then it starts from the same rows and cursor
    expect(snapshot?.lastSyncId).toBe(42);
    expect(snapshot?.rows.get("issue")).toEqual([{ id: "i1", title: "Crash on save" }]);
    expect(snapshot?.rows.get("team")).toEqual([{ id: "t1", name: "Core" }]);
  });

  it("applies later changes on top and moves the cursor with them", async () => {
    const db = await opened();
    await db?.write({
      reset: true,
      puts: [
        { model: "issue", row: { id: "i1", title: "One" } },
        { model: "issue", row: { id: "i2", title: "Two" } },
      ],
      deletes: [],
      lastSyncId: 10,
    });
    // When a rename and a deletion are stored
    await db?.write({
      puts: [{ model: "issue", row: { id: "i1", title: "One, renamed" } }],
      deletes: [{ model: "issue", id: "i2" }],
      lastSyncId: 12,
    });
    const snapshot = await db?.load();
    expect(snapshot?.lastSyncId).toBe(12);
    expect(snapshot?.rows.get("issue")).toEqual([{ id: "i1", title: "One, renamed" }]);
  });

  it("keeps rows of different models apart even when their ids match", async () => {
    const db = await opened();
    await db?.write({
      reset: true,
      puts: [
        { model: "issue", row: { id: "same", title: "An issue" } },
        { model: "project", row: { id: "same", name: "A project" } },
      ],
      deletes: [{ model: "issue", id: "other" }],
      lastSyncId: 3,
    });
    const snapshot = await db?.load();
    expect(snapshot?.rows.get("issue")).toEqual([{ id: "same", title: "An issue" }]);
    expect(snapshot?.rows.get("project")).toEqual([{ id: "same", name: "A project" }]);
  });

  it("replaces everything on a new full snapshot", async () => {
    const db = await opened();
    await db?.write({
      reset: true,
      puts: [{ model: "issue", row: { id: "gone", title: "Old" } }],
      deletes: [],
      lastSyncId: 5,
    });
    await db?.write({
      reset: true,
      puts: [{ model: "issue", row: { id: "new", title: "New" } }],
      deletes: [],
      lastSyncId: 90,
    });
    const snapshot = await db?.load();
    expect(snapshot?.rows.get("issue")).toEqual([{ id: "new", title: "New" }]);
  });

  it("doesn't start from data stored by another sync schema", async () => {
    // Given rows stored by the previous app version's schema
    const old = await opened(ALICE, 6);
    await old?.write({
      reset: true,
      puts: [{ model: "issue", row: { id: "i1" } }],
      deletes: [],
      lastSyncId: 8,
    });
    old?.close();
    // When the new version opens the database, it must bootstrap again
    const current = await opened(ALICE, 7);
    expect(await current?.load()).toBeNull();
  });

  it("keeps each account's copy of a workspace separate", async () => {
    const alice = await opened(ALICE);
    await alice?.write({
      reset: true,
      puts: [{ model: "issue", row: { id: "private" } }],
      deletes: [],
      lastSyncId: 4,
    });
    const bob = await opened(BOB);
    expect(await bob?.load()).toBeNull();
  });

  it("deletes every local copy on sign-out", async () => {
    const a = await opened(ALICE, 7, "ws-1");
    const b = await opened(ALICE, 7, "ws-2");
    for (const db of [a, b])
      await db?.write({
        reset: true,
        puts: [{ model: "issue", row: { id: "i" } }],
        deletes: [],
        lastSyncId: 1,
      });
    // When the user signs out (their open connections close as the delete asks them to)
    await deleteLocalDbs({ factory });
    expect(await listLocalDbs(factory)).toEqual([]);
    expect(await (await opened(ALICE, 7, "ws-1"))?.load()).toBeNull();
  });

  it("deletes another account's copies when a different user signs in", async () => {
    await opened(ALICE);
    await opened(BOB);
    await deleteLocalDbs({ keepUserId: BOB, factory });
    expect((await listLocalDbs(factory)).map((e) => e.userId)).toEqual([BOB]);
  });

  it("keeps nothing when the browser has no IndexedDB", async () => {
    // Node has no global indexedDB: the engine then works from memory only
    expect(await openLocalDb({ userId: ALICE, workspaceId: WS, schemaVersion: 7 })).toBeNull();
  });
});
