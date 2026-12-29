import { type CollectionLike, type RowSource, rowSource } from "@clyra/sync-client";
import { act, cleanup, render, screen } from "@testing-library/react";
import { afterEach, describe, expect, it } from "vitest";
import { sameFields, sameMap, useRow, useRows, useRowsBy, useRowsByIds } from "../../index.ts";

type Issue = { id: string; teamId: string; title: string };
type Source = RowSource<Issue>;

function aPool(rows: Issue[]) {
  const map = new Map(rows.map((r) => [r.id, r]));
  const listeners = new Set<(c: { key: string }[]) => void>();
  const collection: CollectionLike<Issue> = {
    get: (id) => map.get(id),
    get toArray() {
      return [...map.values()];
    },
    subscribeChanges(cb) {
      listeners.add(cb);
      return { unsubscribe: () => listeners.delete(cb) };
    },
  };
  /** A delta or an optimistic edit landing in the pool. */
  const change = (...put: Issue[]) =>
    act(() => {
      for (const r of put) map.set(r.id, r);
      for (const l of listeners) l(put.map((r) => ({ key: r.id })));
    });
  return { issues: rowSource(collection), change };
}

const renders = { count: 0 };

function IssueTitle({ issues, id }: { issues: Source; id: string }) {
  renders.count++;
  return <h1>{useRow(issues, id)?.title}</h1>;
}

function TeamTitles({ issues, teamId }: { issues: Source; teamId: string }) {
  renders.count++;
  const rows = useRows(issues, (all) => all.filter((i) => i.teamId === teamId), [teamId]);
  return <p>{rows.map((r) => r.title).join(", ")}</p>;
}

function TeamList({ issues, teamId }: { issues: Source; teamId: string }) {
  renders.count++;
  const rows = useRowsBy(issues, "teamId", teamId);
  return (
    <ul aria-label={teamId}>
      {[...rows]
        .sort((a, b) => a.id.localeCompare(b.id))
        .map((r) => (
          <li key={r.id}>{r.title}</li>
        ))}
    </ul>
  );
}

const eng1 = { id: "e1", teamId: "eng", title: "Fix login" };
const eng2 = { id: "e2", teamId: "eng", title: "Add SSO" };
const des1 = { id: "d1", teamId: "design", title: "New icons" };

const items = (team: string) =>
  [...screen.getByRole("list", { name: team }).querySelectorAll("li")].map((li) => li.textContent);

afterEach(() => {
  cleanup();
  renders.count = 0;
});

describe("Components wake only for the rows they show", () => {
  it("an issue view shows the issue's new title when it changes", () => {
    const { issues, change } = aPool([eng1, eng2]);
    render(<IssueTitle issues={issues} id="e1" />);
    change({ ...eng1, title: "Fix login on Safari" });
    expect(screen.getByRole("heading").textContent).toBe("Fix login on Safari");
  });

  it("an issue view doesn't re-render when another issue changes", () => {
    const { issues, change } = aPool([eng1, eng2]);
    render(<IssueTitle issues={issues} id="e1" />);
    change({ ...eng2, title: "Add SAML" });
    expect(renders.count).toBe(1);
  });

  it("a filtered list doesn't re-render when an issue outside it changes", () => {
    const { issues, change } = aPool([eng1, eng2, des1]);
    render(<TeamTitles issues={issues} teamId="eng" />);
    change({ ...des1, title: "Newer icons" });
    expect(renders.count).toBe(1);
    change({ ...eng2, title: "Add SAML" });
    expect(renders.count).toBe(2);
    expect(screen.getByText("Fix login, Add SAML")).toBeTruthy();
  });

  it("a team's list picks up an issue moved into the team and drops one moved out", () => {
    const { issues, change } = aPool([eng1, eng2, des1]);
    render(
      <>
        <TeamList issues={issues} teamId="eng" />
        <TeamList issues={issues} teamId="design" />
      </>,
    );
    change({ ...des1, teamId: "eng" });
    expect(items("eng")).toEqual(["New icons", "Fix login", "Add SSO"]);
    expect(items("design")).toEqual([]);
  });

  it("a team's list doesn't re-render when another team's issue changes", () => {
    const { issues, change } = aPool([eng1, des1]);
    render(<TeamList issues={issues} teamId="eng" />);
    change({ ...des1, title: "Newer icons" });
    expect(renders.count).toBe(1);
  });
});

function Related({ issues, ids }: { issues: Source; ids: string[] }) {
  renders.count++;
  return (
    <p>
      {useRowsByIds(issues, ids)
        .map((r) => r.title)
        .join(", ")}
    </p>
  );
}

describe("Related issues by id", () => {
  it("shows the related issues in order and wakes only when one of them changes", () => {
    const { issues, change } = aPool([eng1, eng2, des1]);
    render(<Related issues={issues} ids={["d1", "e1", "missing"]} />);
    expect(screen.getByText("New icons, Fix login")).toBeTruthy();
    change({ ...eng2, title: "Add SAML" });
    expect(renders.count).toBe(1);
    change({ ...des1, title: "Newer icons" });
    expect(screen.getByText("Newer icons, Fix login")).toBeTruthy();
  });
});

describe("Comparing computed results", () => {
  it("treats count maps with the same counts as unchanged", () => {
    const a = new Map([["p1", { total: 3, done: 1 }]]);
    const b = new Map([["p1", { total: 3, done: 1 }]]);
    const c = new Map([["p1", { total: 3, done: 2 }]]);
    expect(sameMap(a, b, sameFields)).toBe(true);
    expect(sameMap(a, c, sameFields)).toBe(false);
  });
});
