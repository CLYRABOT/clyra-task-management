import { expect, test } from "@playwright/test";
import { onboardOwner, unique } from "./helpers.ts";

test("projects: create with N then P, dates, icon and milestones; issues join it", async ({
  page,
}) => {
  const id = unique();
  const urlKey = await onboardOwner(page, id);
  await page.getByRole("button", { name: "Skip for now" }).click();
  await expect(page.getByText("No issues yet")).toBeVisible();

  await page
    .getByRole("navigation", { name: "Main" })
    .getByRole("link", { name: "Projects" })
    .last()
    .click();
  await expect(page).toHaveURL(new RegExp(`/${urlKey}/projects$`));
  await expect(page.getByRole("button", { name: "Create new project" })).toBeVisible();

  await page.keyboard.press("n");
  await page.keyboard.press("p");
  const dialog = page.getByRole("dialog", { name: "New project" });
  await expect(dialog).toBeVisible();
  const name = `Launch ${id}`;
  await dialog.getByLabel("Project name").fill(name);
  await dialog.getByLabel("Summary").fill("Ship the first public version");

  // Typed target date with quarter precision.
  await dialog.getByRole("button", { name: "Target date: None" }).click();
  await page.getByLabel("Type a date").fill("Q4 2027");
  await page.keyboard.press("Enter");
  await expect(dialog.getByRole("button", { name: "Target date: Q4 2027" })).toBeVisible();

  // Start date from the month grid.
  await dialog.getByRole("button", { name: "Start date: None" }).click();
  await page.getByRole("button", { name: "Month", exact: true }).click();
  await page.getByRole("button", { name: "Next year" }).click();
  await page.getByRole("button", { name: "Mar", exact: true }).click();
  await expect(dialog.getByRole("button", { name: /^Start date: Mar \d{4}$/ })).toBeVisible();

  await dialog.getByRole("button", { name: "Project icon" }).click();
  await page.getByRole("button", { name: "rocket" }).click();

  await dialog.getByRole("button", { name: "Status: Backlog" }).click();
  await page.getByRole("option", { name: "Planned" }).click();

  await dialog.getByRole("button", { name: "Labels" }).click();
  await page.getByPlaceholder("Add labels…").fill("Growth");
  await page.getByRole("option", { name: /Create label/ }).click();
  await page.keyboard.press("Escape");
  await expect(dialog.getByRole("button", { name: "Labels" })).toContainText("Growth");

  await dialog.getByRole("textbox", { name: "Project description" }).click();
  await page.keyboard.type("The brief.");

  await dialog.getByRole("button", { name: "Add milestone" }).click();
  await dialog.getByLabel("Milestone name").fill("Beta");
  await page.keyboard.press("Enter");
  await dialog.getByLabel("Milestone name").fill("GA");
  await page.keyboard.press("Enter");
  await expect(dialog.getByRole("listitem")).toHaveCount(2);
  await dialog.getByRole("button", { name: "Cancel" }).first().click();

  await dialog.getByRole("button", { name: "Create project" }).click();
  await expect(dialog).toBeHidden();
  const row = page.getByRole("list", { name: "Projects" }).getByRole("listitem");
  await expect(row).toHaveCount(1);
  await expect(row).toContainText(name);
  await expect(row).toContainText("Q4 2027");
  await expect(row).toContainText("Planned");

  // Stored on the server: still there after a reload, and on the team's projects page.
  await page.reload();
  await expect(row).toContainText(name);
  await page
    .getByRole("navigation", { name: "Main" })
    .getByRole("link", { name: "Projects" })
    .first()
    .click();
  await expect(page).toHaveURL(new RegExp(`/${urlKey}/team/ENG/projects$`));
  await expect(row).toContainText(name);

  // An issue created in the project, then given a milestone from its page.
  await page.keyboard.press("c");
  const create = page.getByRole("dialog", { name: "New issue" });
  await create.getByLabel("Issue title", { exact: true }).fill(`Pricing page ${id}`);
  await create.getByRole("button", { name: "Project: None" }).click();
  await page.getByRole("option", { name }).click();
  await expect(create.getByRole("button", { name: `Project: ${name}` })).toBeVisible();
  await page.keyboard.press("ControlOrMeta+Enter");
  await page.getByRole("button", { name: "View" }).click();
  await expect(page).toHaveURL(new RegExp(`/${urlKey}/issue/ENG-\\d+$`));
  const sidebar = page.getByRole("complementary");
  await expect(sidebar.getByRole("button", { name: `Project: ${name}` })).toBeVisible();
  await sidebar.getByRole("button", { name: "Milestone: None" }).click();
  await page.getByRole("option", { name: "Beta" }).click();
  await expect(sidebar.getByRole("button", { name: "Milestone: Beta" })).toBeVisible();
  await expect(page.getByText("set milestone to Beta")).toBeVisible();
});
