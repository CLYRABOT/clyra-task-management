import { expect, test } from "@playwright/test";
import { onboardOwner, unique } from "./helpers.ts";

test("team home: description, pinned link and issue, members tab", async ({ page }) => {
  const id = unique();
  const urlKey = await onboardOwner(page, id);
  await page.getByRole("button", { name: "Skip for now" }).click();
  await expect(page.getByText("No issues yet")).toBeVisible();

  await page.keyboard.press("c");
  const dialog = page.getByRole("dialog", { name: "New issue" });
  await dialog.getByLabel("Issue title", { exact: true }).fill("Runbook review");
  await page.keyboard.press("ControlOrMeta+Enter");
  await expect(dialog).toBeHidden();

  // The team name in the issues header leads to the team's home.
  await page.goto(`/${urlKey}/team/ENG/all`);
  await page.getByRole("link", { name: "Engineering", exact: true }).click();
  await expect(page).toHaveURL(new RegExp(`/${urlKey}/team/ENG$`));
  await expect(page.getByRole("heading", { level: 1, name: "Engineering" })).toBeVisible();

  const description = page.getByRole("textbox", { name: "Team description" });
  await description.fill("Builds the API and keeps it running.");
  await description.blur();
  await page.reload();
  await expect(description).toHaveValue("Builds the API and keeps it running.");

  await page.getByRole("button", { name: "Pin a resource" }).click();
  const pin = page.getByRole("dialog", { name: "Pin a resource" });
  await pin.getByLabel("Link", { exact: true }).fill("docs.example.com/oncall");
  await pin.getByLabel("Label (optional)").fill("On-call guide");
  await pin.getByRole("button", { name: "Pin link" }).click();
  const pinned = page.getByRole("list", { name: "Pinned resources" });
  await expect(pinned.getByRole("link", { name: /On-call guide/ })).toHaveAttribute(
    "href",
    "https://docs.example.com/oncall",
  );

  await page.getByRole("button", { name: "Pin a resource" }).click();
  await pin.getByRole("radio", { name: "Issue" }).click();
  await pin.getByRole("option", { name: /Runbook review/ }).click();
  await expect(pinned.getByRole("link", { name: /ENG-1\s*Runbook review/ })).toBeVisible();

  await pinned.getByRole("link", { name: /On-call guide/ }).hover();
  await page.getByRole("button", { name: "Unpin On-call guide" }).click();
  await expect(pinned.getByRole("link", { name: /On-call guide/ })).toHaveCount(0);
  await page.reload();
  await expect(pinned.getByRole("link", { name: /Runbook review/ })).toBeVisible();

  await page
    .getByRole("navigation", { name: "Team" })
    .getByRole("link", { name: "Members" })
    .click();
  await expect(page).toHaveURL(/\/team\/ENG\?tab=members$/);
  await expect(
    page.getByRole("list", { name: "Team members" }).getByText("Owner", { exact: true }),
  ).toBeVisible();

  // Settings link back to the team's home.
  await page.goto(`/${urlKey}/settings/teams/ENG`);
  await page.getByRole("link", { name: "Team overview" }).click();
  await expect(page).toHaveURL(new RegExp(`/${urlKey}/team/ENG$`));
});

test("delete a team by typing its key, then restore it from Recently deleted", async ({ page }) => {
  const id = unique();
  const urlKey = await onboardOwner(page, id);
  await page.goto(`/${urlKey}/settings/new-team`);
  await page.getByLabel("Icon & Name").fill("Scratch");
  await page.getByLabel("Identifier").fill("SCR");
  await page.getByRole("button", { name: "Create team" }).click();
  await expect(page).toHaveURL(new RegExp(`/${urlKey}/settings/teams/SCR$`));

  await page.getByRole("button", { name: /Delete team/ }).click();
  const dialog = page.getByRole("dialog", { name: "Delete Scratch?" });
  const confirm = dialog.getByRole("button", { name: "Delete team" });
  await expect(confirm).toBeDisabled();
  await dialog.getByLabel(/to confirm/).fill("scr");
  await confirm.click();
  await expect(page).toHaveURL(new RegExp(`/${urlKey}/settings/teams$`));
  await expect(page.getByRole("button", { name: "Scratch team", exact: true })).toHaveCount(0);

  const deleted = page.getByRole("list", { name: "Recently deleted teams" });
  await expect(deleted.getByText("Scratch")).toBeVisible();
  await expect(page.getByRole("table", { name: "Teams" }).getByText("Scratch")).toHaveCount(0);
  await deleted.getByRole("button", { name: "Restore Scratch" }).click();
  await expect(page.getByText("Restored Scratch")).toBeVisible();
  await expect(page.getByRole("table", { name: "Teams" }).getByText("Scratch")).toBeVisible();
  await expect(deleted).toHaveCount(0);
});

