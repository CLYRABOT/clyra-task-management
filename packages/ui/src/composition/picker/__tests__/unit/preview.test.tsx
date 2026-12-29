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

function MembersPicker() {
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

describe("PickerItem preview", () => {
  it("opens beside the row after it has been active for a moment", async () => {
    render(<MembersPicker />);
    // The first row is active as soon as the list opens.
    expect(card()).toBeNull();
    await waitFor(() => expect(card()).toBeTruthy());
    const content = card()?.closest("[data-slot=picker-preview]");
    expect(content?.getAttribute("data-side")).toBe("right");
  });

  it("follows the keyboard: closes when another row becomes active", async () => {
    const user = userEvent.setup();
    render(<MembersPicker />);
    await waitFor(() => expect(card()).toBeTruthy());
    await user.keyboard("{ArrowDown}");
    await waitFor(() => expect(card()).toBeNull());
    await user.keyboard("{ArrowUp}");
    await waitFor(() => expect(card()).toBeTruthy());
  });

  it("follows the mouse", async () => {
    const user = userEvent.setup();
    render(<MembersPicker />);
    await user.hover(screen.getByRole("option", { name: "Linear" }));
    await waitFor(() => expect(card()).toBeNull());
    await user.hover(screen.getByRole("option", { name: "Diyorbek Juraev" }));
    await waitFor(() => expect(card()).toBeTruthy());
  });

  it("doesn't steal focus from the search", async () => {
    render(<MembersPicker />);
    await waitFor(() => expect(card()).toBeTruthy());
    expect(document.activeElement).toBe(screen.getByRole("combobox"));
  });

  it("one Escape closes the picker, not only the card", async () => {
    const user = userEvent.setup();
    render(<MembersPicker />);
    await waitFor(() => expect(card()).toBeTruthy());
    await user.keyboard("{Escape}");
    await waitFor(() => expect(screen.queryByRole("combobox")).toBeNull());
    expect(card()).toBeNull();
  });
});

function PeopleList({ onEscape }: { onEscape: () => void }) {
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
const mate = () => screen.queryByText("Mate's card");

describe("RowPreview in a plain cmdk list", () => {
  it("works without a Picker around it, following the active row", async () => {
    const user = userEvent.setup();
    render(<PeopleList onEscape={() => {}} />);
    await waitFor(() => expect(mate()).toBeTruthy());
    await user.hover(screen.getByRole("option", { name: "Gus" }));
    await waitFor(() => expect(mate()).toBeNull());
  });

  it("hands Escape on the card to onEscape", async () => {
    const user = userEvent.setup();
    let escaped = 0;
    render(<PeopleList onEscape={() => escaped++} />);
    await waitFor(() => expect(mate()).toBeTruthy());
    await user.keyboard("{Escape}");
    expect(escaped).toBe(1);
  });
});
