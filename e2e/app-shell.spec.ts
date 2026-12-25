import { expect, test } from "@playwright/test";
import { onboardOwner, unique } from "./helpers.ts";

test("app shell: board, list, create and edit an issue", async ({ page }) => {
  const id = unique();
  const urlKey = await onboardOwner(page, id);
  await page.getByRole("button", { name: "Skip for now" }).click();

  // The workspace root lands on the first team's issues: a new team has none yet.
  await expect(page).toHaveURL(new RegExp(`/${urlKey}/team/ENG/all$`));
  await expect(page.getByText("No issues yet")).toBeVisible();
  await expect(page.getByRole("link", { name: "My issues" })).toBeVisible();

  // Create an issue with the "c" shortcut.
  await page.keyboard.press("c");
  const dialog = page.getByRole("dialog", { name: "New issue" });
  await expect(dialog).toBeVisible();
  await dialog.getByRole("button", { name: "Create issue" }).click();
  await expect(dialog.getByRole("alert")).toHaveText("Give the issue a title");
  const title = `Fix the flaky login test ${id}`;
  await dialog.getByLabel("Issue title", { exact: true }).fill(title);
  await dialog
    .getByLabel("Description", { exact: true })
    .fill("It fails about once in twenty runs.");
  await dialog.getByRole("button", { name: /^Priority/ }).click();
  await page.getByRole("option", { name: "High" }).click();
  await page.keyboard.press("ControlOrMeta+Enter");
  await expect(dialog).toBeHidden();

  // The board appears with the new issue; switch to the list layout.
  await expect(page.getByTestId("issue-board")).toBeVisible();
  await expect(page.getByRole("region", { name: "In Progress" })).toBeVisible();
  await page.getByRole("button", { name: "Display options" }).click();
  await page.getByRole("radio", { name: "List" }).click();
  await expect(page).toHaveURL(/layout=list/);
  await page.keyboard.press("Escape");
  await expect(page.getByTestId("issue-list")).toBeVisible();
  const row = page.getByRole("link", { name: new RegExp(title) });
  await expect(row).toBeVisible();

  // It was saved on the server: a reload bootstraps it again.
  await page.reload();
  await expect(row).toBeVisible();

  // Open it and change its priority.
  await row.click();
  await expect(page).toHaveURL(new RegExp(`/${urlKey}/issue/ENG-\\d+$`));
  await expect(page.getByLabel("Issue title", { exact: true })).toHaveValue(title);
  // The description opens as a live document seeded from the markdown it was created with.
  await expect(page.getByRole("textbox", { name: "Description" })).toHaveText(
    "It fails about once in twenty runs.",
  );
  await page.getByRole("button", { name: "Priority: High" }).click();
  await page.getByRole("option", { name: "Urgent" }).click();
  await expect(page.getByRole("button", { name: "Priority: Urgent" })).toBeVisible();

  // Rename inline.
  await page.getByLabel("Issue title", { exact: true }).fill(`${title} (renamed)`);
  await page.getByLabel("Issue title", { exact: true }).press("Enter");
  await expect(page.getByLabel("Issue title", { exact: true })).toHaveValue(`${title} (renamed)`);

  // Every edit reached the server and survives a reload.
  await page.waitForTimeout(300);
  await page.reload();
  await expect(page.getByLabel("Issue title", { exact: true })).toHaveValue(`${title} (renamed)`);
  await expect(page.getByRole("button", { name: "Priority: Urgent" })).toBeVisible();
});

test("changes appear live in another browser", async ({ browser, page }) => {
  const id = unique();
  const urlKey = await onboardOwner(page, id);
  await page.getByRole("button", { name: "Skip for now" }).click();
  await expect(page.getByText("No issues yet")).toBeVisible();

  // A second, separate browser context signed in as the same user.
  const other = await browser.newContext({ storageState: await page.context().storageState() });
  const second = await other.newPage();
  await second.goto(`/${urlKey}/team/ENG/all?layout=list`);
  await expect(second.getByText("No issues yet")).toBeVisible();

  await page.keyboard.press("c");
  const dialog = page.getByRole("dialog", { name: "New issue" });
  const title = `Live sync ${id}`;
  await dialog.getByLabel("Issue title", { exact: true }).fill(title);
  await page.keyboard.press("ControlOrMeta+Enter");

  await expect(second.getByRole("link", { name: new RegExp(title) })).toBeVisible({
    timeout: 5000,
  });
  await other.close();
});
