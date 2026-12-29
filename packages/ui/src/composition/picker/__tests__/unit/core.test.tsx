import { render, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { describe, expect, it, vi } from "vitest";
import {
  Picker,
  PickerContent,
  PickerEmpty,
  PickerGroup,
  PickerItem,
  PickerList,
  PickerSearch,
  pickerFilter,
} from "../../index.ts";

const PRIORITIES = [
  ["0", "No priority"],
  ["1", "Urgent"],
  ["2", "High"],
  ["3", "Medium"],
  ["4", "Low"],
] as const;

function PriorityPicker(props: {
  value?: string | null;
  onValueChange?: (v: string) => void;
  onOpenChange?: (open: boolean) => void;
  search?: boolean;
}) {
  return (
    <Picker
      defaultOpen
      value={props.value}
      onValueChange={props.onValueChange}
      onOpenChange={props.onOpenChange}
    >
      <PickerContent label="Priority">
        {props.search !== false && <PickerSearch placeholder="Set priority to…" />}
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

const rows = () => screen.queryAllByRole("option").map((o) => o.textContent);

describe("Picker core", () => {
  it("focuses the search and lists every row", async () => {
    render(<PriorityPicker />);
    const search = screen.getByRole("combobox", { name: "Priority" });
    expect(search.getAttribute("placeholder")).toBe("Set priority to…");
    await waitFor(() => expect(document.activeElement).toBe(search));
    expect(rows()).toEqual(["No priority", "Urgent", "High", "Medium", "Low"]);
  });

  it("filters by label, never by value, and shows the empty state", async () => {
    const user = userEvent.setup();
    render(<PriorityPicker />);
    const search = screen.getByRole("combobox");
    await user.type(search, "hi");
    expect(rows()).toEqual(["High"]);
    await user.clear(search);
    await user.type(search, "1");
    expect(rows()).toEqual([]);
    expect(screen.getByText("No matching priorities")).toBeTruthy();
  });

  it("picks with a click, reports the value and closes", async () => {
    const user = userEvent.setup();
    const onValueChange = vi.fn();
    const onOpenChange = vi.fn();
    render(<PriorityPicker onValueChange={onValueChange} onOpenChange={onOpenChange} />);
    await user.click(screen.getByRole("option", { name: "Urgent" }));
    expect(onValueChange).toHaveBeenCalledWith("1");
    expect(onOpenChange).toHaveBeenLastCalledWith(false);
    await waitFor(() => expect(screen.queryByRole("option")).toBeNull());
  });

  it("navigates with the arrows and picks with Enter", async () => {
    const user = userEvent.setup();
    const onValueChange = vi.fn();
    render(<PriorityPicker onValueChange={onValueChange} />);
    await waitFor(() => expect(document.activeElement).toBe(screen.getByRole("combobox")));
    await user.keyboard("{ArrowDown}{ArrowDown}{Enter}");
    expect(onValueChange).toHaveBeenCalledWith("2");
  });

  it("marks the current value", () => {
    render(<PriorityPicker value="3" />);
    const checked = screen.getAllByRole("option").filter((o) => o.dataset.checked === "true");
    expect(checked.map((o) => o.textContent)).toEqual(["Medium"]);
  });

  it("works without a search box: the list takes focus and arrows still pick", async () => {
    const user = userEvent.setup();
    const onValueChange = vi.fn();
    render(<PriorityPicker search={false} onValueChange={onValueChange} />);
    expect(screen.queryByRole("combobox")).toBeNull();
    await waitFor(() => expect(document.activeElement?.hasAttribute("cmdk-root")).toBe(true));
    await user.keyboard("{ArrowDown}{Enter}");
    expect(onValueChange).toHaveBeenCalledWith("1");
  });

  it("hides a group whose rows all filter out, with its heading", async () => {
    const user = userEvent.setup();
    render(
      <Picker defaultOpen>
        <PickerContent>
          <PickerSearch placeholder="Assign to…" />
          <PickerList>
            <PickerGroup heading="Your teams">
              <PickerItem value="a">Nuro</PickerItem>
            </PickerGroup>
            <PickerGroup heading="Other teams">
              <PickerItem value="b">Design</PickerItem>
            </PickerGroup>
          </PickerList>
        </PickerContent>
      </Picker>,
    );
    const other = () => screen.getByText("Other teams").closest<HTMLElement>("[cmdk-group]");
    expect(other()?.hidden).toBe(false);
    await user.type(screen.getByRole("combobox"), "nu");
    expect(rows()).toEqual(["Nuro"]);
    expect(other()?.hidden).toBe(true);
  });

  it("searches keywords and textValue for rows with rich labels", async () => {
    const user = userEvent.setup();
    render(
      <Picker defaultOpen>
        <PickerContent>
          <PickerSearch placeholder="Assign to…" />
          <PickerList>
            <PickerItem value="u1" textValue="Diyorbek Juraev" keywords={["dj@example.com"]}>
              <b>Diyorbek</b> Juraev
            </PickerItem>
            <PickerItem value="u2">Linear</PickerItem>
          </PickerList>
        </PickerContent>
      </Picker>,
    );
    await user.type(screen.getByRole("combobox"), "juraev");
    expect(rows()).toEqual(["Diyorbek Juraev"]);
    await user.clear(screen.getByRole("combobox"));
    await user.type(screen.getByRole("combobox"), "dj@");
    expect(rows()).toEqual(["Diyorbek Juraev"]);
  });
});

describe("pickerFilter", () => {
  it("ranks prefix, then word start, then substring; ignores the value", () => {
    expect(pickerFilter("x", "", ["Anything"])).toBe(1);
    expect(pickerFilter("x", "in", ["In Progress"])).toBe(1);
    expect(pickerFilter("x", "pro", ["In Progress"])).toBe(0.8);
    expect(pickerFilter("x", "ogr", ["In Progress"])).toBe(0.5);
    expect(pickerFilter("1", "1", ["Urgent"])).toBe(0);
    expect(pickerFilter("x", "  HIGH ", ["High"])).toBe(1);
  });
});