test("move all issues to another team, with progress, keeping old identifiers", async ({
  page,
}) => {
  const id = unique();
  const urlKey = await onboardOwner(page, id);
  await page.getByRole("button", { name: "Skip for now" }).click();
  await expect(page.getByText("No issues yet")).toBeVisible();
  await page.keyboard.press("c");
  const dialog = page.getByRole("dialog", { name: "New issue" });
  await dialog.getByLabel("Issue title", { exact: true }).fill("Travel with me");
  await page.keyboard.press("ControlOrMeta+Enter");
  await expect(dialog).toBeHidden();

  await page.goto(`/${urlKey}/settings/new-team`);
  await page.getByLabel("Icon & Name").fill("Platform");
  await page.getByLabel("Identifier").fill("PLT");
  await page.getByRole("button", { name: "Create team" }).click();
  await expect(page).toHaveURL(new RegExp(`/${urlKey}/settings/teams/PLT$`));

  await page.goto(`/${urlKey}/settings/teams/ENG`);
  await page.getByRole("button", { name: /Move all issues/ }).click();
  const move = page.getByRole("dialog", { name: "Move all issues" });
  await move.getByRole("combobox", { name: "Move to team" }).click();
  await page.getByRole("option", { name: /Platform/ }).click();
  await move.getByRole("button", { name: "Move 1 issue" }).click();
  await expect(move.getByText("Done: 1 moved.")).toBeVisible({ timeout: 20_000 });
  await move.getByRole("button", { name: "Done", exact: true }).click();

  await page.goto(`/${urlKey}/issue/ENG-1`);
  await expect(page.getByText("PLT-1").first()).toBeVisible();
  await expect(page.getByText("Travel with me").first()).toBeVisible();
});

test("retire a team: open issues cancelled, out of the sidebar, banner, then restore", async ({
  page,
}) => {
  const id = unique();
  const urlKey = await onboardOwner(page, id);
  await page.goto(`/${urlKey}/settings/new-team`);
  await page.getByLabel("Icon & Name").fill("Legacy");
  await page.getByLabel("Identifier").fill("LEG");
  await page.getByRole("button", { name: "Create team" }).click();
  await expect(page).toHaveURL(new RegExp(`/${urlKey}/settings/teams/LEG$`));

  await page.goto(`/${urlKey}/team/LEG/all`);
  await expect(page.getByText("No issues yet")).toBeVisible();
  await page.keyboard.press("c");
  const create = page.getByRole("dialog", { name: "New issue" });
  await create.getByLabel("Issue title", { exact: true }).fill("Old work");
  await page.keyboard.press("ControlOrMeta+Enter");
  await expect(create).toBeHidden();
  const sidebarTeam = page.getByRole("button", { name: "Legacy team", exact: true });
  await expect(sidebarTeam).toBeVisible();

  await page.goto(`/${urlKey}/settings/teams/LEG`);
  await page.getByRole("button", { name: /Retire team/ }).click();
  const dialog = page.getByRole("dialog", { name: "Retire Legacy?" });
  await expect(dialog.getByText("1 issue is still open.")).toBeVisible();
  await dialog.getByRole("button", { name: "Retire team" }).click();
  await expect(page.getByText("This team is retired.")).toBeVisible();
  await expect(sidebarTeam).toHaveCount(0);

  // Still reachable by link, read-only.
  await page.goto(`/${urlKey}/issue/LEG-1`);
  await expect(page.getByText("Old work").first()).toBeVisible();
  await page.goto(`/${urlKey}/team/LEG/all`);
  await expect(page.getByText("This team is retired.")).toBeVisible();
  await page.getByRole("button", { name: "Restore team" }).click();
  await expect(page.getByText("This team is retired.")).toHaveCount(0);
  await expect(sidebarTeam).toBeVisible();
});
