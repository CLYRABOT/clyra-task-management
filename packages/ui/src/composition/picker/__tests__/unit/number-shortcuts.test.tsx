import { render, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { describe, expect, it, vi } from "vitest";
import { Picker, PickerContent, PickerItem, PickerList, PickerSearch } from "../../index.ts";

/** Backlog, Todo and In Progress under the digits 1, 2 and 3. */
function aStatusPicker({
  onValueChange = () => {},
  disabled,
}: {
  onValueChange?: (v: string) => void;
  disabled?: string;
}) {
  return (
    <Picker defaultOpen onValueChange={onValueChange}>
      <PickerContent label="Status">
        <PickerSearch placeholder="Change status…" shortcut="S" />
        <PickerList>
          {["Backlog", "Todo", "In Progress"].map((name, i) => (
            <PickerItem
              key={name}
              value={name}
              shortcut={String(i + 1)}
              disabled={disabled === name}
            >
              {name}
            </PickerItem>
          ))}
        </PickerList>
      </PickerContent>
    </Picker>
  );
}

const focusedSearch = async () => {
  const search = screen.getByRole("combobox");
  await waitFor(() => expect(document.activeElement).toBe(search));
  return search as HTMLInputElement;
};

describe("Picker: picking by number", () => {
  it("shows each option's digit", () => {
    render(aStatusPicker({}));
    expect(screen.getByRole("option", { name: /Todo/ }).textContent).toBe("Todo2");
  });

  it("a digit picks its option while the search is empty", async () => {
    const user = userEvent.setup();
    const onValueChange = vi.fn();
    render(aStatusPicker({ onValueChange }));
    await focusedSearch();
    await user.keyboard("3");
    expect(onValueChange).toHaveBeenCalledWith("In Progress");
  });

  it("a digit that picks isn't typed into the search", async () => {
    const user = userEvent.setup();
    render(aStatusPicker({}));
    const search = await focusedSearch();
    await user.keyboard("3");
    expect(search.value).toBe("");
  });

  it("digits are search text once something is typed", async () => {
    const user = userEvent.setup();
    const onValueChange = vi.fn();
    render(aStatusPicker({ onValueChange }));
    const search = await focusedSearch();
    await user.keyboard("t2");
    expect(search.value).toBe("t2");
    expect(onValueChange).not.toHaveBeenCalled();
  });

  it("a digit with Ctrl held picks nothing", async () => {
    const user = userEvent.setup();
    const onValueChange = vi.fn();
    render(aStatusPicker({ onValueChange }));
    await focusedSearch();
    await user.keyboard("{Control>}1{/Control}");
    expect(onValueChange).not.toHaveBeenCalled();
  });

  it("a digit no option has picks nothing", async () => {
    const user = userEvent.setup();
    const onValueChange = vi.fn();
    render(aStatusPicker({ onValueChange }));
    await focusedSearch();
    await user.keyboard("9");
    expect(onValueChange).not.toHaveBeenCalled();
  });

  it("a disabled option's digit picks nothing", async () => {
    const user = userEvent.setup();
    const onValueChange = vi.fn();
    render(aStatusPicker({ onValueChange, disabled: "Todo" }));
    await focusedSearch();
    await user.keyboard("2");
    expect(onValueChange).not.toHaveBeenCalled();
  });

  it("shows the key that opens the picker in its search box", () => {
    render(aStatusPicker({}));
    const hint = document.querySelector("[data-slot=picker-search] [data-slot=picker-shortcut]");
    expect(hint?.textContent).toBe("S");
  });
});
