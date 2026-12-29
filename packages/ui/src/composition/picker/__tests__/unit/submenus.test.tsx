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

/** Teams picker (Nuro and vgfsd chosen) where Nuro's row has a "Lead team" submenu. */
function aTeamsPickerWithLeadSubmenu({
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

const teamsSearch = () => screen.getByRole("combobox", { name: "Teams" });
const leadSearch = () => screen.queryByRole("combobox", { name: "Lead team" });
const nuroRow = () => screen.getByRole("option", { name: /^NuroLead/ });

async function whenReady() {
  await waitFor(() => expect(document.activeElement).toBe(teamsSearch()));
}

async function openLeadSubmenuWithKeyboard(user: ReturnType<typeof userEvent.setup>) {
  await whenReady();
  // Nuro's row is highlighted on open
  await user.keyboard("{ArrowRight}");
  await waitFor(() => expect(document.activeElement).toBe(leadSearch()));
}

describe("Picker: submenus", () => {
  it("announces that the row has a closed submenu", async () => {
    render(aTeamsPickerWithLeadSubmenu({}));
    await whenReady();
    expect(nuroRow().getAttribute("aria-haspopup")).toBe("listbox");
    expect(nuroRow().getAttribute("aria-expanded")).toBe("false");
  });

  it("the ▸ button opens the submenu and announces it expanded", async () => {
    const user = userEvent.setup();
    render(aTeamsPickerWithLeadSubmenu({}));
    await whenReady();
    await user.click(screen.getByRole("button", { name: "Open submenu" }));
    expect(leadSearch()).toBeTruthy();
    expect(nuroRow().getAttribute("aria-expanded")).toBe("true");
  });

  it("opening with the ▸ button doesn't toggle the row's own choice", async () => {
    const user = userEvent.setup();
    const onTeams = vi.fn();
    render(aTeamsPickerWithLeadSubmenu({ onTeams }));
    await whenReady();
    await user.click(screen.getByRole("button", { name: "Open submenu" }));
    expect(onTeams).not.toHaveBeenCalled();
  });

  it("clicking the row itself toggles it without opening the submenu", async () => {
    const user = userEvent.setup();
    const onTeams = vi.fn();
    render(aTeamsPickerWithLeadSubmenu({ onTeams }));
    await whenReady();
    await user.click(screen.getByText("Nuro"));
    expect(onTeams).toHaveBeenCalledWith(["vgf"]);
    expect(leadSearch()).toBeNull();
  });

  it("ArrowRight on the highlighted row opens its submenu with the search focused", async () => {
    const user = userEvent.setup();
    render(aTeamsPickerWithLeadSubmenu({}));
    await whenReady();
    await user.keyboard("{ArrowRight}");
    await waitFor(() => expect(document.activeElement).toBe(leadSearch()));
  });

  it("arrow keys in the submenu don't move the parent's highlight", async () => {
    const user = userEvent.setup();
    render(aTeamsPickerWithLeadSubmenu({}));
    await openLeadSubmenuWithKeyboard(user);
    await user.keyboard("{ArrowDown}");
    expect(nuroRow().getAttribute("aria-selected")).toBe("true");
  });

  it("Enter in the submenu picks the submenu's value, not the parent's", async () => {
    const user = userEvent.setup();
    const onLead = vi.fn();
    const onTeams = vi.fn();
    render(aTeamsPickerWithLeadSubmenu({ onLead, onTeams }));
    await openLeadSubmenuWithKeyboard(user);
    await user.keyboard("{ArrowDown}{Enter}");
    expect(onLead).toHaveBeenCalledWith("vgf");
    expect(onTeams).not.toHaveBeenCalled();
  });

  it("a pick in the submenu returns to the still-open parent with its search focused", async () => {
    const user = userEvent.setup();
    render(aTeamsPickerWithLeadSubmenu({}));
    await openLeadSubmenuWithKeyboard(user);
    await user.keyboard("{ArrowDown}{Enter}");
    await waitFor(() => expect(leadSearch()).toBeNull());
    expect(screen.getByRole("option", { name: "asdfasdf" })).toBeTruthy();
    await waitFor(() => expect(document.activeElement).toBe(teamsSearch()));
  });

  it("ArrowLeft edits the text while the submenu's search has some", async () => {
    const user = userEvent.setup();
    render(aTeamsPickerWithLeadSubmenu({}));
    await openLeadSubmenuWithKeyboard(user);
    await user.keyboard("v{ArrowLeft}");
    expect(leadSearch()).toBeTruthy();
  });

  it("ArrowLeft on an empty submenu search goes back to the parent", async () => {
    const user = userEvent.setup();
    render(aTeamsPickerWithLeadSubmenu({}));
    await openLeadSubmenuWithKeyboard(user);
    // Given text was typed and then cleared
    await user.keyboard("v");
    const box = leadSearch();
    if (box) await user.clear(box);
    await user.keyboard("{ArrowLeft}");
    await waitFor(() => expect(leadSearch()).toBeNull());
    await waitFor(() => expect(document.activeElement).toBe(teamsSearch()));
  });

  it("Escape closes only the submenu", async () => {
    const user = userEvent.setup();
    render(aTeamsPickerWithLeadSubmenu({}));
    await openLeadSubmenuWithKeyboard(user);
    await user.keyboard("{Escape}");
    await waitFor(() => expect(leadSearch()).toBeNull());
    expect(teamsSearch()).toBeTruthy();
  });

  it("ArrowRight on a row without a submenu opens nothing", async () => {
    const user = userEvent.setup();
    render(aTeamsPickerWithLeadSubmenu({}));
    await whenReady();
    await user.keyboard("{ArrowDown}{ArrowRight}");
    expect(leadSearch()).toBeNull();
  });
});
