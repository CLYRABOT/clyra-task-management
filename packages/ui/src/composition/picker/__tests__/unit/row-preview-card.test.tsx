import { render, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { Command, CommandInput, CommandItem, CommandList } from "cmdk";
import { describe, expect, it } from "vitest";
import {
  Picker,
  PickerContent,
  PickerItem,
  PickerList,
  PickerSearch,
  RowPreview,
} from "../../index.ts";

function aMembersPickerWithACard() {
  return (
    <Picker multiple defaultOpen>
      <PickerContent label="Members">
        <PickerSearch placeholder="Add members…" />
        <PickerList>
          <PickerItem value="u1" preview={<div>Software Engineer · Online</div>}>
            Diyorbek Juraev
          </PickerItem>
          <PickerItem value="u2">Linear</PickerItem>
        </PickerList>
      </PickerContent>
    </Picker>
  );
}

const card = () => screen.queryByText("Software Engineer · Online");

describe("Picker: a preview card beside the highlighted option", () => {
  it("appears only after the option has been highlighted for a moment", async () => {
    render(aMembersPickerWithACard());
    // The first option is highlighted as soon as the list opens
    expect(card()).toBeNull();
    await waitFor(() => expect(card()).toBeTruthy());
  });

  it("opens to the right of the option", async () => {
    render(aMembersPickerWithACard());
    await waitFor(() => expect(card()).toBeTruthy());
    const content = card()?.closest("[data-slot=picker-preview]");
    expect(content?.getAttribute("data-side")).toBe("right");
  });

  it("follows the keyboard highlight to and from its option", async () => {
    const user = userEvent.setup();
    render(aMembersPickerWithACard());
    await waitFor(() => expect(card()).toBeTruthy());
    await user.keyboard("{ArrowDown}");
    await waitFor(() => expect(card()).toBeNull());
    await user.keyboard("{ArrowUp}");
    await waitFor(() => expect(card()).toBeTruthy());
  });

  it("follows the mouse to and from its option", async () => {
    const user = userEvent.setup();
    render(aMembersPickerWithACard());
    await user.hover(screen.getByRole("option", { name: "Linear" }));
    await waitFor(() => expect(card()).toBeNull());
    await user.hover(screen.getByRole("option", { name: "Diyorbek Juraev" }));
    await waitFor(() => expect(card()).toBeTruthy());
  });

  it("leaves focus in the search, so typing keeps filtering", async () => {
    render(aMembersPickerWithACard());
    await waitFor(() => expect(card()).toBeTruthy());
    expect(document.activeElement).toBe(screen.getByRole("combobox"));
  });

  it("one Escape closes the whole picker, card included", async () => {
    const user = userEvent.setup();
    render(aMembersPickerWithACard());
    await waitFor(() => expect(card()).toBeTruthy());
    await user.keyboard("{Escape}");
    await waitFor(() => expect(screen.queryByRole("combobox")).toBeNull());
    expect(card()).toBeNull();
  });
});

function aPlainPeopleList({ onEscape = () => {} }: { onEscape?: () => void }) {
  return (
    <Command>
      <CommandInput aria-label="Search people" />
      <CommandList>
        <RowPreview value="Mate Lastname" preview={<div>Mate's card</div>} onEscape={onEscape}>
          <CommandItem value="Mate Lastname">Mate Lastname</CommandItem>
        </RowPreview>
        <CommandItem value="Gus">Gus</CommandItem>
      </CommandList>
    </Command>
  );
}
const matesCard = () => screen.queryByText("Mate's card");

describe("Picker: a preview card in a plain command list (no Picker)", () => {
  it("shows for the highlighted option and hides when another is hovered", async () => {
    const user = userEvent.setup();
    render(aPlainPeopleList({}));
    await waitFor(() => expect(matesCard()).toBeTruthy());
    await user.hover(screen.getByRole("option", { name: "Gus" }));
    await waitFor(() => expect(matesCard()).toBeNull());
  });

  it("hands Escape to the list's own handler", async () => {
    const user = userEvent.setup();
    let escaped = 0;
    render(aPlainPeopleList({ onEscape: () => escaped++ }));
    await waitFor(() => expect(matesCard()).toBeTruthy());
    await user.keyboard("{Escape}");
    expect(escaped).toBe(1);
  });
});
