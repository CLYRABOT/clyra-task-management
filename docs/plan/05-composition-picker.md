# Composition: the universal Picker

A single composed component for every "choose something from a list" popover in Clyra: priority,
status, assignee, project, teams, members, labels, and whatever comes next. It lives in
`packages/ui/src/composition/picker/` and is imported as `@clyra/ui/composition/picker`.

## What it has to cover (from the reference screens)

| Need                                                                          | Example                                                                       |
| ----------------------------------------------------------------------------- | ----------------------------------------------------------------------------- |
| Pill trigger, muted when empty, with a tooltip showing the name and shortcut  | "--- Set priority", tooltip "Set priority P"                                  |
| Search box with a placeholder and a shortcut hint; optional                   | "Set priority to…" + P; "Change teams…" + P then T; none for "Add to project" |
| Rows: icon, label, extra text or badge, check when selected, number shortcut  | "Nuro Lead", "vgfsd VGF 1 issue", "Urgent 1"                                  |
| Digits pick a row while the search is empty                                   | 0 = No priority, 1 = Urgent                                                   |
| Groups with headings                                                          | "Projects in vgfsd team", "Your teams", "Frequently used"                     |
| Empty state per picker                                                        | "No matching priorities"                                                      |
| Single choice: pick and close                                                 | priority, status, assignee, project                                           |
| Many choices: checkboxes, stays open; unselected boxes show on the active row | labels, teams, members                                                        |
| Actions that aren't values                                                    | "Invite and assign…", "Create new project…"                                   |
| Create from the search text                                                   | `Create new label: "wfw"`                                                     |
| A side card when hovering a row                                               | member profile card                                                           |
| A submenu from a row                                                          | "Nuro Lead ▸" opens "Change lead team…"                                       |
| Opening by keyboard shortcut                                                  | P, S, A, L                                                                    |

## API

Compound components on top of cmdk (filtering, keyboard navigation, groups) and Radix
(Popover, Tooltip, HoverCard). State lives in the root; parts read it from context.

```tsx
<Picker value={priority} onValueChange={setPriority}>
  <PickerTrigger tooltip="Set priority" shortcut="P" placeholder={!priority}>
    <PriorityIcon level={priority} /> {label}
  </PickerTrigger>
  <PickerContent>
    <PickerSearch placeholder="Set priority to…" shortcut="P" />
    <PickerList>
      <PickerEmpty>No matching priorities</PickerEmpty>
      <PickerItem value="0" icon={<NoPriority />} shortcut="0">
        No priority
      </PickerItem>
      <PickerItem value="1" icon={<Urgent />} shortcut="1">
        Urgent
      </PickerItem>
    </PickerList>
  </PickerContent>
</Picker>;
```

`multiple` on the root switches to checkboxes and an array value. `PickerAction` (a row that runs
something), `PickerCreate` (create the typed text), `PickerSub` (a nested picker beside a row, whose
`trigger` is the row) and the `preview` prop on `PickerItem` (a card beside the row) add the rest.
Keyboard shortcuts that open a picker come from the app's `useShortcut`
(`apps/web/src/shared/lib/shortcuts.ts`) setting the controlled `open`.

## Steps (each with unit tests in `__tests__/`)

- [x] 0. Test setup for `packages/ui`: Vitest + jsdom + Testing Library, browser API stubs that
      cmdk and Radix need, and the `./composition/*` export.
- [x] 1. Core: `Picker`, `PickerContent`, `PickerSearch`, `PickerList`, `PickerEmpty`,
      `PickerGroup`, `PickerSeparator`, `PickerItem` (icon, label, suffix, check). Single choice
      closes the popover and reports the value.
- [x] 2. Number shortcuts: digits pick a row while the search is empty.
- [x] 3. Multiple choice: checkboxes, toggles in an array, stays open.
- [x] 4. `PickerTrigger`: pill styles, placeholder state, tooltip with a shortcut (chords like
      "P then T").
- [x] 5. `PickerAction` and `PickerCreate` (hidden while the search is empty or matches exactly).
- [x] 6. Row preview: a hover card beside a row (`preview` prop).
- [x] 7. Submenu: `PickerSub` opens a nested picker beside its row; arrow right/left and Escape.
- [x] 8. Opening by shortcut: the Picker is controllable (`open`/`onOpenChange`) and the web
      wrappers bind keys with the app's `useShortcut`. A second key listener in `ui` would fight
      the app's registry (sequences, help sheet, "ignore while a dialog is open").
- [x] 9. Migrate the web pickers (`features/issues/components/pickers.tsx`,
      `project-pickers.tsx`) to the Picker, one at a time, without changing behavior. Also moved:
      the issue Filter menu (a `PickerSub` per field), Add relation, project labels (with
      `PickerCreate`), the invite dialog's teams, and the settings selects that choose a team,
      member or status (`SelectPicker`: looks like a select and keeps the combobox role).
- [x] 10. Every entity row has a hover card: issue, status, label, project label, project,
      milestone, cycle, team, initiative and person (`picker-previews.tsx`, `UserCard`,
      `InitiativePreview`). `RowPreview` also works in a plain cmdk list (`onEscape` closes
      the holder), so lists that stay inline (share, pin to team, favorites, recent issues,
      open team, initiative filter values) show the same cards.

## Rules

- Tokens only, no raw colors. Every part keyboard accessible: the search has a label, rows are
  options, the trigger is a button with an accessible name.
- The Picker knows nothing about Clyra models. Domain pickers (priority, status…) are thin
  wrappers in the web app that pass rows in.
