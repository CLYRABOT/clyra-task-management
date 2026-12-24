import { expect, type Page, test } from "@playwright/test";
import { onboardOwner, unique } from "./helpers.ts";

async function createInitiative(page: Page, name: string, status?: "Active") {
  await page
    .getByRole("button", { name: /new initiative/i })
    .first()
    .click();
  const dialog = page.getByRole("dialog", { name: "New initiative" });
  await dialog.getByLabel("Initiative name").fill(name);
  if (status) {
    await dialog.getByRole("button", { name: "Status: Planned" }).click();
    await page.getByRole("option", { name: status }).click();
  }
  await dialog.getByRole("button", { name: "Create initiative" }).click();
  await expect(dialog).toBeHidden();
}

test("initiatives list: filters, filter bar, display options, advanced filter", async ({
  page,
}) => {
  const id = unique();
  const urlKey = await onboardOwner(page, id);
  await page.getByRole("button", { name: "Skip for now" }).click();
  await expect(page.getByText("No issues yet")).toBeVisible();

  await page.goto(`/${urlKey}/initiatives`);
  const alpha = `Alpha ${id}`;
  const beta = `Beta ${id}`;
  await page.getByRole("button", { name: "Create new initiative" }).click();
  const first = page.getByRole("dialog", { name: "New initiative" });
  await first.getByLabel("Initiative name").fill(alpha);
  await first.getByRole("button", { name: "Status: Planned" }).click();
  await page.getByRole("option", { name: "Active" }).click();
  await first.getByRole("button", { name: "Create initiative" }).click();
  await expect(first).toBeHidden();
  await createInitiative(page, beta);

  await page.goto(`/${urlKey}/initiatives?tab=all`);
  const list = page.getByRole("list", { name: "Initiatives" });
  const row = (name: string) => list.getByRole("link", { name: new RegExp(name) });
  await expect(row(alpha)).toBeVisible();
  await expect(row(beta)).toBeVisible();

  // Filter menu: Status → Planned. The chip flips to "is not" and removes.
  await page.getByRole("button", { name: "Filter", exact: true }).click();
  await page.getByRole("option", { name: "Status" }).click();
  await page.getByRole("option", { name: /^Planned/ }).click();
  await page.keyboard.press("Escape");
  await expect(row(beta)).toBeVisible();
  await expect(row(alpha)).toHaveCount(0);
  const bar = page.getByRole("region", { name: "Active filters" });
  await bar.getByRole("button", { name: "Operator: is. Change" }).click();
  await expect(row(alpha)).toBeVisible();
  await expect(row(beta)).toHaveCount(0);
  await bar.getByRole("button", { name: "Remove filter Status is not Planned" }).click();
  await expect(bar).toHaveCount(0);

  // Owner = Current user hides both (no owner yet): the empty state offers a way out.
  await page.keyboard.press("f");
  await page.getByRole("option", { name: "Owner" }).click();
  await page.getByRole("option", { name: /^Current user/ }).click();
  await page.keyboard.press("Escape");
  await expect(page.getByText("No initiatives matching the filters")).toBeVisible();
  await expect(page.getByText("2 initiatives")).toBeVisible();
  await page.getByRole("button", { name: "Clear filters" }).click();
  await expect(row(alpha)).toBeVisible();

  // Display options: group by status, order by name, hide Health.
  await page.getByRole("button", { name: "Display options" }).click();
  await page.getByRole("combobox", { name: "Grouping" }).click();
  await page.getByRole("option", { name: "Status" }).click();
  await page.getByRole("combobox", { name: "Ordering" }).click();
  await page.getByRole("option", { name: "Name" }).click();
  const health = page.getByRole("button", { name: "Health", exact: true });
  await expect(health).toHaveAttribute("aria-pressed", "true");
  await expect(page.getByText("No updates").first()).toBeVisible();
  await health.click();
  await expect(health).toHaveAttribute("aria-pressed", "false");
  await page.keyboard.press("Escape");
  await expect(page.getByRole("heading", { level: 2, name: /Active/ })).toBeVisible();
  await expect(page.getByRole("heading", { level: 2, name: /Planned/ })).toBeVisible();
  await expect(page.getByText("No updates")).toHaveCount(0);
  // Preferences survive a reload.
  await page.reload();
  await expect(page.getByRole("heading", { level: 2, name: /Planned/ })).toBeVisible();

  // Advanced: status is Active OR the name contains "Beta".
  await page.getByRole("button", { name: "Filter", exact: true }).click();
  await page.getByRole("option", { name: "Advanced filter" }).click();
  const dialog = page.getByRole("dialog", { name: "Advanced filter" });
  await dialog.getByRole("combobox", { name: "Match" }).click();
  await page.getByRole("option", { name: "any" }).click();
  await dialog.getByRole("button", { name: "Add condition" }).click();
  await dialog.getByRole("button", { name: "Select values…" }).click();
  await page.getByRole("option", { name: "Active" }).click();
  await page.keyboard.press("Escape");
  await dialog.getByRole("button", { name: "Add condition" }).click();
  await dialog.getByRole("combobox", { name: "Field" }).nth(1).click();
  await page.getByRole("option", { name: "Title & summary" }).click();
  await dialog.getByRole("textbox", { name: "Text" }).fill("beta");
  await dialog.getByRole("button", { name: "Apply" }).click();
  await expect(dialog).toBeHidden();
  await expect(bar.getByRole("button", { name: /Advanced filter · 2 conditions/ })).toBeVisible();
  await expect(row(alpha)).toBeVisible();
  await expect(row(beta)).toBeVisible();
  await bar.getByRole("button", { name: "Clear" }).click();

  // An old "Completed" tab link opens All, filtered to completed and canceled.
  await page.goto(`/${urlKey}/initiatives?tab=completed`);
  await expect(page).toHaveURL(/tab=all/);
  await expect(bar.getByRole("button", { name: "2 statuses", exact: true })).toBeVisible();
});
