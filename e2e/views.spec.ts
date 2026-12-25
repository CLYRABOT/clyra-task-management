import { expect, test } from "@playwright/test";
import { onboardOwner, unique } from "./helpers.ts";

test("views page: create views per scope, sections, star, team views page", async ({ page }) => {
  const id = unique();
  const urlKey = await onboardOwner(page, id);
  await page.getByRole("button", { name: "Skip for now" }).click();

  await page.getByRole("navigation", { name: "Main" }).getByRole("link", { name: "Views" }).click();
  await expect(page).toHaveURL(new RegExp(`/${urlKey}/views`));
  await expect(page.getByText("No views yet")).toBeVisible();

  // A personal view opens right after it's created.
  await page.getByRole("button", { name: "New view" }).first().click();
  let dialog = page.getByRole("dialog", { name: "New view" });
  await dialog.getByLabel("Name").fill("My bugs");
  await dialog.getByRole("button", { name: "Create view" }).click();
  await expect(page).toHaveURL(new RegExp(`/${urlKey}/view/[0-9a-f-]+$`));
  await expect(page.getByRole("heading", { level: 1, name: "My bugs" })).toBeVisible();

  // A workspace view lands in its own section.
  await page.goto(`/${urlKey}/views`);
  await page.getByRole("button", { name: "New view" }).first().click();
  dialog = page.getByRole("dialog", { name: "New view" });
  await dialog.getByLabel("Name").fill("Everything open");
  await dialog.getByLabel("Who can see it").click();
  await page.getByRole("option", { name: "Everyone in the workspace" }).click();
  await dialog.getByRole("button", { name: "Create view" }).click();
  await page.goto(`/${urlKey}/views`);
  await expect(
    page.getByRole("region", { name: "Workspace views" }).getByRole("link", {
      name: /Everything open/,
    }),
  ).toBeVisible();
  await expect(
    page.getByRole("region", { name: "Personal" }).getByRole("link", { name: /My bugs/ }),
  ).toBeVisible();

  // Starring a row adds it to the sidebar favorites.
  const row = page.getByRole("listitem").filter({ hasText: "Everything open" });
  await row.hover();
  await row.getByRole("button", { name: "Add to favorites" }).click();
  await expect(row.getByRole("button", { name: "Remove from favorites" })).toBeVisible();
  await expect(
    page.getByRole("navigation", { name: "Main" }).getByRole("link", { name: /Everything open/ }),
  ).toBeVisible();

  // Other tabs have their own lists.
  await page.getByRole("link", { name: "Projects", exact: true }).first().click();
  await expect(page.getByText("No views yet")).toBeVisible();

  // A team's Views page shows its views only, and new views there default to the team.
  await page
    .getByRole("navigation", { name: "Main" })
    .getByRole("link", { name: "Views" })
    .nth(1)
    .click();
  await expect(page).toHaveURL(/\/team\/[A-Z]+\/views/i);
  await page.getByRole("button", { name: "New view" }).first().click();
  dialog = page.getByRole("dialog", { name: "New view" });
  await dialog.getByLabel("Name").fill("Team triage");
  await dialog.getByRole("button", { name: "Create view" }).click();
  await page.goBack();
  await expect(page.getByRole("link", { name: /Team triage/ })).toBeVisible();
  await expect(page.getByRole("link", { name: /My bugs/ })).toBeHidden();
});

