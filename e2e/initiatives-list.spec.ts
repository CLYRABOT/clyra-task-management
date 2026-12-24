import { expect, type Page, test } from "@playwright/test";
import { onboardOwner, unique } from "./helpers.ts";

/** Creates through the inline composer; the status defaults from the tab (Active here). */
async function createInitiative(page: Page, name: string, status?: "Planned") {
  await page
    .getByRole("button", { name: /new initiative/i })
    .first()
    .click();
  const composer = page.getByRole("form", { name: "New initiative" });
  await composer.getByLabel("Initiative name").fill(name);
  if (status) {
    await composer.getByRole("button", { name: "Status: Active" }).click();
    await page.getByRole("option", { name: status }).click();
  }
  await composer.getByRole("button", { name: "Create initiative" }).click();
  await expect(composer).toBeHidden();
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
  const first = page.getByRole("form", { name: "New initiative" });
  await first.getByLabel("Initiative name").fill(alpha);
  await page.keyboard.press("Enter");
  await expect(first).toBeHidden();
  await createInitiative(page, beta, "Planned");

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

test("initiatives: inline composer keys, labels filter, updates set health", async ({ page }) => {
  const id = unique();
  const urlKey = await onboardOwner(page, id);
  await page.getByRole("button", { name: "Skip for now" }).click();
  await expect(page.getByText("No issues yet")).toBeVisible();

  await page.goto(`/${urlKey}/initiatives?tab=all`);
  const gamma = `Gamma ${id}`;
  const delta = `Delta ${id}`;
  const label = `Infra ${id}`;
  await page.getByRole("button", { name: "Create new initiative" }).click();
  const composer = page.getByRole("form", { name: "New initiative" });

  // Esc cancels without creating anything.
  await composer.getByLabel("Initiative name").fill("Throwaway");
  await page.keyboard.press("Escape");
  await expect(composer).toBeHidden();
  await expect(page.getByRole("button", { name: "Create new initiative" })).toBeVisible();

  // ⌘/Ctrl+Enter creates and opens a fresh composer for the next one.
  await page.getByRole("button", { name: "Create new initiative" }).click();
  await composer.getByLabel("Initiative name").fill(gamma);
  await composer.getByRole("button", { name: "Labels: None" }).click();
  await page.getByRole("combobox", { name: "Add labels" }).fill(label);
  await page.getByRole("option", { name: `Create label “${label}”` }).click();
  await page.keyboard.press("Escape");
  await expect(composer.getByRole("button", { name: `Labels: ${label}` })).toBeVisible();
  await composer.getByLabel("Initiative name").press("ControlOrMeta+Enter");
  await expect(composer.getByLabel("Initiative name")).toHaveValue("");
  await expect(composer.getByLabel("Initiative name")).toBeFocused();
  await composer.getByLabel("Initiative name").fill(delta);
  await page.keyboard.press("Enter");
  await expect(composer).toBeHidden();

  const list = page.getByRole("list", { name: "Initiatives" });
  const row = (name: string) => list.getByRole("link", { name: new RegExp(name) });
  await expect(row(gamma)).toBeVisible();
  await expect(row(delta)).toBeVisible();

  // Filter by the label: only Gamma carries it.
  await page.getByRole("button", { name: "Filter", exact: true }).click();
  await page.getByRole("option", { name: "Labels" }).click();
  await page.getByRole("option", { name: new RegExp(`^${label}`) }).click();
  await page.keyboard.press("Escape");
  await expect(row(gamma)).toBeVisible();
  await expect(row(delta)).toHaveCount(0);
  await page
    .getByRole("region", { name: "Active filters" })
    .getByRole("button", { name: "Clear" })
    .click();

  // Title & summary picked with the mouse: typing still goes to the search box.
  await page.getByRole("button", { name: "Filter", exact: true }).click();
  await page.getByRole("option", { name: "Title & summary" }).click();
  await page.keyboard.type("delta");
  await page.getByRole("option", { name: "Contains “delta”" }).click();
  await expect(row(delta)).toBeVisible();
  await expect(row(gamma)).toHaveCount(0);
  await page
    .getByRole("region", { name: "Active filters" })
    .getByRole("button", { name: "Clear" })
    .click();

  // Post an update with a health; the list shows it.
  await row(gamma).click();
  await expect(page.getByRole("heading", { level: 1, name: gamma })).toBeVisible();
  await page.getByRole("button", { name: "Write first initiative update" }).click();
  const update = page.getByRole("region", { name: "New update" });
  await update.getByRole("button", { name: "Health: On track" }).click();
  await page.getByRole("option", { name: "At risk" }).click();
  await update.getByRole("textbox", { name: "Update" }).click();
  await page.keyboard.type("Waiting on the vendor.");
  await update.getByRole("button", { name: "Post update" }).click();
  const card = page.getByRole("article", { name: /Update by/ });
  await expect(card.getByText("Waiting on the vendor.")).toBeVisible();
  await expect(card.getByText("At risk")).toBeVisible();

  await page.goto(`/${urlKey}/initiatives?tab=all`);
  await expect(row(gamma).getByText("At risk")).toBeVisible();
});
