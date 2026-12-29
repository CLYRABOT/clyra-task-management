import { render, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { describe, expect, it, vi } from "vitest";
import {
  Picker,
  PickerContent,
  PickerItem,
  PickerList,
  PickerSearch,
  PickerTrigger,
} from "../../index.ts";

function PriorityPicker({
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

describe("PickerTrigger", () => {
  it("is a button that opens the picker, and is restored after a pick", async () => {
    const user = userEvent.setup();
    const onValueChange = vi.fn();
    render(<PriorityPicker value={null} onValueChange={onValueChange} />);
    const trigger = screen.getByRole("button", { name: "Set priority" });
    expect(trigger.getAttribute("aria-expanded")).toBe("false");
    await user.click(trigger);
    expect(trigger.getAttribute("aria-expanded")).toBe("true");
    await user.click(screen.getByRole("option", { name: "High" }));
    expect(onValueChange).toHaveBeenCalledWith("High");
    await waitFor(() => expect(document.activeElement).toBe(trigger));
  });

  it("opens from the keyboard", async () => {
    const user = userEvent.setup();
    render(<PriorityPicker value={null} />);
    await user.tab();
    await user.keyboard("{Enter}");
    expect(screen.getAllByRole("option")).toHaveLength(2);
  });

  it("looks muted while nothing is chosen", () => {
    const { rerender } = render(<PriorityPicker value={null} />);
    const trigger = screen.getByRole("button");
    expect(trigger.dataset.placeholder).toBe("true");
    expect(trigger.className).toContain("text-muted-foreground");
    rerender(<PriorityPicker value="High" />);
    expect(trigger.dataset.placeholder).toBeUndefined();
    expect(trigger.className).toContain("text-foreground");
  });

  it("announces its shortcut", () => {
    render(<PriorityPicker value={null} />);
    expect(screen.getByRole("button").getAttribute("aria-keyshortcuts")).toBe("P");
  });

  it("shows a tooltip with the shortcut on hover, but not while open", async () => {
    const user = userEvent.setup();
    render(<PriorityPicker value={null} />);
    const trigger = screen.getByRole("button");
    await user.hover(trigger);
    const tip = await screen.findByRole("tooltip");
    expect(tip.textContent).toContain("Set priority");
    expect(tip.textContent).toContain("P");
    await user.click(trigger);
    await waitFor(() => expect(screen.queryByRole("tooltip")).toBeNull());
  });

  it("shows a key sequence as “P then T”", async () => {
    const user = userEvent.setup();
    render(
      <Picker>
        <PickerTrigger tooltip="Change teams" shortcut={["P", "T"]}>
          Teams
        </PickerTrigger>
        <PickerContent>
          <PickerList>
            <PickerItem value="a">A</PickerItem>
          </PickerList>
        </PickerContent>
      </Picker>,
    );
    const trigger = screen.getByRole("button", { name: "Teams" });
    expect(trigger.hasAttribute("aria-keyshortcuts")).toBe(false);
    await user.hover(trigger);
    expect((await screen.findByRole("tooltip")).textContent).toContain("PthenT");
  });

  it("can render the caller's element", async () => {
    const user = userEvent.setup();
    render(
      <Picker>
        <PickerTrigger asChild className="cell">
          <a href="#cell">Cell</a>
        </PickerTrigger>
        <PickerContent>
          <PickerList>
            <PickerItem value="a">A</PickerItem>
          </PickerList>
        </PickerContent>
      </Picker>,
    );
    const cell = screen.getByRole("link", { name: "Cell" });
    expect(cell.tagName).toBe("A");
    expect(cell.className).toBe("cell");
    await user.click(cell);
    expect(screen.getByRole("option", { name: "A" })).toBeTruthy();
  });

  it("never submits the form it sits in, also with the caller's own button", async () => {
    const user = userEvent.setup();
    const onSubmit = vi.fn((e: { preventDefault: () => void }) => e.preventDefault());
    render(
      <form onSubmit={onSubmit}>
        <Picker>
          <PickerTrigger asChild>
            {/* biome-ignore lint/a11y/useButtonType: the trigger must supply type="button" itself */}
            <button className="pill">Priority</button>
          </PickerTrigger>
          <PickerContent>
            <PickerList>
              <PickerItem value="a">A</PickerItem>
            </PickerList>
          </PickerContent>
        </Picker>
        <Picker>
          <PickerTrigger>Status</PickerTrigger>
          <PickerContent>
            <PickerList>
              <PickerItem value="b">B</PickerItem>
            </PickerList>
          </PickerContent>
        </Picker>
      </form>,
    );
    const pill = screen.getByRole("button", { name: "Priority" });
    expect(pill.getAttribute("type")).toBe("button");
    await user.click(pill);
    expect(screen.getByRole("option", { name: "A" })).toBeTruthy();
    await user.keyboard("{Escape}");
    await user.click(screen.getByRole("button", { name: "Status" }));
    expect(onSubmit).not.toHaveBeenCalled();
  });
});
