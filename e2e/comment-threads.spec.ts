import { expect, test } from "@playwright/test";
import { onboardOwner, unique } from "./helpers.ts";

test("comment threads: collapse, resolve from the menu, reopen, reply reopens, issue from a comment", async ({
  page,
}) => {
  const id = unique();
  await onboardOwner(page, id);
  await page.getByRole("button", { name: "Skip for now" }).click();
  await expect(page.getByText("No issues yet")).toBeVisible();
  await page.keyboard.press("c");
  const dialog = page.getByRole("dialog", { name: "New issue" });
  await dialog.getByLabel("Issue title", { exact: true }).fill(`Threads ${id}`);
  await page.keyboard.press("ControlOrMeta+Enter");
  await page
    .getByRole("link", { name: new RegExp(`Threads ${id}`) })
    .first()
    .click();

  const box = page.getByRole("textbox", { name: "Leave a comment" });
  await box.click();
  await page.keyboard.type("Should we cache the lookups?");
  await page.keyboard.press("ControlOrMeta+Enter");
  const thread = page.getByRole("region", { name: /Thread started by/ });
  await expect(thread.getByRole("article")).toHaveCount(1);
  const menu = async (item: string) => {
    const first = thread.getByRole("article").first();
    await first.hover();
    await first.getByRole("button", { name: "Comment actions" }).click();
    await page.getByRole("menuitem", { name: item }).click();
  };

  // Any thread folds to one line and opens again.
  await thread.getByRole("article").hover();
  await thread.getByRole("button", { name: "Collapse thread" }).click();
  await expect(thread.getByRole("article")).toHaveCount(0);
  await thread.getByRole("button", { name: /Should we cache the lookups/ }).click();
  await expect(thread.getByRole("article")).toHaveCount(1);

  // Resolve: the thread folds to one line, and stays folded after a reload.
  // Saved before the reload: pending changes live in memory until the server has them.
  const saved = page.waitForResponse(
    (r) => r.url().includes("/sync/mutate") && (r.request().postData() ?? "").includes('"resolve"'),
  );
  await menu("Resolve thread");
  await saved;
  const folded = thread.getByRole("button", { name: /resolved a thread/ });
  await expect(folded).toContainText("Should we cache the lookups?");
  await expect(thread.getByRole("article")).toHaveCount(0);
  await page.reload();
  await expect(folded).toBeVisible();

  // Open it, then reopen it by hand.
  await folded.click();
  await expect(thread).toContainText("Resolved by Olly Owner");
  await thread.getByRole("button", { name: "Reopen" }).click();
  await expect(thread).not.toContainText("Resolved by");
  await expect(thread.getByRole("article")).toHaveCount(1);

  // Resolve again, then a reply reopens it.
  await menu("Resolve thread");
  await folded.click();
  await thread.getByRole("button", { name: "Leave a reply…" }).click();
  await page.keyboard.type("One more question");
  const replied = page.waitForResponse(
    (r) =>
      r.url().includes("/sync/mutate") &&
      (r.request().postData() ?? "").includes("One more question"),
  );
  await thread.getByRole("button", { name: "Reply", exact: true }).click();
  await replied;
  await expect(thread.getByRole("article")).toHaveCount(2);
  await expect(thread).not.toContainText("Resolved by");
  await page.reload();
  await expect(thread.getByRole("article")).toHaveCount(2);

  // A sub-issue from a comment: its text becomes the title, and the description quotes it.
  await menu("New sub-issue from comment");
  const dialog2 = page.getByRole("dialog", { name: "New issue" });
  await expect(dialog2).toContainText("Sub-issue of");
  await expect(dialog2.getByLabel("Issue title", { exact: true })).toHaveValue(
    "Should we cache the lookups?",
  );
  const description = dialog2.getByRole("textbox", { name: "Description" });
  await expect(description).toContainText("Olly Owner said in");
  await expect(description.getByRole("link", { name: `ENG-1 Threads ${id}` })).toBeVisible();
  await expect(description.locator("blockquote")).toContainText("Should we cache the lookups?");
  await dialog2.getByRole("button", { name: "Create issue" }).click();
  await expect(dialog2).toBeHidden();
  await expect(
    page.getByRole("region", { name: "Sub-issues" }).getByText("Should we cache the lookups?"),
  ).toBeVisible();

  // A new issue from a comment is linked back as related; the link can be dropped before creating.
  await menu("New issue from comment");
  await expect(dialog2.getByLabel("Issue title", { exact: true })).toBeFocused();
  await expect(dialog2.getByRole("button", { name: "Related issues: 1" })).toBeVisible();
  await dialog2.getByLabel("Issue title", { exact: true }).fill(`Cache lookups ${id}`);
  await dialog2.getByRole("button", { name: "Create issue" }).click();
  await expect(dialog2).toBeHidden();
  const relations = page.getByRole("complementary", { name: "Properties" }).getByRole("region", {
    name: "Relations",
  });
  await expect(relations).toContainText("Related");
  await expect(
    relations.getByRole("link", { name: new RegExp(`Cache lookups ${id}`) }),
  ).toBeVisible();
});
