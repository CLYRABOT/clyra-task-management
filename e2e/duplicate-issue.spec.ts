import { expect, test } from "@playwright/test";
import { onboardOwner, unique } from "./helpers.ts";

test("duplicate issue: copies its properties and, when asked, its sub-issues", async ({ page }) => {
  const id = unique();
  await onboardOwner(page, id);
  await page.getByRole("button", { name: "Skip for now" }).click();
  await expect(page.getByText("No issues yet")).toBeVisible();

  await page.keyboard.press("c");
  const dialog = page.getByRole("dialog", { name: "New issue" });
  await dialog.getByLabel("Issue title", { exact: true }).fill(`Audit billing ${id}`);
  await dialog.getByRole("button", { name: /^Priority/ }).click();
  await page.getByRole("option", { name: "High" }).click();
  await page.keyboard.press("ControlOrMeta+Enter");
  await expect(dialog).toBeHidden();
  await page
    .getByRole("link", { name: new RegExp(`Audit billing ${id}`) })
    .first()
    .click();
  await expect(page).toHaveURL(/\/issue\/ENG-1$/);

  // Without sub-issues there is just "Duplicate".
  await page.getByRole("button", { name: "Issue actions" }).click();
  await expect(page.getByRole("menuitem", { name: "Duplicate with sub-issues" })).toHaveCount(0);
  await page.keyboard.press("Escape");

  await page.getByRole("button", { name: "Add sub-issue" }).click();
  const card = page.getByRole("region", { name: "New sub-issue" });
  await card.getByLabel("Sub-issue title").fill("Check invoices");
  await card.getByLabel("Sub-issue title").press("Enter");
  const list = page.getByRole("region", { name: "Sub-issues" });
  await expect(list.getByText("Check invoices")).toBeVisible();
  await card.getByLabel("Sub-issue title").press("Escape");

  // Duplicate with sub-issues: opens the copy, with the same title, priority and a copied sub-issue.
  await page.getByRole("button", { name: "Issue actions" }).click();
  await page.getByRole("menuitem", { name: "Duplicate with sub-issues" }).click();
  await expect(page).toHaveURL(/\/issue\/ENG-3$/);
  await expect(page.getByText("Duplicated as ENG-3")).toBeVisible();
  const props = page.getByRole("complementary", { name: "Properties" });
  await expect(props.getByRole("button", { name: "Priority: High" })).toBeVisible();
  await expect(page.getByRole("textbox", { name: "Issue title" })).toHaveValue(
    `Audit billing ${id}`,
  );
  await expect(list.getByRole("link", { name: /ENG-4.*Check invoices/ })).toBeVisible();
  await page.reload();
  await expect(list.getByRole("link", { name: /ENG-4.*Check invoices/ })).toBeVisible();

  // Plain "Duplicate" copies just the issue.
  await page.getByRole("button", { name: "Issue actions" }).click();
  await page.getByRole("menuitem", { name: "Duplicate", exact: true }).click();
  await expect(page).toHaveURL(/\/issue\/ENG-5$/);
  await expect(page.getByText("Break this issue into smaller pieces of work.")).toBeVisible();
});
