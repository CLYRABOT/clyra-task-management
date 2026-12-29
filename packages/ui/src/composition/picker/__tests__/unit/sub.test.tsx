import { render, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { describe, expect, it, vi } from "vitest";
import {
  Picker,
  PickerContent,
  PickerItem,
  PickerList,
  PickerSearch,
  PickerSub,
} from "../../index.ts";

function TeamsPicker({
  onTeams = () => {},
  onLead = () => {},
}: {
  onTeams?: (v: string[]) => void;
  onLead?: (v: string) => void;
}) {
  return (
    <Picker multiple defaultOpen defaultValue={["nuro", "vgf"]} onValueChange={onTeams}>
      <PickerContent label="Teams">
        <PickerSearch placeholder="Change teams…" shortcut={["P", "T"]} />
        <PickerList>
          <PickerSub
            label="Lead team"
            defaultValue="nuro"
            onValueChange={onLead}
            trigger={
              <PickerItem value="nuro" suffix="Lead">
                Nuro
              </PickerItem>
            }
          >
            <PickerSearch placeholder="Change lead team…" />
            <PickerList>
              <PickerItem value="nuro">Nuro lead</PickerItem>
              <PickerItem value="vgf">vgfsd lead</PickerItem>
            </PickerList>
          </PickerSub>
          <PickerItem value="vgf">vgfsd</PickerItem>
          <PickerItem value="asd">asdfasdf</PickerItem>
        </PickerList>
      </PickerContent>
    </Picker>
  );
}

const parentSearch = () => screen.getByRole("combobox", { name: "Teams" });
const subSearch = () => screen.queryByRole("combobox", { name: "Lead team" });
const nuroRow = () => screen.getByRole("option", { name: /^NuroLead/ });

async function ready() {
  await waitFor(() => expect(document.activeElement).toBe(parentSearch()));
}

describe("PickerSub", () => {
  it("marks its row as having a submenu", async () => {
    render(<TeamsPicker />);
    await ready();
    expect(nuroRow().getAttribute("aria-haspopup")).toBe("listbox");
    expect(nuroRow().getAttribute("aria-expanded")).toBe("false");
  });

  it("opens with the ▸ without toggling the row", async () => {
    const user = userEvent.setup();
    const onTeams = vi.fn();
    render(<TeamsPicker onTeams={onTeams} />);
    await ready();
    await user.click(screen.getByRole("button", { name: "Open submenu" }));
    expect(subSearch()).toBeTruthy();
    expect(nuroRow().getAttribute("aria-expanded")).toBe("true");
    expect(onTeams).not.toHaveBeenCalled();
  });

  it("still toggles the row itself on click", async () => {
    const user = userEvent.setup();
    const onTeams = vi.fn();
    render(<TeamsPicker onTeams={onTeams} />);
    await ready();
    await user.click(screen.getByText("Nuro"));
    expect(onTeams).toHaveBeenCalledWith(["vgf"]);
    expect(subSearch()).toBeNull();
  });

  it("opens with ArrowRight on the active row and focuses its search", async () => {
    const user = userEvent.setup();
    render(<TeamsPicker />);
    await ready();
    await user.keyboard("{ArrowRight}");
    await waitFor(() => expect(document.activeElement).toBe(subSearch()));
  });

  it("keeps its keys to itself, picks its own value, and returns to the parent", async () => {
    const user = userEvent.setup();
    const onLead = vi.fn();
    const onTeams = vi.fn();
    render(<TeamsPicker onLead={onLead} onTeams={onTeams} />);
    await ready();
    await user.keyboard("{ArrowRight}");
    await waitFor(() => expect(document.activeElement).toBe(subSearch()));
    await user.keyboard("{ArrowDown}");
    // The parent's active row didn't move.
    expect(nuroRow().getAttribute("data-selected")).toBe("true");
    await user.keyboard("{Enter}");
    expect(onLead).toHaveBeenCalledWith("vgf");
    expect(onTeams).not.toHaveBeenCalled();
    await waitFor(() => expect(subSearch()).toBeNull());
    expect(screen.getByRole("option", { name: "asdfasdf" })).toBeTruthy();
    await waitFor(() => expect(document.activeElement).toBe(parentSearch()));
  });

  it("goes back with ArrowLeft while its search is empty", async () => {
    const user = userEvent.setup();
    render(<TeamsPicker />);
    await ready();
    await user.keyboard("{ArrowRight}");
    await waitFor(() => expect(document.activeElement).toBe(subSearch()));
    await user.keyboard("v{ArrowLeft}");
    expect(subSearch()).toBeTruthy();
    const box = subSearch();
    if (box) await user.clear(box);
    await user.keyboard("{ArrowLeft}");
    await waitFor(() => expect(subSearch()).toBeNull());
    await waitFor(() => expect(document.activeElement).toBe(parentSearch()));
  });

  it("closes only itself on Escape", async () => {
    const user = userEvent.setup();
    render(<TeamsPicker />);
    await ready();
    await user.keyboard("{ArrowRight}");
    await waitFor(() => expect(document.activeElement).toBe(subSearch()));
    await user.keyboard("{Escape}");
    await waitFor(() => expect(subSearch()).toBeNull());
    expect(parentSearch()).toBeTruthy();
  });

  it("doesn't open from ArrowRight on a row without a submenu", async () => {
    const user = userEvent.setup();
    render(<TeamsPicker />);
    await ready();
    await user.keyboard("{ArrowDown}{ArrowRight}");
    expect(subSearch()).toBeNull();
  });
});
