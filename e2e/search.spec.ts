import { expect, type Page, test } from "@playwright/test";
import { onboardOwner, unique } from "./helpers.ts";

async function newIssue(page: Page, title: string) {
  await page.keyboard.press("c");
  const dialog = page.getByRole("dialog", { name: "New issue" });
  await dialog.getByLabel("Issue title", { exact: true }).fill(title);
  await page.keyboard.press("ControlOrMeta+Enter");
  await expect(dialog).toBeHidden();
}

test("search: titles, identifiers in both forms, phrases, recent issues, find in view", async ({
  page,
}) => {
  test.setTimeout(60_000);
  const id = unique();
  const urlKey = await onboardOwner(page, id);
  await page.getByRole("button", { name: "Skip for now" }).click();
  await expect(page.getByText("No issues yet")).toBeVisible();
  await newIssue(page, "Login page crashes on Safari");
  await newIssue(page, "Sync engine drops deltas");

  // Find in view filters the list by title.
  await page.locator("h1").first().click();
  await page.keyboard.press("ControlOrMeta+f");
  await page.getByRole("textbox", { name: "Find in view" }).fill("sync");
  const list = page.getByRole("main");
  await expect(list.getByText("Sync engine drops deltas")).toBeVisible();
  await expect(list.getByText("Login page crashes on Safari")).toBeHidden();
  await page.keyboard.press("Escape");
  await expect(list.getByText("Login page crashes on Safari")).toBeVisible();

  // "/" opens search.
  await page.locator("h1").first().click();
  await page.keyboard.press("/");
  await expect(page).toHaveURL(new RegExp(`/${urlKey}/search`));
  const box = page.getByRole("textbox", { name: "Search issues, projects and documents" });
  const results = page.getByRole("list", { name: "Issue results" });

  await box.fill("cras");
  await expect(results.getByRole("link")).toHaveCount(1);
  await expect(results.locator("mark")).toHaveText("cras");
  await box.fill("ENG-2");
  await expect(results.getByRole("link")).toHaveCount(1);
  await expect(results).toContainText("Sync engine drops deltas");
  await box.fill("eng1");
  await expect(results).toContainText("Login page crashes on Safari");
  await box.fill('"page crashes"');
  await expect(results.getByRole("link")).toHaveCount(1);
  await box.fill('"crashes page"');
  await expect(page.getByText("No issues match.")).toBeVisible();

  // Opening a result records it; the empty screen and O then I list it.
  await box.fill("sync");
  await box.press("Enter");
  await results.getByRole("link", { name: /Sync engine/ }).click();
  await expect(page).toHaveURL(new RegExp(`/${urlKey}/issue/ENG-2$`));
  await page.goto(`/${urlKey}/search`);
  await expect(page.getByRole("button", { name: "sync" })).toBeVisible();
  await expect(page.getByRole("list", { name: "Recent issues" })).toContainText("ENG-2");
  await page.getByRole("button", { name: "Recent issues" }).click();
  await expect(page.getByRole("dialog", { name: "Recent issues" })).toContainText(
    "Sync engine drops deltas",
  );
});
