import { render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { useState } from "react";
import { describe, expect, it, vi } from "vitest";
import {
  Picker,
  PickerContent,
  PickerGroup,
  PickerItem,
  PickerList,
  PickerSearch,
} from "../../index.ts";

function LabelPicker({
  onValueChange,
  closeOnSelect,
  initial = [],
}: {
  onValueChange?: (v: string[]) => void;
  closeOnSelect?: boolean;
  initial?: string[];
}) {
  const [value, setValue] = useState(initial);
  return (
    <Picker
      multiple
      defaultOpen
      value={value}
      closeOnSelect={closeOnSelect}
      onValueChange={(v) => {
        setValue(v);
        onValueChange?.(v);
      }}
    >
      <PickerContent label="Labels">
        <PickerSearch placeholder="Add labels…" shortcut="L" />
        <PickerList>
          <PickerGroup heading="Frequently used">
            <PickerItem value="bug">Bug</PickerItem>
          </PickerGroup>
          <PickerGroup heading="Workspace labels">
            <PickerItem value="feature">Feature</PickerItem>
            <PickerItem value="improvement">Improvement</PickerItem>
          </PickerGroup>
        </PickerList>
      </PickerContent>
    </Picker>
  );
}

const option = (name: string) => screen.getByRole("option", { name });

describe("Picker: choosing several options", () => {
  it("each click adds an option to the chosen set", async () => {
    const user = userEvent.setup();
    const onValueChange = vi.fn();
    render(<LabelPicker onValueChange={onValueChange} />);
    await user.click(option("Bug"));
    await user.click(option("Improvement"));
    expect(onValueChange).toHaveBeenLastCalledWith(["bug", "improvement"]);
  });

  it("clicking a chosen option removes it", async () => {
    const user = userEvent.setup();
    const onValueChange = vi.fn();
    render(<LabelPicker initial={["bug", "improvement"]} onValueChange={onValueChange} />);
    await user.click(option("Bug"));
    expect(onValueChange).toHaveBeenLastCalledWith(["improvement"]);
  });

  it("keeps the menu open after each pick", async () => {
    const user = userEvent.setup();
    render(<LabelPicker />);
    await user.click(option("Bug"));
    await user.click(option("Improvement"));
    await user.click(option("Bug"));
    expect(screen.getAllByRole("option")).toHaveLength(3);
  });

  it("announces which options are checked", async () => {
    const user = userEvent.setup();
    render(<LabelPicker initial={["feature"]} />);
    expect(option("Feature").getAttribute("aria-checked")).toBe("true");
    expect(option("Bug").getAttribute("aria-checked")).toBe("false");
    await user.click(option("Bug"));
    expect(option("Bug").getAttribute("aria-checked")).toBe("true");
  });

  it("draws a ticked checkbox on chosen options, not the single-choice check mark", () => {
    render(<LabelPicker initial={["feature"]} />);
    const box = option("Feature").querySelector("span[aria-hidden=true]");
    expect(box?.querySelector("svg")).toBeTruthy();
    expect(option("Bug").querySelector("span[aria-hidden=true] svg")).toBeNull();
  });

  it("closes after a pick when the app asks for it", async () => {
    const user = userEvent.setup();
    render(<LabelPicker closeOnSelect />);
    await user.click(option("Bug"));
    expect(screen.queryByRole("option")).toBeNull();
  });

  it("keeps its own chosen set when the app doesn't hold it", async () => {
    const user = userEvent.setup();
    const onValueChange = vi.fn();
    render(
      <Picker multiple defaultOpen defaultValue={["a"]} onValueChange={onValueChange}>
        <PickerContent>
          <PickerList>
            <PickerItem value="a">A</PickerItem>
            <PickerItem value="b">B</PickerItem>
          </PickerList>
        </PickerContent>
      </Picker>,
    );
    await user.click(option("B"));
    expect(onValueChange).toHaveBeenLastCalledWith(["a", "b"]);
    expect(option("B").getAttribute("aria-checked")).toBe("true");
  });
});
