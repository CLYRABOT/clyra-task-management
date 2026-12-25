import { expect, test } from "@playwright/test";
import { onboardOwner, unique } from "./helpers.ts";

test("project page: edit properties, post an update, milestones, activity, issues, delete", async ({
  page,
}) => {
  const id = unique();
  const urlKey = await onboardOwner(page, id);
  await page.getByRole("button", { name: "Skip for now" }).click();
  await expect(page.getByText("No issues yet")).toBeVisible();

  // A bare project from the dialog, opened from the list.
  await page.goto(`/${urlKey}/projects`);
  await page.getByRole("button", { name: "Create new project" }).click();
  const dialog = page.getByRole("dialog", { name: "New project" });
  const name = `Atlas ${id}`;
  await dialog.getByLabel("Project name").fill(name);
  await dialog.getByRole("button", { name: "Create project" }).click();
  await expect(dialog).toBeHidden();
  await page.getByRole("link", { name: new RegExp(name) }).click();
  await expect(page).toHaveURL(new RegExp(`/${urlKey}/project/[0-9a-f-]+$`));
  await expect(page.getByRole("heading", { level: 1, name })).toBeVisible();

  // Properties edit from the overview chips; the sidebar shows the same values.
  const overview = page.getByRole("region", { name: "Project properties" });
  await overview.getByRole("button", { name: "Priority: No priority" }).click();
  await page.getByRole("option", { name: "High" }).click();
  await expect(overview.getByRole("button", { name: "Priority: High" })).toBeVisible();
  const details = page.getByRole("complementary", { name: "Project details" });
  await expect(details.getByRole("button", { name: "Priority: High" })).toBeVisible();
  // The details panels start open and fold away from their headers, staying folded on reload.
  const progressToggle = details.getByRole("button", { name: "Progress" });
  await expect(progressToggle).toHaveAttribute("aria-expanded", "true");
  await progressToggle.click();
  await expect(details.getByText(/% complete/)).toBeHidden();
  await page.reload();
  await expect(details.getByRole("button", { name: "Progress" })).toHaveAttribute(
    "aria-expanded",
    "false",
  );
  await details.getByRole("button", { name: "Progress" }).click();
  await expect(details.getByText(/% complete/)).toBeVisible();
  await page.getByLabel("Summary").fill("Map every service");
  await page.getByLabel("Summary").press("Enter");

  // First update: health and a write-up.
  await page.getByRole("button", { name: "Write first project update" }).click();
  const composer = page.getByRole("region", { name: "New update" });
  await composer.getByRole("button", { name: "Health: On track" }).click();
  await page.getByRole("option", { name: "At risk" }).click();
  await composer.getByRole("textbox", { name: "Update" }).click();
  await page.keyboard.type("Waiting on the vendor contract.");
  await composer.getByRole("button", { name: "Post update" }).click();
  const card = page.getByRole("article", { name: /Update by/ });
  await expect(card).toContainText("At risk");
  await expect(card).toContainText("Waiting on the vendor contract.");

  // Milestones: add two, rename one.
  await page.getByRole("button", { name: "Milestone", exact: true }).click();
  await page.getByLabel("Milestone name").fill("Discovery");
  await page.keyboard.press("Enter");
  await page.getByLabel("Milestone name").fill("Rollout");
  await page.keyboard.press("Enter");
  await page.getByRole("button", { name: "Cancel" }).click();
  await page.getByRole("button", { name: "Milestone actions: Rollout" }).click();
  await page.getByRole("menuitem", { name: "Edit" }).click();
  await page.getByLabel("Milestone name").fill("Launch");
  await page.getByRole("button", { name: "Save" }).click();
  await expect(details.getByRole("link", { name: /Launch/ })).toBeVisible();

  // Everything shows in the activity feed, and survives a reload.
  await page.reload();
  await page
    .getByRole("navigation", { name: "Project" })
    .getByRole("link", { name: "Activity" })
    .click();
  await expect(page).toHaveURL(/\/activity$/);
  const feed = page.getByRole("list", { name: "Project activity" });
  await expect(feed).toContainText("created the project");
  await expect(feed).toContainText("set priority to High");
  await expect(feed).toContainText("added milestone Discovery");
  await expect(feed).toContainText("renamed milestone Rollout to Launch");
  await expect(feed.getByRole("article")).toContainText("Waiting on the vendor contract.");

  // Issues tab: a new issue lands in the project and the chosen milestone.
  await details.getByRole("link", { name: /Discovery/ }).click();
  await expect(page).toHaveURL(/\/issues\?milestone=/);
  await page.getByRole("button", { name: "New issue in this project" }).click();
  const create = page.getByRole("dialog", { name: "New issue" });
  await expect(create.getByRole("button", { name: `Project: ${name}` })).toBeVisible();
  await create.getByLabel("Issue title", { exact: true }).fill(`Inventory ${id}`);
  await page.keyboard.press("ControlOrMeta+Enter");
  await expect(page.getByTestId("issue-list")).toContainText(`Inventory ${id}`);
  await expect(
    page.getByRole("navigation", { name: "Filter by milestone" }).getByRole("link", {
      name: /Discovery/,
    }),
  ).toContainText("1");

  // Delete from the menu, with a confirmation.
  await page.getByRole("button", { name: "Project actions" }).click();
  await page.getByRole("menuitem", { name: "Delete project" }).click();
  await page.getByRole("dialog").getByRole("button", { name: "Delete project" }).click();
  await expect(page).toHaveURL(new RegExp(`/${urlKey}/projects$`));
  await expect(page.getByRole("button", { name: "Create new project" })).toBeVisible();
});
