import { render, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { describe, expect, it, vi } from "vitest";
import { Picker, PickerContent, PickerItem, PickerList, PickerSearch } from "../../index.ts";

function StatusPicker({
  onValueChange,
  disabled,
}: {
  onValueChange: (v: string) => void;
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

const focused = async () => {
  const search = screen.getByRole("combobox");
  await waitFor(() => expect(document.activeElement).toBe(search));
  return search as HTMLInputElement;
};

describe("Picker number shortcuts", () => {
  it("shows each row's digit", () => {
    render(<StatusPicker onValueChange={() => {}} />);
    expect(screen.getByRole("option", { name: /Todo/ }).textContent).toBe("Todo2");
  });

  it("picks a row by its digit while the search is empty, without typing it", async () => {
    const user = userEvent.setup();
    const onValueChange = vi.fn();
    render(<StatusPicker onValueChange={onValueChange} />);
    const search = await focused();
    await user.keyboard("3");
    expect(onValueChange).toHaveBeenCalledWith("In Progress");
    expect(search.value).toBe("");
  });

  it("treats digits as text once something is typed", async () => {
    const user = userEvent.setup();
    const onValueChange = vi.fn();
    render(<StatusPicker onValueChange={onValueChange} />);
    const search = await focused();
    await user.keyboard("t2");
    expect(search.value).toBe("t2");
    expect(onValueChange).not.toHaveBeenCalled();
  });

  it("ignores digits with a modifier, unknown digits and disabled rows", async () => {
    const user = userEvent.setup();
    const onValueChange = vi.fn();
    render(<StatusPicker onValueChange={onValueChange} disabled="Todo" />);
    await focused();
    await user.keyboard("{Control>}1{/Control}");
    await user.keyboard("9");
    await user.keyboard("2");
    expect(onValueChange).not.toHaveBeenCalled();
  });

  it("shows the opening shortcut in the search box", () => {
    render(<StatusPicker onValueChange={() => {}} />);
    const hint = document.querySelector("[data-slot=picker-search] [data-slot=picker-shortcut]");
    expect(hint?.textContent).toBe("S");
  });
});