test("save a filtered list as a view, then edit, move, duplicate and delete it", async ({
  page,
}) => {
  const id = unique();
  const urlKey = await onboardOwner(page, id);
  await page.getByRole("button", { name: "Skip for now" }).click();

  // My issues is a view by itself: its tab saves as "assigned to me".
  await page.goto(`/${urlKey}/my-issues`);
  await page.keyboard.press("Alt+KeyV");
  let dialog = page.getByRole("dialog", { name: "New view" });
  await dialog.getByLabel("Name").fill("Mine");
  await dialog.getByRole("button", { name: "Create view" }).click();
  await expect(page).toHaveURL(new RegExp(`/${urlKey}/view/[0-9a-f-]+$`));

  // The name opens the view menu.
  const menu = page.getByRole("button", { name: "Mine: view options" });
  await menu.click();
  await page.getByRole("menuitem", { name: "Edit view…" }).click();
  dialog = page.getByRole("dialog", { name: "Edit view" });
  await dialog.getByLabel("Name").fill("Assigned to me");
  await dialog.getByRole("button", { name: "Save" }).click();
  await expect(page.getByRole("heading", { level: 1, name: "Assigned to me" })).toBeVisible();

  await page.getByRole("button", { name: "Assigned to me: view options" }).click();
  await page.getByRole("menuitem", { name: "Move to" }).click();
  await page.getByRole("menuitemradio", { name: "Workspace" }).click();
  await expect(page.getByText(/Workspace view/)).toBeVisible();

  await page.getByRole("button", { name: "Assigned to me: view options" }).click();
  await page.getByRole("menuitem", { name: "Duplicate view" }).click();
  await expect(
    page.getByRole("heading", { level: 1, name: "Assigned to me (copy)" }),
  ).toBeVisible();
  await expect(page.getByText(/Personal view/)).toBeVisible();

  await page.getByRole("button", { name: "Assigned to me (copy): view options" }).click();
  await page.getByRole("menuitem", { name: "Delete view…" }).click();
  await page
    .getByRole("dialog", { name: "Delete view?" })
    .getByRole("button", { name: "Delete view" })
    .click();
  await expect(page).toHaveURL(new RegExp(`/${urlKey}/views`));
  await expect(page.getByRole("link", { name: /Assigned to me \(copy\)/ })).toBeHidden();
  await expect(page.getByRole("link", { name: /Assigned to me/ })).toBeVisible();
});

test("view page: a template, its list, quick filters in the URL, save and reset", async ({
  page,
}) => {
  const id = unique();
  const urlKey = await onboardOwner(page, id);
  await page.getByRole("button", { name: "Skip for now" }).click();
  await page
    .getByRole("button", { name: /New issue/ })
    .first()
    .click();
  const create = page.getByRole("dialog");
  await create.getByLabel(/title/i).fill(`Fix login ${id}`);
  await create.getByRole("button", { name: /Create issue/ }).click();

  // A starter template becomes a personal view showing what it matches.
  await page.goto(`/${urlKey}/views`);
  await page.getByRole("button", { name: /My open issues/ }).click();
  await expect(page).toHaveURL(new RegExp(`/${urlKey}/view/[0-9a-f-]+$`));
  await page.goto(`/${urlKey}/views`);
  await page.getByRole("link", { name: /My open issues/ }).click();

  // Quick filter from the details panel: kept in the URL, then reset.
  const details = page.getByRole("complementary", { name: "View details" });
  await expect(details.getByText("Owner")).toBeVisible();
  const noProject = details.getByRole("button", { name: /No project/ });
  if (await noProject.isVisible()) {
    await noProject.click();
    await expect(page).toHaveURL(/[?&]f=/);
    const bar = page.getByRole("region", { name: "Unsaved changes" });
    await expect(bar.getByText("Project is None")).toBeVisible();
    await bar.getByRole("button", { name: "Reset" }).click();
    await expect(page).not.toHaveURL(/[?&]f=/);
    // Save folds it into the view.
    await noProject.click();
    await bar.getByRole("button", { name: "Save" }).click();
    await expect(page).not.toHaveURL(/[?&]f=/);
    await expect(bar).toBeHidden();
  }
});

test("team tabs: + adds a named tab beside Backlog, O V opens views", async ({ page }) => {
  const id = unique();
  const urlKey = await onboardOwner(page, id);
  await page.getByRole("button", { name: "Skip for now" }).click();
  await expect(page).toHaveURL(/\/team\/[A-Z]+\/all/i);

  const tabs = page.getByRole("navigation", { name: "Views" });
  await tabs.getByRole("button", { name: "New team view" }).click();
  const dialog = page.getByRole("dialog", { name: "Edit view" });
  await dialog.getByLabel("Name").fill("Triage");
  await dialog.getByRole("button", { name: "Save" }).click();
  await expect(page).toHaveURL(/\/team\/[A-Z]+\/view\/[0-9a-f-]+$/i);
  await expect(tabs.getByRole("link", { name: "Triage" })).toHaveAttribute("aria-current", "page");
  await tabs.getByRole("link", { name: "Backlog" }).click();
  await expect(tabs.getByRole("link", { name: "Triage" })).toBeVisible();

  // Team tabs stay out of the Views page lists.
  await page.goto(`/${urlKey}/views`);
  await expect(page.getByText("No views yet")).toBeVisible();

  await page.keyboard.press("o");
  await page.keyboard.press("v");
  const picker = page.getByRole("dialog", { name: "Open view" });
  await picker.getByLabel("Search views").fill("Tri");
  await picker.getByRole("option", { name: /Triage/ }).click();
  await expect(page).toHaveURL(/\/team\/[A-Z]+\/view\/[0-9a-f-]+$/i);
});
