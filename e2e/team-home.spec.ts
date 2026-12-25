import { expect, test } from "@playwright/test";
import { onboardOwner, unique } from "./helpers.ts";

test("team home: description, pinned link and issue, members tab", async ({ page }) => {
  const id = unique();
  const urlKey = await onboardOwner(page, id);
  await page.getByRole("button", { name: "Skip for now" }).click();
  await expect(page.getByText("No issues yet")).toBeVisible();

  await page.keyboard.press("c");
  const dialog = page.getByRole("dialog", { name: "New issue" });
  await dialog.getByLabel("Issue title", { exact: true }).fill("Runbook review");
  await page.keyboard.press("ControlOrMeta+Enter");
  await expect(dialog).toBeHidden();

  // The team name in the issues header leads to the team's home.
  await page.goto(`/${urlKey}/team/ENG/all`);
  await page.getByRole("link", { name: "Engineering", exact: true }).click();
  await expect(page).toHaveURL(new RegExp(`/${urlKey}/team/ENG$`));
  await expect(page.getByRole("heading", { level: 1, name: "Engineering" })).toBeVisible();

  const description = page.getByRole("textbox", { name: "Team description" });
  await description.fill("Builds the API and keeps it running.");
  await description.blur();
  await page.reload();
  await expect(description).toHaveValue("Builds the API and keeps it running.");

  await page.getByRole("button", { name: "Pin a resource" }).click();
  const pin = page.getByRole("dialog", { name: "Pin a resource" });
  await pin.getByLabel("Link", { exact: true }).fill("docs.example.com/oncall");
  await pin.getByLabel("Label (optional)").fill("On-call guide");
  await pin.getByRole("button", { name: "Pin link" }).click();
  const pinned = page.getByRole("list", { name: "Pinned resources" });
  await expect(pinned.getByRole("link", { name: /On-call guide/ })).toHaveAttribute(
    "href",
    "https://docs.example.com/oncall",
  );

  await page.getByRole("button", { name: "Pin a resource" }).click();
  await pin.getByRole("radio", { name: "Issue" }).click();
  await pin.getByRole("option", { name: /Runbook review/ }).click();
  await expect(pinned.getByRole("link", { name: /ENG-1\s*Runbook review/ })).toBeVisible();

  await pinned.getByRole("link", { name: /On-call guide/ }).hover();
  await page.getByRole("button", { name: "Unpin On-call guide" }).click();
  await expect(pinned.getByRole("link", { name: /On-call guide/ })).toHaveCount(0);
  await page.reload();
  await expect(pinned.getByRole("link", { name: /Runbook review/ })).toBeVisible();

  await page
    .getByRole("navigation", { name: "Team" })
    .getByRole("link", { name: "Members" })
    .click();
  await expect(page).toHaveURL(/\/team\/ENG\?tab=members$/);
  await expect(
    page.getByRole("list", { name: "Team members" }).getByText("Owner", { exact: true }),
  ).toBeVisible();

  // Settings link back to the team's home.
  await page.goto(`/${urlKey}/settings/teams/ENG`);
  await page.getByRole("link", { name: "Team overview" }).click();
  await expect(page).toHaveURL(new RegExp(`/${urlKey}/team/ENG$`));
});
