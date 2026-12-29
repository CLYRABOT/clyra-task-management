import { render, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { useState } from "react";
import { describe, expect, it, vi } from "vitest";
import {
  Picker,
  PickerContent,
  PickerItem,
  PickerList,
  PickerSearch,
  PickerTrigger,
} from "../../index.ts";

/** How the app opens a picker from a shortcut: it owns `open` and sets it from its key handler. */
function AppOpenedPicker({ onOpenChange }: { onOpenChange?: (open: boolean) => void }) {
  const [open, setOpen] = useState(false);
  return (
    <>
      <button type="button" onClick={() => setOpen(true)}>
        press P
      </button>
      <Picker
        open={open}
        onOpenChange={(o) => {
          setOpen(o);
          onOpenChange?.(o);
        }}
      >
        <PickerTrigger shortcut="P">Set priority</PickerTrigger>
        <PickerContent label="Priority">
          <PickerSearch placeholder="Set priority to…" />
          <PickerList>
            <PickerItem value="1">Urgent</PickerItem>
          </PickerList>
        </PickerContent>
      </Picker>
    </>
  );
}

const pressP = () => screen.getByRole("button", { name: "press P" });

describe("Picker: opened by the app (a keyboard shortcut)", () => {
  it("opens with its search focused", async () => {
    const user = userEvent.setup();
    render(<AppOpenedPicker />);
    await user.click(pressP());
    const search = await screen.findByRole("combobox", { name: "Priority" });
    await waitFor(() => expect(document.activeElement).toBe(search));
  });

  it("Escape closes it and tells the app", async () => {
    const user = userEvent.setup();
    const onOpenChange = vi.fn();
    render(<AppOpenedPicker onOpenChange={onOpenChange} />);
    await user.click(pressP());
    await user.type(await screen.findByRole("combobox"), "urg");
    await user.keyboard("{Escape}");
    expect(onOpenChange).toHaveBeenLastCalledWith(false);
    await waitFor(() => expect(screen.queryByRole("combobox")).toBeNull());
  });

  it("reopens with an empty search after closing mid-search", async () => {
    const user = userEvent.setup();
    render(<AppOpenedPicker />);
    // Given a search was typed and the picker closed with Escape
    await user.click(pressP());
    await user.type(await screen.findByRole("combobox"), "urg");
    await user.keyboard("{Escape}");
    await waitFor(() => expect(screen.queryByRole("combobox")).toBeNull());
    // When it is opened again
    await user.click(pressP());
    // Then the search starts fresh
    expect(((await screen.findByRole("combobox")) as HTMLInputElement).value).toBe("");
  });

  it("a pick closes it and tells the app", async () => {
    const user = userEvent.setup();
    const onOpenChange = vi.fn();
    render(<AppOpenedPicker onOpenChange={onOpenChange} />);
    await user.click(pressP());
    await user.click(await screen.findByRole("option", { name: "Urgent" }));
    expect(onOpenChange).toHaveBeenLastCalledWith(false);
  });

  it("is a dialog while open, so the app's page shortcuts stand aside", async () => {
    const user = userEvent.setup();
    render(<AppOpenedPicker />);
    await user.click(pressP());
    await screen.findByRole("combobox");
    expect(screen.getByRole("dialog")).toBeTruthy();
  });
});
