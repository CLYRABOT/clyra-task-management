import { expect, test } from "@playwright/test";
import { onboardOwner, unique } from "./helpers.ts";

test("issue view: display options, insights and details panels", async ({ page }) => {
  const id = unique();
  const urlKey = await onboardOwner(page, id);
  await page.getByRole("button", { name: "Skip for now" }).click();
  await expect(page).toHaveURL(new RegExp(`/${urlKey}/team/ENG/all$`));

  // Two issues, one urgent.
  for (const [title, priority] of [
    [`Urgent thing ${id}`, "Urgent"],
    [`Calm thing ${id}`, null],
  ] as const) {
    await page.keyboard.press("c");
    const dialog = page.getByRole("dialog", { name: "New issue" });
    await dialog.getByLabel("Issue title", { exact: true }).fill(title);
    if (priority) {
      await dialog.getByRole("button", { name: /^Priority/ }).click();
      await page.getByRole("option", { name: priority }).click();
    }
    await page.keyboard.press("ControlOrMeta+Enter");
    await expect(dialog).toBeHidden();
  }

  // Board: hide a column, then bring it back from "Hidden columns".
  const board = page.getByTestId("issue-board");
  const backlog = board.getByRole("region", { name: "Backlog", exact: true });
  await backlog.hover();
  await backlog.getByRole("button", { name: "Backlog column options" }).click();
  await page.getByRole("menuitem", { name: "Hide column" }).click();
  await expect(backlog).toBeHidden();
  await board.getByRole("button", { name: "Show column Backlog" }).click();
  await expect(backlog).toBeVisible();

  // List layout, grouped by priority, without the ID column.
  await page.getByRole("button", { name: "Display options" }).click();
  await page.getByRole("radio", { name: "List" }).click();
  await expect(page).toHaveURL(/layout=list/);
  await page.getByRole("combobox", { name: "Grouping", exact: true }).click();
  await page.getByRole("option", { name: "Priority" }).click();
  await page.getByRole("button", { name: "ID", exact: true }).click();
  await page.keyboard.press("Escape");
  const list = page.getByTestId("issue-list");
  await expect(list.getByRole("region", { name: "Urgent" })).toContainText(`Urgent thing ${id}`);
  await expect(list.getByRole("region", { name: "No priority" })).toContainText(`Calm thing ${id}`);
  await expect(list.getByText(/^ENG-\d+$/)).toHaveCount(0);

  // A group collapses.
  await list.getByRole("button", { name: "Collapse Urgent" }).click();
  await expect(list.getByText(`Urgent thing ${id}`)).toBeHidden();
  await list.getByRole("button", { name: "Expand Urgent" }).click();

  // Display options survive a reload.
  await page.reload();
  await expect(list.getByRole("region", { name: "Urgent" })).toBeVisible();

  // Insights charts the view; its table is the readable version.
  await page.getByRole("button", { name: "Insights" }).click();
  const insights = page.getByRole("complementary", { name: "Insights" });
  await expect(insights.getByText("2", { exact: true }).first()).toBeVisible();
  await insights.getByRole("combobox", { name: "Slice" }).click();
  await page.getByRole("option", { name: "Priority", exact: true }).click();
  await expect(insights.getByRole("row", { name: /Urgent 1/ })).toBeVisible();

  // Details (Ctrl+I) counts by priority; a click filters the view to that row.
  await page.keyboard.press("Control+i");
  const details = page.getByRole("complementary", { name: "Details" });
  await expect(details).toBeVisible();
  await details.getByRole("tab", { name: "Priority" }).click();
  await details.getByRole("button", { name: /Urgent/ }).click();
  await expect(list.getByText(`Calm thing ${id}`)).toBeHidden();
  await expect(page.getByRole("button", { name: "Remove filter Priority: Urgent" })).toBeVisible();
  await details.getByRole("button", { name: /Urgent/ }).click();
  await expect(list.getByText(`Calm thing ${id}`)).toBeVisible();
});
