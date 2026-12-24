import { expect, test } from "@playwright/test";
import { onboardOwner, unique } from "./helpers.ts";

test("cycles: enable, plan an issue into one, rename it, move the issue on", async ({ page }) => {
  const id = unique();
  const urlKey = await onboardOwner(page, id);
  await page.getByRole("button", { name: "Skip for now" }).click();
  await expect(page.getByText("No issues yet")).toBeVisible();

  // Cycles start off; the team turns them on from the Cycles page.
  await page.getByRole("link", { name: "Cycles" }).click();
  await expect(page).toHaveURL(new RegExp(`/${urlKey}/team/ENG/cycles$`));
  await page.getByRole("button", { name: "Enable cycles" }).click();
  const dialog = page.getByRole("dialog", { name: "Enable cycles" });
  await dialog.getByLabel("Cycle length").click();
  await page.getByRole("option", { name: "1 week" }).click();
  await dialog.getByRole("button", { name: "Enable cycles" }).click();
  await expect(dialog).toBeHidden();

  const current = page.getByRole("region", { name: "Current cycles" });
  await expect(current).toContainText("Cycle 1");
  const upcoming = page.getByRole("list", { name: "Upcoming cycles" });
  await expect(upcoming.getByRole("link")).toHaveCount(2);
  await expect(upcoming).toContainText("Cycle 3");

  // Plan an issue straight into the running cycle.
  await current.getByRole("link").click();
  await expect(page).toHaveURL(new RegExp(`/${urlKey}/team/ENG/cycle/1$`));
  await expect(page.getByRole("heading", { level: 1, name: "Cycle 1" })).toBeVisible();
  await page.getByRole("button", { name: "New issue in this cycle" }).click();
  const create = page.getByRole("dialog", { name: "New issue" });
  await expect(create.getByRole("button", { name: "Cycle: Cycle 1" })).toBeVisible();
  const title = `Tighten the release checklist ${id}`;
  await create.getByLabel("Issue title", { exact: true }).fill(title);
  await page.keyboard.press("ControlOrMeta+Enter");
  await expect(create).toBeHidden();
  const row = page.getByRole("link", { name: new RegExp(title) });
  await expect(row).toBeVisible();
  await expect(page.getByText("Scope")).toBeVisible();

  // A name replaces "Cycle 1" everywhere.
  await page.getByLabel("Cycle name").fill("Polish");
  await page.getByLabel("Cycle name").press("Enter");
  await expect(page.getByRole("heading", { level: 1, name: "Polish" })).toBeVisible();

  // On the issue: the cycle field, moved to the next cycle, with a line in the activity.
  await row.click();
  await expect(page).toHaveURL(new RegExp(`/${urlKey}/issue/ENG-\\d+$`));
  const details = page.getByRole("complementary", { name: "Properties" });
  await details.getByRole("button", { name: "Cycle: Polish" }).click();
  await page.getByRole("option", { name: /Cycle 2/ }).click();
  await expect(details.getByRole("button", { name: "Cycle: Cycle 2" })).toBeVisible();
  await expect(page.getByText(/moved from Polish to Cycle 2/)).toBeVisible();

  await page.reload();
  await expect(page.getByRole("button", { name: "Cycle: Cycle 2" }).first()).toBeVisible();
});
