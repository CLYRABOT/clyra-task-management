import { render, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import type { ReactNode } from "react";
import { describe, expect, it, vi } from "vitest";
import {
  Picker,
  PickerContent,
  PickerItem,
  PickerList,
  PickerSearch,
  PickerTrigger,
} from "../../index.ts";

function aPriorityPill({
  value,
  onValueChange = () => {},
}: {
  value: string | null;
  onValueChange?: (v: string) => void;
}) {
  return (
    <Picker value={value} onValueChange={onValueChange}>
      <PickerTrigger tooltip="Set priority" shortcut="P" placeholder={value === null}>
        {value === null ? "Set priority" : value}
      </PickerTrigger>
      <PickerContent label="Priority">
        <PickerSearch placeholder="Set priority to…" shortcut="P" />
        <PickerList>
          <PickerItem value="Urgent">Urgent</PickerItem>
          <PickerItem value="High">High</PickerItem>
        </PickerList>
      </PickerContent>
    </Picker>
  );
}

function aOneOptionPicker(trigger: ReactNode) {
  return (
    <Picker>
      {trigger}
      <PickerContent>
        <PickerList>
          <PickerItem value="a">A</PickerItem>
        </PickerList>
      </PickerContent>
    </Picker>
  );
}

describe("Picker: the trigger button", () => {
  it("clicking it opens the picker and announces it expanded", async () => {
    const user = userEvent.setup();
    render(aPriorityPill({ value: null }));
    const trigger = screen.getByRole("button", { name: "Set priority" });
    expect(trigger.getAttribute("aria-expanded")).toBe("false");
    await user.click(trigger);
    expect(trigger.getAttribute("aria-expanded")).toBe("true");
  });

  it("after a pick, reports the value and gives focus back to the trigger", async () => {
    const user = userEvent.setup();
    const onValueChange = vi.fn();
    render(aPriorityPill({ value: null, onValueChange }));
    const trigger = screen.getByRole("button", { name: "Set priority" });
    await user.click(trigger);
    await user.click(screen.getByRole("option", { name: "High" }));
    expect(onValueChange).toHaveBeenCalledWith("High");
    await waitFor(() => expect(document.activeElement).toBe(trigger));
  });

  it("opens from the keyboard with Tab and Enter", async () => {
    const user = userEvent.setup();
    render(aPriorityPill({ value: null }));
    await user.tab();
    await user.keyboard("{Enter}");
    expect(screen.getAllByRole("option")).toHaveLength(2);
  });

  it("is marked as a placeholder only while nothing is chosen", () => {
    const { rerender } = render(aPriorityPill({ value: null }));
    const trigger = screen.getByRole("button");
    expect(trigger.dataset.placeholder).toBe("true");
    rerender(aPriorityPill({ value: "High" }));
    expect(trigger.dataset.placeholder).toBeUndefined();
  });

  it("announces its single-key shortcut to assistive tech", () => {
    render(aPriorityPill({ value: null }));
    expect(screen.getByRole("button").getAttribute("aria-keyshortcuts")).toBe("P");
  });

  it("hovering shows a tooltip naming the action and its shortcut", async () => {
    const user = userEvent.setup();
    render(aPriorityPill({ value: null }));
    await user.hover(screen.getByRole("button"));
    const tip = await screen.findByRole("tooltip");
    expect(tip.textContent).toContain("Set priority");
    expect(tip.textContent).toContain("P");
  });

  it("hides the tooltip while the picker is open", async () => {
    const user = userEvent.setup();
    render(aPriorityPill({ value: null }));
    const trigger = screen.getByRole("button");
    await user.hover(trigger);
    await screen.findByRole("tooltip");
    await user.click(trigger);
    await waitFor(() => expect(screen.queryByRole("tooltip")).toBeNull());
  });

  describe("a two-key sequence shortcut", () => {
    const teamsTrigger = (
      <PickerTrigger tooltip="Change teams" shortcut={["P", "T"]}>
        Teams
      </PickerTrigger>
    );

    it("isn't announced as aria-keyshortcuts, which only lists alternatives", () => {
      render(aOneOptionPicker(teamsTrigger));
      expect(screen.getByRole("button", { name: "Teams" }).hasAttribute("aria-keyshortcuts")).toBe(
        false,
      );
    });

    it("reads as “P then T” in the tooltip", async () => {
      const user = userEvent.setup();
      render(aOneOptionPicker(teamsTrigger));
      await user.hover(screen.getByRole("button", { name: "Teams" }));
      expect((await screen.findByRole("tooltip")).textContent).toContain("PthenT");
    });
  });

  describe("the caller's own element as trigger", () => {
    it("renders the caller's element, which opens the picker", async () => {
      const user = userEvent.setup();
      render(
        aOneOptionPicker(
          <PickerTrigger asChild>
            <a href="#cell">Cell</a>
          </PickerTrigger>,
        ),
      );
      const cell = screen.getByRole("link", { name: "Cell" });
      expect(cell.tagName).toBe("A");
      await user.click(cell);
      expect(screen.getByRole("option", { name: "A" })).toBeTruthy();
    });

    it("keeps only the caller's class names, without the trigger's own look", () => {
      render(
        aOneOptionPicker(
          <PickerTrigger asChild className="cell">
            <a href="#cell">Cell</a>
          </PickerTrigger>,
        ),
      );
      expect(screen.getByRole("link", { name: "Cell" }).className).toBe("cell");
    });
  });

  describe("inside a form", () => {
    function aFormWithTwoPickers(onSubmit: (e: { preventDefault: () => void }) => void) {
      return (
        <form onSubmit={onSubmit}>
          {aOneOptionPicker(
            <PickerTrigger asChild>
              {/* biome-ignore lint/a11y/useButtonType: the trigger must supply type="button" itself */}
              <button className="pill">Priority</button>
            </PickerTrigger>,
          )}
          <Picker>
            <PickerTrigger>Status</PickerTrigger>
            <PickerContent>
              <PickerList>
                <PickerItem value="b">B</PickerItem>
              </PickerList>
            </PickerContent>
          </Picker>
        </form>
      );
    }

    it("gives the caller's own button type=button so it can't submit", () => {
      render(aFormWithTwoPickers((e) => e.preventDefault()));
      expect(screen.getByRole("button", { name: "Priority" }).getAttribute("type")).toBe("button");
    });

    it("opening either picker never submits the form", async () => {
      const user = userEvent.setup();
      const onSubmit = vi.fn((e: { preventDefault: () => void }) => e.preventDefault());
      render(aFormWithTwoPickers(onSubmit));
      await user.click(screen.getByRole("button", { name: "Priority" }));
      expect(screen.getByRole("option", { name: "A" })).toBeTruthy();
      await user.keyboard("{Escape}");
      await user.click(screen.getByRole("button", { name: "Status" }));
      expect(onSubmit).not.toHaveBeenCalled();
    });
  });
});
