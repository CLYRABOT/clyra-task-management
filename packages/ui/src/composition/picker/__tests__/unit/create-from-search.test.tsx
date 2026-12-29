import { render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { describe, expect, it, vi } from "vitest";
import {
  Picker,
  PickerContent,
  PickerCreate,
  PickerEmpty,
  PickerItem,
  PickerList,
  PickerSearch,
} from "../../index.ts";

function aLabelPicker({
  onCreate = () => {},
  exists,
}: {
  onCreate?: (text: string) => void;
  exists?: (text: string) => boolean;
}) {
  return (
    <Picker multiple defaultOpen>
      <PickerContent label="Labels">
        <PickerSearch placeholder="Add labels…" />
        <PickerList>
          <PickerEmpty>No labels</PickerEmpty>
          <PickerItem value="bug">Bug</PickerItem>
          <PickerItem value="feature">Feature</PickerItem>
          <PickerCreate onCreate={onCreate} exists={exists}>
            Create new label
          </PickerCreate>
        </PickerList>
      </PickerContent>
    </Picker>
  );
}

const visibleOptions = () => screen.queryAllByRole("option").map((o) => o.textContent);
const search = () => screen.getByRole("combobox") as HTMLInputElement;
const createRow = () => document.querySelector("[data-slot=picker-create]");

describe("Picker: creating an option from the search", () => {
  it("offers nothing to create until something is typed", () => {
    render(aLabelPicker({}));
    expect(visibleOptions()).not.toContain(expect.stringContaining("Create"));
    expect(createRow()).toBeNull();
  });

  it("offers to create the typed text when nothing matches", async () => {
    const user = userEvent.setup();
    render(aLabelPicker({}));
    await user.type(search(), "wfw");
    expect(visibleOptions()).toEqual(["Create new label: “wfw”"]);
  });

  it("the create offer replaces the empty state", async () => {
    const user = userEvent.setup();
    render(aLabelPicker({}));
    await user.type(search(), "wfw");
    expect(screen.queryByText("No labels")).toBeNull();
  });

  it("offers no create when the text names an option exactly, ignoring case and spaces", async () => {
    const user = userEvent.setup();
    render(aLabelPicker({}));
    await user.type(search(), " bUG ");
    expect(visibleOptions()).toEqual(["Bug"]);
  });

  it("offers create next to options that only partly match", async () => {
    const user = userEvent.setup();
    render(aLabelPicker({}));
    await user.type(search(), "bu");
    expect(visibleOptions()).toEqual(["Bug", "Create new label: “bu”"]);
  });

  it("Enter creates the trimmed text", async () => {
    const user = userEvent.setup();
    const onCreate = vi.fn();
    render(aLabelPicker({ onCreate }));
    await user.type(search(), "  needs design {Enter}");
    expect(onCreate).toHaveBeenCalledWith("needs design");
  });

  it("clears the search after creating", async () => {
    const user = userEvent.setup();
    render(aLabelPicker({}));
    await user.type(search(), "  needs design {Enter}");
    expect(search().value).toBe("");
  });

  it("offers no create for a name the app says already exists, and shows the empty state", async () => {
    const user = userEvent.setup();
    // Given "archived" exists but isn't listed (an archived label, say)
    render(aLabelPicker({ exists: (t) => t === "archived" }));
    await user.type(search(), "archived");
    expect(createRow()).toBeNull();
    expect(screen.getByText("No labels")).toBeTruthy();
  });
});
