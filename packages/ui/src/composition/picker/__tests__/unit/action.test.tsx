import { render, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { describe, expect, it, vi } from "vitest";
import {
  Picker,
  PickerAction,
  PickerContent,
  PickerCreate,
  PickerEmpty,
  PickerGroup,
  PickerItem,
  PickerList,
  PickerSearch,
} from "../../index.ts";

function LabelPicker({
  onCreate = () => {},
  onInvite = () => {},
  exists,
}: {
  onCreate?: (text: string) => void;
  onInvite?: () => void;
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
          <PickerGroup heading="New user">
            <PickerAction onSelect={onInvite}>Invite and add…</PickerAction>
          </PickerGroup>
          <PickerCreate onCreate={onCreate} exists={exists}>
            Create new label
          </PickerCreate>
        </PickerList>
      </PickerContent>
    </Picker>
  );
}

const names = () => screen.queryAllByRole("option").map((o) => o.textContent);
const search = () => screen.getByRole("combobox");

describe("PickerAction", () => {
  it("runs its handler and closes, even in a multiple picker", async () => {
    const user = userEvent.setup();
    const onInvite = vi.fn();
    render(<LabelPicker onInvite={onInvite} />);
    await user.click(screen.getByRole("option", { name: "Invite and add…" }));
    expect(onInvite).toHaveBeenCalledOnce();
    await waitFor(() => expect(screen.queryByRole("option")).toBeNull());
  });

  it("is filtered by the search like a row", async () => {
    const user = userEvent.setup();
    render(<LabelPicker />);
    await user.type(search(), "invite");
    expect(names()).toEqual(["Invite and add…", "Create new label: “invite”"]);
  });
});

describe("PickerCreate", () => {
  it("stays hidden until something is typed", () => {
    render(<LabelPicker />);
    expect(names()).not.toContain(expect.stringContaining("Create"));
    expect(document.querySelector("[data-slot=picker-create]")).toBeNull();
  });

  it("offers the typed text and takes the empty state's place", async () => {
    const user = userEvent.setup();
    render(<LabelPicker />);
    await user.type(search(), "wfw");
    expect(names()).toEqual(["Create new label: “wfw”"]);
    expect(screen.queryByText("No labels")).toBeNull();
  });

  it("hides when the text names a row exactly, ignoring case and spaces", async () => {
    const user = userEvent.setup();
    render(<LabelPicker />);
    await user.type(search(), " bUG ");
    expect(names()).toEqual(["Bug"]);
    await user.clear(search());
    await user.type(search(), "bu");
    expect(names()).toEqual(["Bug", "Create new label: “bu”"]);
  });

  it("creates the trimmed text with Enter and clears the search", async () => {
    const user = userEvent.setup();
    const onCreate = vi.fn();
    render(<LabelPicker onCreate={onCreate} />);
    await user.type(search(), "  needs design {Enter}");
    expect(onCreate).toHaveBeenCalledWith("needs design");
    expect((search() as HTMLInputElement).value).toBe("");
  });

  it("uses a custom existence check", async () => {
    const user = userEvent.setup();
    render(<LabelPicker exists={(t) => t === "archived"} />);
    await user.type(search(), "archived");
    expect(document.querySelector("[data-slot=picker-create]")).toBeNull();
    expect(screen.getByText("No labels")).toBeTruthy();
  });
});
