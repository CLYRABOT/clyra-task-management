import { expect, test } from "@playwright/test";
import { onboardOwner, unique } from "./helpers.ts";

test("sub-teams: create under a parent, nest in the sidebar, inherit statuses, un-nest, convert back", async ({
  page,
}) => {
  const urlKey = await onboardOwner(page, unique());
  await page.getByRole("button", { name: "Skip for now" }).click();

  await page.goto(`/${urlKey}/settings/new-team`);
  await page.getByLabel("Icon & Name").fill("Mobile");
  await page.getByLabel("Identifier").fill("MOB");
  await page.getByRole("combobox", { name: "Parent team" }).click();
  await page.getByRole("option", { name: /Engineering/ }).click();
  await page.getByRole("button", { name: "Create team" }).click();
  await expect(page).toHaveURL(new RegExp(`/${urlKey}/settings/teams/MOB$`));

  // The sidebar nests it under its parent.
  const nested = page.getByRole("list", { name: "Engineering sub-teams" });
  await expect(nested.getByRole("button", { name: "Mobile team", exact: true })).toBeVisible();

  const hierarchy = page.getByRole("region", { name: "Team hierarchy" });
  await expect(hierarchy.getByText("A sub-team of Engineering")).toBeVisible();
  await hierarchy.getByRole("switch", { name: "Use the parent's statuses" }).click();
  await expect(page.getByText("Mobile uses Engineering's statuses")).toBeVisible();

  // The parent lists it, and its issues show in the parent's views.
  await page.goto(`/${urlKey}/settings/teams/ENG`);
  await expect(
    page.getByRole("list", { name: "Sub-teams" }).getByRole("link", { name: /Mobile/ }),
  ).toBeVisible();

  // Un-nest.
  await page.goto(`/${urlKey}/settings/teams/MOB`);
  await hierarchy.getByRole("combobox", { name: "Parent team" }).click();
  await page.getByRole("option", { name: "No parent team" }).click();
  await page
    .getByRole("dialog", { name: "Remove Mobile from Engineering?" })
    .getByRole("button", { name: "Remove from parent" })
    .click();
  await expect(page.getByText("Mobile has no parent team")).toBeVisible();
  await expect(nested).toHaveCount(0);
  // Converting a top-level team goes through the wizard (T23).
  await hierarchy.getByRole("combobox", { name: "Parent team" }).click();
  await page.getByRole("option", { name: /Engineering/ }).click();
  const wizard = page.getByRole("dialog", { name: /Make Mobile a sub-team of Engineering/ });
  await expect(wizard.getByRole("region", { name: "Statuses" })).toBeVisible();
  await wizard.getByRole("button", { name: "Convert to sub-team" }).click();
  await expect(page.getByText("Mobile is now a sub-team of Engineering")).toBeVisible();
  await expect(nested.getByRole("button", { name: "Mobile team", exact: true })).toBeVisible();
});
