import { expect, test } from "@playwright/test";
import { onboardOwner, unique } from "./helpers.ts";

test("favorites: star pages, file them in a folder, remove, open with O F", async ({
  page,
}) => {
  const id = unique();
  const urlKey = await onboardOwner(page, id);
  await page.getByRole("button", { name: "Skip for now" }).click();
  await expect(page.getByText("No issues yet")).toBeVisible();

  const nav = page.getByRole("navigation", { name: "Main" });
  const favorites = nav.getByRole("list", { name: "Favorites" });
  // No favorites yet: no section.
  await expect(favorites).toHaveCount(0);

  // Star the team's issues view from its header.
  await nav.getByRole("link", { name: /^Issues/ }).click();
  await page.getByRole("button", { name: "Add to favorites" }).click();
  await expect(page.getByRole("button", { name: "Remove from favorites" })).toHaveAttribute(
    "aria-pressed",
    "true",
  );
  await expect(favorites.getByRole("link", { name: /All issues/ })).toBeVisible();

  // Alt+F stars the current page.
  await page.goto(`/${urlKey}/my-issues`);
  await page.getByRole("heading", { level: 1, name: "My issues" }).click();
  await page.keyboard.press("Alt+KeyF");
  await expect(page.getByRole("button", { name: "Remove from favorites" })).toBeVisible();
  const myIssues = favorites.getByRole("link", { name: "My issues" });
  await expect(myIssues).toBeVisible();

  // A folder, named in place.
  await nav.getByRole("button", { name: "New folder" }).click();
  const name = nav.getByRole("textbox", { name: "Folder name" });
  await expect(name).toBeFocused();
  await name.fill("Daily");
  await name.press("Enter");
  const folder = nav.getByRole("button", { name: "Daily", exact: true });
  await expect(folder).toBeVisible();

  // Drag My issues onto the folder: it moves inside.
  await myIssues.dragTo(folder);
  const inFolder = nav.getByRole("list", { name: "Daily" });
  await expect(inFolder.getByRole("link", { name: "My issues" })).toBeVisible();

  // Survives a reload.
  await page.reload();
  await expect(inFolder.getByRole("link", { name: "My issues" })).toBeVisible();
  await expect(favorites.getByRole("link", { name: /All issues/ })).toBeVisible();

  // O then F opens the picker.
  await page.getByRole("heading", { level: 1, name: "My issues" }).click();
  await page.keyboard.press("o");
  await page.keyboard.press("f");
  const picker = page.getByRole("dialog", { name: "Open favorite" });
  await expect(picker).toBeVisible();
  await picker.getByRole("option", { name: /All issues/ }).click();
  await expect(page).toHaveURL(new RegExp(`/${urlKey}/team/[^/]+/all$`));

  // Remove from the sidebar; deleting the folder keeps its favorites.
  await favorites.getByRole("link", { name: /All issues/ }).hover();
  await favorites.getByRole("button", { name: "Remove All issues from favorites" }).click();
  await expect(favorites.getByRole("link", { name: /All issues/ })).toHaveCount(0);
  await expect(page.getByRole("button", { name: "Add to favorites" })).toBeVisible();
  await folder.hover();
  await nav.getByRole("button", { name: "Daily folder actions" }).click();
  await page.getByRole("menuitem", { name: "Delete folder" }).click();
  await expect(folder).toHaveCount(0);
  await expect(favorites.getByRole("link", { name: "My issues" })).toBeVisible();
});
