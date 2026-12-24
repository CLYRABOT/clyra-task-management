import { expect, test } from "@playwright/test";
import { onboardOwner, unique } from "./helpers.ts";

test("initiatives: create, nest a sub-initiative, link a project, roll up, delete", async ({
  page,
}) => {
  const id = unique();
  const urlKey = await onboardOwner(page, id);
  await page.getByRole("button", { name: "Skip for now" }).click();
  await expect(page.getByText("No issues yet")).toBeVisible();

  // A project to link later.
  await page.goto(`/${urlKey}/projects`);
  await page.getByRole("button", { name: "Create new project" }).click();
  const projectDialog = page.getByRole("dialog", { name: "New project" });
  const projectName = `Billing ${id}`;
  await projectDialog.getByLabel("Project name").fill(projectName);
  await projectDialog.getByRole("button", { name: "Create project" }).click();
  await expect(projectDialog).toBeHidden();

  await page
    .getByRole("navigation", { name: "Main" })
    .getByRole("link", { name: "Initiatives" })
    .click();
  await expect(page).toHaveURL(new RegExp(`/${urlKey}/initiatives$`));
  await page.getByRole("button", { name: "Create new initiative" }).click();

  // Created inline, not in a modal. On the Active tab it starts out Active.
  const composer = page.getByRole("form", { name: "New initiative" });
  const parentName = `Grow revenue ${id}`;
  await expect(composer.getByLabel("Initiative name")).toBeFocused();
  await composer.getByLabel("Initiative name").fill(parentName);
  await composer.getByLabel("Summary").fill("Double ARR this year");
  await expect(composer.getByRole("button", { name: "Status: Active" })).toBeVisible();
  await composer.getByRole("button", { name: "Target date: None" }).click();
  await page.getByLabel("Type a date").fill("Q4 2027");
  await page.keyboard.press("Enter");
  await composer.getByRole("button", { name: "Create initiative" }).click();
  await expect(composer).toBeHidden();

  // Active tab shows it.
  const list = page.getByRole("list", { name: "Initiatives" });
  await expect(list.getByRole("link", { name: new RegExp(parentName) })).toBeVisible();
  await list.getByRole("link", { name: new RegExp(parentName) }).click();
  await expect(page.getByRole("heading", { level: 1, name: parentName })).toBeVisible();
  await expect(page.getByRole("button", { name: "Target date: Q4 2027" })).toBeVisible();
  // The description is written on the page after creating.
  await page.getByRole("textbox", { name: "Initiative description" }).click();
  await page.keyboard.type("Why this matters.");
  await expect(page.getByText("Why this matters.")).toBeVisible();

  // A sub-initiative created from the parent page.
  await page.getByRole("button", { name: "New sub-initiative" }).click();
  const subComposer = page.getByRole("form", { name: "New sub-initiative" });
  const childName = `Self-serve checkout ${id}`;
  await subComposer.getByLabel("Initiative name").fill(childName);
  await page.keyboard.press("Enter");
  await expect(subComposer).toBeHidden();
  const subs = page.getByRole("list", { name: "Sub-initiatives" });
  await expect(subs.getByRole("link", { name: childName })).toBeVisible();

  // Link the project to the child; the parent shows it through "Include sub-initiatives".
  await subs.getByRole("link", { name: childName }).click();
  await expect(page.getByRole("heading", { level: 1, name: childName })).toBeVisible();
  await expect(page.getByText("Part of")).toBeVisible();
  await page.getByRole("button", { name: "Add projects" }).click();
  await page.getByRole("option", { name: projectName }).click();
  await page.keyboard.press("Escape");
  const projects = page.getByRole("list", { name: "Initiative projects" });
  await expect(projects.getByRole("link", { name: projectName })).toBeVisible();

  await page.getByRole("link", { name: parentName }).click();
  await expect(page.getByRole("heading", { level: 1, name: parentName })).toBeVisible();
  await expect(projects.getByRole("link", { name: projectName })).toBeVisible();
  // Only directly linked projects can be removed here.
  await expect(
    page.getByRole("button", { name: `Remove ${projectName} from the initiative` }),
  ).toHaveCount(0);
  await page.getByRole("button", { name: "Include sub-initiatives" }).click();
  await expect(page.getByText("No projects yet")).toBeVisible();

  // The list nests the child under its parent; the Planned tab dims the active parent.
  await page.goto(`/${urlKey}/initiatives?tab=planned`);
  await expect(list.getByRole("link", { name: new RegExp(childName) })).toBeVisible();
  await page.goto(`/${urlKey}/initiatives?tab=all`);
  await page.getByRole("button", { name: `Collapse ${parentName}` }).click();
  await expect(list.getByRole("link", { name: new RegExp(childName) })).toHaveCount(0);

  // Deleting the parent leaves the child as a root.
  await list.getByRole("link", { name: new RegExp(parentName) }).click();
  await page.getByRole("button", { name: "Initiative actions" }).click();
  await page.getByRole("menuitem", { name: "Delete initiative" }).click();
  await page.getByRole("button", { name: "Delete initiative" }).click();
  await expect(page).toHaveURL(new RegExp(`/${urlKey}/initiatives$`));
  await page.goto(`/${urlKey}/initiatives?tab=all`);
  await expect(list.getByRole("link", { name: new RegExp(childName) })).toBeVisible();
  await expect(list.getByRole("link", { name: new RegExp(parentName) })).toHaveCount(0);
});
