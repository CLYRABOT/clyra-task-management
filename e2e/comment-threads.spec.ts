import { expect, test } from "@playwright/test";
import { onboardOwner, unique } from "./helpers.ts";

test("comment threads: resolve folds a thread, reopen and reply bring it back", async ({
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

  // Resolve: the thread folds to one line, and stays folded after a reload.
  // Saved before the reload: pending changes live in memory until the server has them.
  const saved = page.waitForResponse(
    (r) => r.url().includes("/sync/mutate") && (r.request().postData() ?? "").includes('"resolve"'),
  );
  await thread.getByRole("button", { name: "Resolve" }).click();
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
  await expect(thread.getByRole("button", { name: "Resolve" })).toBeVisible();
  await expect(thread).not.toContainText("Resolved by");

  // Resolve again, then a reply reopens it.
  await thread.getByRole("button", { name: "Resolve" }).click();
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
  await expect(thread.getByRole("button", { name: "Resolve" })).toBeVisible();
  await page.reload();
  await expect(thread.getByRole("article")).toHaveCount(2);
});
