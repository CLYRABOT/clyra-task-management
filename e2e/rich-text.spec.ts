import { expect, test } from "@playwright/test";
import { onboardOwner, unique } from "./helpers.ts";

test("description: two editors type at once, formatting syncs, and it survives a reload", async ({
  browser,
}) => {
  const id = unique();
  const context = await browser.newContext();
  const a = await context.newPage();
  const urlKey = await onboardOwner(a, id);
  await a.getByRole("button", { name: "Skip for now" }).click();
  await expect(a.getByText("No issues yet")).toBeVisible();
  await a.keyboard.press("c");
  const dialog = a.getByRole("dialog", { name: "New issue" });
  await dialog.getByLabel("Issue title", { exact: true }).fill(`Co-edit ${id}`);
  await dialog.getByLabel("Description", { exact: true }).fill("Seeded from markdown.");
  await a.keyboard.press("ControlOrMeta+Enter");
  await a
    .getByRole("link", { name: new RegExp(`Co-edit ${id}`) })
    .first()
    .click();
  await expect(a).toHaveURL(new RegExp(`/${urlKey}/issue/ENG-\\d+$`));
  const issueUrl = a.url();

  const b = await context.newPage();
  await b.goto(issueUrl);
  const editorA = a.getByRole("textbox", { name: "Description" });
  const editorB = b.getByRole("textbox", { name: "Description" });
  await expect(editorA).toHaveText("Seeded from markdown.");
  await expect(editorB).toHaveText("Seeded from markdown.");

  // A adds a bold line while B types at the start: both edits merge in both editors.
  await editorA.click();
  await a.keyboard.press("ControlOrMeta+End");
  await a.keyboard.press("Enter");
  await a.keyboard.press("ControlOrMeta+B");
  await a.keyboard.type("Bold from A");
  await editorB
    .locator("p")
    .first()
    .click({ position: { x: 1, y: 8 } });
  await b.keyboard.type("B was here. ");

  for (const editor of [editorA, editorB]) {
    // The other tab's caret label can sit between the two, so only the order is checked.
    await expect(editor.locator("p").first()).toHaveText(/^B was here\. .*Seeded from markdown\.$/);
    await expect(editor.locator("strong")).toHaveText("Bold from A");
  }

  // Stored on the server (debounced save, flushed when the last editor leaves): a fresh tab
  // loads the merged document.
  await b.close();
  await a.close();
  const c = await context.newPage();
  await expect
    .poll(
      async () => {
        await c.goto(issueUrl);
        const editor = c.getByRole("textbox", { name: "Description" });
        await editor.waitFor();
        return editor.innerText();
      },
      { timeout: 15_000 },
    )
    .toContain("Bold from A");
  await expect(c.getByRole("textbox", { name: "Description" }).locator("strong")).toHaveText(
    "Bold from A",
  );
});

// A 1×1 PNG: uploads are checked by their bytes, so the test sends a real image.
const PNG = Buffer.from(
  "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==",
  "base64",
);

test("description: opens even when the collab server can't be reached", async ({ page }) => {
  // The socket never connects: the editor must still open (local-first) instead of waiting.
  await page.routeWebSocket("**/collab", (ws) => ws.close());
  const urlKey = await onboardOwner(page, unique());
  await page.getByRole("button", { name: "Skip for now" }).click();
  await expect(page.getByText("No issues yet")).toBeVisible();
  await page.keyboard.press("c");
  const dialog = page.getByRole("dialog", { name: "New issue" });
  await dialog.getByLabel("Issue title", { exact: true }).fill("Offline body");
  await page.keyboard.press("ControlOrMeta+Enter");
  await page
    .getByRole("link", { name: /Offline body/ })
    .first()
    .click();
  await expect(page).toHaveURL(new RegExp(`/${urlKey}/issue/`));
  const editor = page.getByRole("textbox", { name: "Description" });
  await expect(editor).toBeVisible({ timeout: 5_000 });
  await editor.click();
  await page.keyboard.type("typed while offline");
  await expect(editor).toHaveText("typed while offline");
  await expect(page.getByText(/Offline — changes are saved on this device/)).toBeVisible();
});

