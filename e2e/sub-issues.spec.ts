import { expect, type Page, test } from "@playwright/test";
import { onboardOwner, unique } from "./helpers.ts";

async function setStatus(page: Page, name: string) {
  const props = page.getByRole("complementary", { name: "Properties" });
  await props.getByRole("button", { name: /^Status:/ }).click();
  await page.getByRole("option", { name }).click();
  await expect(props.getByRole("button", { name: `Status: ${name}` })).toBeVisible();
}

test("sub-issues: inherit the parent's priority and close the parent by team rule", async ({
  page,
}) => {
  const id = unique();
  const urlKey = await onboardOwner(page, id);
  await page.getByRole("button", { name: "Skip for now" }).click();
  await expect(page.getByText("No issues yet")).toBeVisible();

  // The rule is off until the team turns it on.
  await page.getByRole("link", { name: "Team settings" }).click();
  await expect(page).toHaveURL(new RegExp(`/${urlKey}/settings/teams/ENG$`));
  await page
    .getByRole("region", { name: "Team setup" })
    .getByRole("link", { name: "General", exact: true })
    .click();
  const rule = page.getByRole("switch", {
    name: "Close the parent when all its sub-issues are done",
  });
  await expect(rule).not.toBeChecked();
  await rule.click();
  await expect(rule).toBeChecked();
  await page.reload();
  await expect(rule).toBeChecked();
  // Team settings live in settings mode; go back to the app for the issue work.
  await page.getByRole("button", { name: "Back to app" }).first().click();
  await expect(page.getByRole("link", { name: /^Issues/ })).toBeVisible();

  await page.keyboard.press("c");
  const dialog = page.getByRole("dialog", { name: "New issue" });
  await dialog.getByLabel("Issue title", { exact: true }).fill(`Parent ${id}`);
  await dialog.getByRole("button", { name: /^Priority/ }).click();
  await page.getByRole("option", { name: "High" }).click();
  await page.keyboard.press("ControlOrMeta+Enter");
  await expect(dialog).toBeHidden();
  await page.getByRole("link", { name: /^Issues/ }).click();
  await page
    .getByRole("link", { name: new RegExp(`Parent ${id}`) })
    .first()
    .click();
  const parentUrl = page.url();

  // New sub-issues start with the parent's priority.
  await page.getByRole("button", { name: "Add sub-issue" }).click();
  const card = page.getByRole("region", { name: "New sub-issue" });
  await expect(card.getByRole("button", { name: "Priority: High" })).toBeVisible();
  await card.getByLabel("Sub-issue title").fill("Write it");
  await card.getByLabel("Sub-issue title").press("Enter");
  await card.getByLabel("Sub-issue title").fill("Ship it");
  await card.getByLabel("Sub-issue title").press("Enter");
  const list = page.getByRole("region", { name: "Sub-issues" });
  await expect(list.getByText("0/2")).toBeVisible();
  await card.getByLabel("Sub-issue title").press("Escape");

  // Finishing both sub-issues completes the parent.
  for (const name of ["Write it", "Ship it"]) {
    await page.goto(parentUrl);
    await list.getByRole("link", { name: new RegExp(name) }).click();
    await setStatus(page, "Done");
  }
  await page.goto(parentUrl);
  await expect(
    page
      .getByRole("complementary", { name: "Properties" })
      .getByRole("button", { name: "Status: Done" }),
  ).toBeVisible();
  await expect(page.getByText(/Clyra moved from Todo to Done/)).toBeVisible();
});
