import { expect, test } from "@playwright/test";
import { onboardOwner, unique } from "./helpers.ts";

test("subscriptions: follow an issue with the bell, team bell options", async ({ page }) => {
  const id = unique();
  const urlKey = await onboardOwner(page, id);
  await page.getByRole("button", { name: "Skip for now" }).click();
  await expect(page.getByText("No issues yet")).toBeVisible();

  // The team bell: both options start off and stay set after a reload.
  const bell = page.getByRole("button", { name: "Engineering notifications" });
  await bell.click();
  await expect(page.getByText("Send inbox notifications for")).toBeVisible();
  const added = page.getByRole("menuitemcheckbox", { name: "An issue is added to the team" });
  const done = page.getByRole("menuitemcheckbox", {
    name: "An issue is marked completed or canceled",
  });
  await expect(added).toHaveAttribute("aria-checked", "false");
  await added.click();
  // The menu stays open, so the second option can be set too.
  await expect(added).toHaveAttribute("aria-checked", "true");
  await expect(done).toHaveAttribute("aria-checked", "false");
  await expect(page.getByRole("menuitem", { name: /Slack notifications/ })).toHaveAttribute(
    "aria-disabled",
    "true",
  );
  await page.keyboard.press("Escape");
  await page.reload();
  await bell.click();
  await expect(added).toHaveAttribute("aria-checked", "true");
  await page.keyboard.press("Escape");

  // A new issue is followed by its creator.
  await page.getByRole("heading", { level: 1, name: "Issues" }).click();
  await page.keyboard.press("c");
  const dialog = page.getByRole("dialog", { name: "New issue" });
  const title = `Followed issue ${id}`;
  await dialog.getByLabel("Issue title", { exact: true }).fill(title);
  await page.keyboard.press("ControlOrMeta+Enter");
  await expect(dialog).toBeHidden();
  await page.getByRole("link", { name: new RegExp(title) }).click();
  await expect(page).toHaveURL(new RegExp(`/${urlKey}/issue/ENG-\\d+$`));
  const unsubscribe = page.getByRole("button", { name: "Unsubscribe" });
  await expect(unsubscribe).toHaveAttribute("aria-pressed", "true");

  // My issues lists it under Subscribed.
  await page.goto(`/${urlKey}/my-issues`);
  await page.getByRole("tab", { name: /Subscribed/ }).click();
  await expect(page.getByRole("link", { name: new RegExp(title) })).toBeVisible();

  // Unsubscribe with the bell, subscribe again with Shift+S; it survives a reload.
  await page.getByRole("link", { name: new RegExp(title) }).click();
  await unsubscribe.click();
  const subscribe = page.getByRole("button", { name: "Subscribe", exact: true });
  await expect(subscribe).toHaveAttribute("aria-pressed", "false");
  await page.reload();
  await expect(subscribe).toBeVisible();
  await page.getByRole("heading", { level: 1 }).click();
  await page.keyboard.press("Shift+KeyS");
  await expect(unsubscribe).toBeVisible();
});