test("description: slash menu, tables, emoji, uploads and the activity feed", async ({
  page,
  playwright,
  baseURL,
}) => {
  await onboardOwner(page, unique());
  await page.getByRole("button", { name: "Skip for now" }).click();
  await expect(page.getByText("No issues yet")).toBeVisible();
  await page.keyboard.press("c");
  const dialog = page.getByRole("dialog", { name: "New issue" });
  await dialog.getByLabel("Issue title", { exact: true }).fill("Blocks");
  await page.keyboard.press("ControlOrMeta+Enter");
  await page
    .getByRole("link", { name: /Blocks/ })
    .first()
    .click();
  const editor = page.getByRole("textbox", { name: "Description" });
  await editor.click();

  // `/` opens the block menu; filtering and Enter turn the line into a checklist.
  await page.keyboard.type("/");
  const menu = page.getByRole("listbox", { name: "Insert block" });
  await expect(menu.getByRole("option", { name: /Heading 1/ })).toBeVisible();
  await page.keyboard.type("check");
  await page.keyboard.press("Enter");
  await page.keyboard.type("ship it");
  await expect(editor.locator('ul[data-type="taskList"] li > div')).toHaveText("ship it");
  await page.keyboard.press("Enter");
  await page.keyboard.press("Enter");

  // A table, sorted from the column menu (the header row stays on top).
  await page.keyboard.type("/table");
  await page.keyboard.press("Enter");
  for (const cell of ["Name", "", "", "zed", "", "", "amy"]) {
    if (cell) await page.keyboard.type(cell);
    await page.keyboard.press("Tab");
  }
  await editor.locator("td").filter({ hasText: "zed" }).click();
  await page.getByRole("button", { name: "Column actions" }).click();
  await page.getByRole("menuitem", { name: "Sort ascending" }).click();
  await expect(editor.locator("tr td:first-child")).toHaveText(["amy", "zed"]);
  await expect(editor.locator("th").first()).toHaveText("Name");

  // The smiley under the description adds a reaction; the pill takes it back.
  await page.getByRole("button", { name: "Add reaction" }).click();
  await page.getByLabel("Search emoji").fill("white_check");
  await page.keyboard.press("Enter");
  const pill = page.getByRole("list", { name: "Reactions" }).getByRole("button", { name: /^✅ 1/ });
  await expect(pill).toHaveAttribute("aria-pressed", "true");
  await page.reload();
  await expect(pill).toBeVisible();
  await pill.click();
  await expect(page.getByRole("list", { name: "Reactions" })).toHaveCount(0);

  // An image upload lands inline and is served only to signed-in members.
  const chooser = page.waitForEvent("filechooser");
  await page.getByRole("button", { name: "Insert image" }).click();
  await (await chooser).setFiles({ name: "dot.png", mimeType: "image/png", buffer: PNG });
  const image = editor.getByRole("img", { name: "dot.png" });
  await expect(image).toBeVisible({ timeout: 10_000 });
  await image.hover();
  await expect(page.getByRole("button", { name: "Open full size" })).toBeVisible();
  await expect(page.getByRole("button", { name: "Resize image from the right" })).toBeAttached();
  const src = (await image.getAttribute("src")) ?? "";
  expect((await page.request.get(src)).status()).toBe(200);
  const anonymous = await playwright.request.newContext({ baseURL });
  expect((await anonymous.get(src)).status()).toBe(401);
  await anonymous.dispose();

  // Property changes show up in the activity feed.
  await page
    .getByRole("button", { name: /^Priority/ })
    .first()
    .click();
  await page.getByRole("option", { name: "Urgent" }).click();
  await expect(page.getByText("set priority to")).toBeVisible();
  await expect(page.getByRole("region", { name: "Activity" }).getByText("Urgent")).toBeVisible();
});

