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
function ShortcutPicker({ onOpenChange }: { onOpenChange?: (open: boolean) => void }) {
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

describe("Picker controlled open", () => {
  it("opens from outside and focuses its search", async () => {
    const user = userEvent.setup();
    render(<ShortcutPicker />);
    await user.click(screen.getByRole("button", { name: "press P" }));
    const search = await screen.findByRole("combobox", { name: "Priority" });
    await waitFor(() => expect(document.activeElement).toBe(search));
  });

  it("reports closing after a pick and on Escape, with a fresh search next time", async () => {
    const user = userEvent.setup();
    const onOpenChange = vi.fn();
    render(<ShortcutPicker onOpenChange={onOpenChange} />);
    await user.click(screen.getByRole("button", { name: "press P" }));
    await user.type(await screen.findByRole("combobox"), "urg");
    await user.keyboard("{Escape}");
    expect(onOpenChange).toHaveBeenLastCalledWith(false);
    await waitFor(() => expect(screen.queryByRole("combobox")).toBeNull());

    await user.click(screen.getByRole("button", { name: "press P" }));
    expect(((await screen.findByRole("combobox")) as HTMLInputElement).value).toBe("");
    await user.click(screen.getByRole("option", { name: "Urgent" }));
    expect(onOpenChange).toHaveBeenLastCalledWith(false);
  });

  it("is a dialog while open, so the app's page shortcuts stand aside", async () => {
    const user = userEvent.setup();
    render(<ShortcutPicker />);
    await user.click(screen.getByRole("button", { name: "press P" }));
    await screen.findByRole("combobox");
    expect(document.querySelector("[role=dialog]")).toBeTruthy();
  });
});
