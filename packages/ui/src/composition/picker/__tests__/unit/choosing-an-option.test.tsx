import { render, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { describe, expect, it, vi } from "vitest";
import {
  Picker,
  PickerContent,
  PickerEmpty,
  PickerItem,
  PickerList,
  PickerSearch,
} from "../../index.ts";

const PRIORITIES = [
  ["0", "No priority"],
  ["1", "Urgent"],
  ["2", "High"],
  ["3", "Medium"],
  ["4", "Low"],
] as const;

function aPriorityPicker(props: {
  value?: string | null;
  onValueChange?: (v: string) => void;
  onOpenChange?: (open: boolean) => void;
  withSearch?: boolean;
}) {
  return (
    <Picker
      defaultOpen
      value={props.value}
      onValueChange={props.onValueChange}
      onOpenChange={props.onOpenChange}
    >
      <PickerContent label="Priority">
        {props.withSearch !== false && <PickerSearch placeholder="Set priority to…" />}
        <PickerList>
          <PickerEmpty>No matching priorities</PickerEmpty>
          {PRIORITIES.map(([v, label]) => (
            <PickerItem key={v} value={v}>
              {label}
            </PickerItem>
          ))}
        </PickerList>
      </PickerContent>
    </Picker>
  );
}

const visibleOptions = () => screen.queryAllByRole("option").map((o) => o.textContent);

describe("Picker: choosing one option", () => {
  it("opens with its labelled search focused and every option listed", async () => {
    render(aPriorityPicker({}));
    const search = screen.getByRole("combobox", { name: "Priority" });
    expect(search.getAttribute("placeholder")).toBe("Set priority to…");
    await waitFor(() => expect(document.activeElement).toBe(search));
    expect(visibleOptions()).toEqual(["No priority", "Urgent", "High", "Medium", "Low"]);
  });

  it("clicking an option picks its value", async () => {
    const user = userEvent.setup();
    const onValueChange = vi.fn();
    render(aPriorityPicker({ onValueChange }));
    await user.click(screen.getByRole("option", { name: "Urgent" }));
    expect(onValueChange).toHaveBeenCalledWith("1");
  });

  it("closes after a pick and tells the app it closed", async () => {
    const user = userEvent.setup();
    const onOpenChange = vi.fn();
    render(aPriorityPicker({ onOpenChange }));
    await user.click(screen.getByRole("option", { name: "Urgent" }));
    expect(onOpenChange).toHaveBeenLastCalledWith(false);
    await waitFor(() => expect(screen.queryByRole("option")).toBeNull());
  });

  it("arrow keys move the highlight and Enter picks the highlighted option", async () => {
    const user = userEvent.setup();
    const onValueChange = vi.fn();
    render(aPriorityPicker({ onValueChange }));
    await waitFor(() => expect(document.activeElement).toBe(screen.getByRole("combobox")));
    // Given the first option is highlighted on open, two steps down lands on High
    await user.keyboard("{ArrowDown}{ArrowDown}{Enter}");
    expect(onValueChange).toHaveBeenCalledWith("2");
  });

  it("marks the current value as checked", () => {
    render(aPriorityPicker({ value: "3" }));
    // Single choice has no ARIA checked state, so the mark is the data-checked flag
    const checked = screen.getAllByRole("option").filter((o) => o.dataset.checked === "true");
    expect(checked.map((o) => o.textContent)).toEqual(["Medium"]);
  });

  it("without a search box, has no combobox", () => {
    render(aPriorityPicker({ withSearch: false }));
    expect(screen.queryByRole("combobox")).toBeNull();
  });

  it("without a search box, the list takes focus and the keyboard still picks", async () => {
    const user = userEvent.setup();
    const onValueChange = vi.fn();
    render(aPriorityPicker({ withSearch: false, onValueChange }));
    await waitFor(() => expect(document.activeElement?.hasAttribute("cmdk-root")).toBe(true));
    await user.keyboard("{ArrowDown}{Enter}");
    expect(onValueChange).toHaveBeenCalledWith("1");
  });
});
