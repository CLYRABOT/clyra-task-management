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
