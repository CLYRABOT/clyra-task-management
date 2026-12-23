import { expect, test } from "@playwright/test";
import { onboardOwner, unique } from "./helpers.ts";

test("themes: changes apply at once, are saved to the account and follow you", async ({
  browser,
  page,
}) => {
  const urlKey = await onboardOwner(page, unique());
  await page.getByRole("button", { name: "Skip for now" }).click();
  await expect(page.getByText("No issues yet")).toBeVisible();

  await page.getByRole("button", { name: "Account menu" }).click();
  await page.getByRole("menuitem", { name: "Themes" }).click();
  const sheet = page.getByRole("dialog", { name: "Themes" });
  await expect(sheet).toBeVisible();

  const html = page.locator("html");
  await sheet
    .getByRole("radiogroup", { name: "Appearance" })
    .getByRole("radio", { name: "Dark" })
    .click();
  await expect(html).toHaveClass(/dark/);
  await sheet.getByRole("radio", { name: "Violet" }).click();
  await expect(html).toHaveAttribute("data-accent", "violet");
  await sheet.getByRole("radio", { name: /Compact/ }).click();
  await expect(html).toHaveAttribute("data-density", "compact");
  await sheet.getByRole("radio", { name: "Classic" }).click();
  await expect(html).toHaveAttribute("data-layout", "classic");
  await sheet.getByRole("radio", { name: /Geist Mono/ }).click();
  await expect(html).toHaveAttribute("data-font", "geist-mono");
  await sheet.getByRole("button", { name: "Done" }).click();
  await expect(sheet).toBeHidden();

  // Saved on the server: a fresh browser (no local copy) signed in as the same person gets it.
  const other = await browser.newContext({ storageState: await page.context().storageState() });
  const second = await other.newPage();
  await second.evaluate(() => localStorage.clear()).catch(() => {});
  await second.goto(`/${urlKey}/team/ENG/all`);
  const html2 = second.locator("html");
  await expect(html2).toHaveClass(/dark/);
  await expect(html2).toHaveAttribute("data-accent", "violet");
  await expect(html2).toHaveAttribute("data-font", "geist-mono");
  await other.close();

  // Reset to defaults.
  await page.getByRole("button", { name: "Account menu" }).click();
  await page.getByRole("menuitem", { name: "Themes" }).click();
  await sheet.getByRole("button", { name: "Reset to defaults" }).click();
  await expect(html).toHaveAttribute("data-accent", "blue");
  await expect(html).toHaveAttribute("data-layout", "modern");
});
