import { expect, test } from "@playwright/test";
import { onboardOwner, unique } from "./helpers.ts";

async function createIssue(page: import("@playwright/test").Page, title: string) {
  await page.keyboard.press("c");
  const dialog = page.getByRole("dialog", { name: "New issue" });
  await dialog.getByLabel("Issue title", { exact: true }).fill(title);
  await page.keyboard.press("ControlOrMeta+Enter");
  await expect(dialog).toBeHidden();
}

test("archive: archive and restore an issue, restore a deleted issue", async ({ page }) => {
  const urlKey = await onboardOwner(page, unique());
  await page.getByRole("button", { name: "Skip for now" }).click();
  await expect(page.getByText("No issues yet")).toBeVisible();
  await createIssue(page, "Old spike");
  await createIssue(page, "Wrong idea");

  await page.goto(`/${urlKey}/issue/ENG-1`);
  await page.getByRole("button", { name: "Issue actions" }).click();
  await page.getByRole("menuitem", { name: "Archive issue" }).click();
  await expect(page).toHaveURL(new RegExp(`/${urlKey}/team/ENG/all$`));

  await page.goto(`/${urlKey}/issue/ENG-2`);
  await page.getByRole("button", { name: "Issue actions" }).click();
  await page.getByRole("menuitem", { name: "Delete issue" }).click();
  await expect(page).toHaveURL(new RegExp(`/${urlKey}/team/ENG/all$`));
  await expect(page.getByText("Old spike")).toHaveCount(0);
  await expect(page.getByText("Wrong idea")).toHaveCount(0);

  // G X opens the team's archive.
  await page.keyboard.press("g");
  await page.keyboard.press("x");
  await expect(page).toHaveURL(new RegExp(`/${urlKey}/team/ENG/archive$`));
  const archived = page.getByRole("list", { name: "Archived issues" });
  await expect(archived.getByText("Old spike")).toBeVisible();
  const deleted = page.getByRole("list", { name: "Recently deleted" });
  await expect(deleted.getByText("Wrong idea")).toBeVisible();

  await archived.getByRole("button", { name: "Restore ENG-1" }).click();
  await expect(archived).toHaveCount(0);
  await deleted.getByRole("button", { name: "Restore ENG-2" }).click();
  await expect(page.getByText("Wrong idea")).toHaveCount(0);

  await page.goto(`/${urlKey}/team/ENG/all`);
  await expect(page.getByText("Old spike")).toBeVisible();
  await expect(page.getByText("Wrong idea")).toBeVisible();
});