test("comments: mentions with hover cards, threads, reactions, edit and delete", async ({
  page,
}) => {
  const id = unique();
  await onboardOwner(page, id);
  await page.getByRole("button", { name: "Skip for now" }).click();
  await expect(page.getByText("No issues yet")).toBeVisible();
  await page.keyboard.press("c");
  const dialog = page.getByRole("dialog", { name: "New issue" });
  await dialog.getByLabel("Issue title", { exact: true }).fill(`Talk ${id}`);
  await page.keyboard.press("ControlOrMeta+Enter");
  await page
    .getByRole("link", { name: new RegExp(`Talk ${id}`) })
    .first()
    .click();

  // A comment that mentions someone, posted with Ctrl+Enter.
  const box = page.getByRole("textbox", { name: "Leave a comment" });
  await box.click();
  await page.keyboard.type("Looks good, cc @Ol");
  await page.getByRole("listbox", { name: "Mention someone" }).getByRole("option").first().click();
  await page.keyboard.type("thanks");
  await page.keyboard.press("ControlOrMeta+Enter");
  const thread = page.getByRole("region", { name: /Thread started by/ });
  const first = thread.getByRole("article").first();
  await expect(first).toContainText("Looks good, cc @");
  await expect(box).toHaveText("");

  // Hovering the mention shows who it is.
  await first.locator(".mention").hover();
  const card = page.getByRole("region", { name: /^About / });
  await expect(card).toBeVisible();
  await expect(card).toContainText("Online");
  await expect(card).toContainText("local time");
  await page.mouse.move(0, 0);

  // Reply in the thread.
  await thread.getByRole("button", { name: "Leave a reply…" }).click();
  await expect(thread.getByRole("textbox", { name: "Reply" })).toBeFocused();
  await page.keyboard.type("A reply");
  await thread.getByRole("button", { name: "Reply", exact: true }).click();
  await expect(thread.getByRole("article")).toHaveCount(2);

  // React to the first comment.
  await first.hover();
  await first.getByRole("button", { name: "Add reaction" }).click();
  await page.getByLabel("Search emoji").fill("tada");
  await page.keyboard.press("Enter");
  const pill = first.getByRole("button", { name: /^🎉 1/ });
  await expect(pill).toHaveAttribute("aria-pressed", "true");

  // Edit: marked as edited.
  await first.hover();
  await first.getByRole("button", { name: "Comment actions" }).click();
  await page.getByRole("menuitem", { name: "Edit" }).click();
  const edit = first.getByRole("textbox", { name: "Edit comment" });
  await edit.press("ControlOrMeta+End");
  await page.keyboard.type(" (updated)");
  await first.getByRole("button", { name: "Save" }).click();
  await expect(first).toContainText("(updated)");
  await expect(first.getByText("(edited)")).toBeVisible();

  // Everything survives a reload (synced through the server).
  await page.reload();
  await expect(thread.getByRole("article")).toHaveCount(2);
  await expect(
    thread.getByRole("article").first().getByRole("button", { name: /^🎉 1/ }),
  ).toBeVisible();

  // Deleting the thread's first comment asks first, then removes the whole thread.
  const again = thread.getByRole("article").first();
  await again.hover();
  await again.getByRole("button", { name: "Comment actions" }).click();
  await page.getByRole("menuitem", { name: "Delete" }).click();
  await page
    .getByRole("dialog", { name: "Delete this thread?" })
    .getByRole("button", { name: "Delete" })
    .click();
  await expect(thread).toHaveCount(0);
});

test("sub-issues: created inline with status, due date and the next one ready", async ({
  page,
}) => {
  const id = unique();
  await onboardOwner(page, id);
  await page.getByRole("button", { name: "Skip for now" }).click();
  await expect(page.getByText("No issues yet")).toBeVisible();
  await page.keyboard.press("c");
  const dialog = page.getByRole("dialog", { name: "New issue" });
  await dialog.getByLabel("Issue title", { exact: true }).fill(`Parent ${id}`);
  await page.keyboard.press("ControlOrMeta+Enter");
  await page
    .getByRole("link", { name: new RegExp(`Parent ${id}`) })
    .first()
    .click();

  await page.getByRole("button", { name: "Add sub-issue" }).click();
  const card = page.getByRole("region", { name: "New sub-issue" });
  const title = card.getByLabel("Sub-issue title");
  await expect(title).toBeFocused();

  // Status from the icon left of the title.
  await card.getByRole("button", { name: /^Status:/ }).click();
  await page.getByRole("option", { name: /In Progress/ }).click();
  await expect(card.getByRole("button", { name: "Status: In Progress" })).toBeVisible();

  // "More" reveals the due date chip and opens its picker.
  await card.getByRole("button", { name: "More properties" }).click();
  await page.getByRole("menuitem", { name: "Set due date" }).click();
  await page.getByRole("button", { name: "Tomorrow" }).click();
  await expect(card.getByRole("button", { name: /^Due date: \d{4}-/ })).toBeVisible();

  await title.fill("First child");
  await card.getByLabel("Sub-issue description").fill("Details here");
  await card.getByRole("button", { name: "Create" }).click();
  const list = page.getByRole("region", { name: "Sub-issues" });
  await expect(list.getByRole("link", { name: /First child/ })).toBeVisible();

  // The card stays open for the next one, keeping the status; Enter in the title creates.
  await expect(title).toHaveValue("");
  await expect(card.getByRole("button", { name: "Status: In Progress" })).toBeVisible();
  await title.fill("Second child");
  await title.press("Enter");
  await expect(list.getByRole("link", { name: /Second child/ })).toBeVisible();
  await expect(list.getByText("0/2")).toBeVisible();

  // Escape closes it.
  await title.press("Escape");
  await expect(card).toHaveCount(0);
});
