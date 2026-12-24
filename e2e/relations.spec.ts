import { expect, test } from "@playwright/test";
import { onboardOwner, unique } from "./helpers.ts";

test("relations: blocked by from one side shows as blocks on the other, and can be removed", async ({
  page,
}) => {
  const id = unique();
  await onboardOwner(page, id);
  await page.getByRole("button", { name: "Skip for now" }).click();
  await expect(page.getByText("No issues yet")).toBeVisible();
  for (const title of [`Ship API ${id}`, `Write schema ${id}`]) {
    await page.keyboard.press("c");
    const dialog = page.getByRole("dialog", { name: "New issue" });
    await dialog.getByLabel("Issue title", { exact: true }).fill(title);
    await page.keyboard.press("ControlOrMeta+Enter");
    await expect(dialog).toBeHidden();
  }

  await page
    .getByRole("link", { name: new RegExp(`Ship API ${id}`) })
    .first()
    .click();
  const relations = page
    .getByRole("complementary", { name: "Properties" })
    .getByRole("region", { name: "Relations" });
  await relations.getByRole("button", { name: "Add relation" }).click();
  await page.getByRole("option", { name: "Blocked by…" }).click();
  await page.getByRole("combobox", { name: "Search issues to link" }).fill("Write schema");
  await page.getByRole("option", { name: new RegExp(`Write schema ${id}`) }).click();
  await expect(relations).toContainText("Blocked by");
  const link = relations.getByRole("link", { name: new RegExp(`Write schema ${id}`) });
  await expect(link).toBeVisible();

  // The other issue sees the same link from its side.
  await link.click();
  await expect(
    page
      .getByRole("heading", { name: `Write schema ${id}` })
      .or(page.getByText(`Write schema ${id}`).first()),
  ).toBeVisible();
  await expect(relations).toContainText("Blocks");
  const back = relations.getByRole("link", { name: new RegExp(`Ship API ${id}`) });
  await expect(back).toBeVisible();

  // Removing it clears both sides, and survives a reload.
  await back.hover();
  await relations.getByRole("button", { name: /Remove relation to/ }).click();
  await expect(back).toBeHidden();
  await page.reload();
  await expect(relations.getByRole("button", { name: "Add relation" })).toBeVisible();
  await expect(relations).not.toContainText("Blocks");
});
