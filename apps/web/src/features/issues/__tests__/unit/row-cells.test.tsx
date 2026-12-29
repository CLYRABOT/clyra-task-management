import type { SyncedIssue } from "@clyra/domain";
import { act, fireEvent, render, screen } from "@testing-library/react";
import { describe, expect, it } from "vitest";
import { EstimateCell, PriorityCell } from "../../components/issue-card-pickers.tsx";

const anIssue = (patch: Partial<SyncedIssue> = {}) =>
  ({
    id: "issue-1",
    workspaceId: "ws-1",
    teamId: "team-1",
    priority: 1,
    estimate: 3,
    ...patch,
  }) as SyncedIssue;

const pickerTriggers = () => document.querySelectorAll("[data-slot=picker-trigger]");

describe("Issue row cells: pickers mount when someone reaches for them", () => {
  it("shows the value without mounting a picker until then", () => {
    // Given a list row's priority and estimate cells nobody has touched
    render(
      <>
        <PriorityCell issue={anIssue()} />
        <EstimateCell issue={anIssue()} />
      </>,
    );
    // Then they show their values as buttons, but no picker exists yet
    expect(screen.getByRole("button", { name: "Priority: Urgent" })).toBeTruthy();
    expect(screen.getByRole("button", { name: "Estimate: 3" })).toBeTruthy();
    expect(pickerTriggers()).toHaveLength(0);
  });

  it("opens the picker with one click, even when the pointer never rested on the cell", async () => {
    // Given an untouched cell (a tap on a touch screen sends no hover first)
    render(<PriorityCell issue={anIssue()} />);
    // When it is clicked once
    act(() => {
      fireEvent.click(screen.getByRole("button", { name: "Priority: Urgent" }));
    });
    // Then the priority picker opens
    expect(await screen.findByPlaceholderText("Set priority to…")).toBeTruthy();
  });

  it("keeps keyboard focus on the cell when focus brings the picker in", () => {
    // Given an untouched cell
    render(<PriorityCell issue={anIssue()} />);
    // When the keyboard moves focus onto it
    act(() => {
      screen.getByRole("button", { name: "Priority: Urgent" }).focus();
    });
    // Then the picker is mounted and its trigger, the same button, has focus, so Enter opens it
    const trigger = screen.getByRole("button", { name: "Priority: Urgent" });
    expect(trigger.getAttribute("data-slot")).toBe("picker-trigger");
    expect(document.activeElement).toBe(trigger);
  });

  it("brings the picker in when the pointer moves over the cell", () => {
    render(<PriorityCell issue={anIssue()} />);
    fireEvent.pointerOver(screen.getByRole("button", { name: "Priority: Urgent" }));
    expect(pickerTriggers()).toHaveLength(1);
  });
});
