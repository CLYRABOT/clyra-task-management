import { expect, test } from "@playwright/test";
import { completeProfile, latestEmail, linkIn, onboardOwner, PASSWORD, unique } from "./helpers.ts";

test("inbox: a teammate's comment arrives; read, unread, snooze and delete it", async ({
  browser,
}) => {
  const id = unique();
  const invitee = `inbox.${id}@example.com`;

  const owner = await (await browser.newContext()).newPage();
  const urlKey = await onboardOwner(owner, id);
  await owner.getByLabel("Email 1").fill(invitee);
  await owner.getByRole("button", { name: "Send invites" }).click();
  await expect(owner.getByText("Invitation sent")).toBeVisible();

  const link = linkIn(await latestEmail(invitee, "invited you"), /http\S+\/invite\/[A-Za-z0-9_-]+/);
  const mate = await (await browser.newContext()).newPage();
  await mate.goto(link);
  await mate.getByRole("link", { name: "Create account and join" }).click();
  await mate.getByLabel("Password", { exact: true }).fill(PASSWORD);
  await mate.getByRole("button", { name: "Create account" }).click();
  await mate.getByRole("button", { name: `Join Team ${id}` }).click();
  await completeProfile(mate, "Mate", "Lastname");
  await expect(mate).toHaveURL(new RegExp(`/${urlKey}/team/ENG/all$`));

  // The teammate files an issue (and so follows it).
  await mate.keyboard.press("c");
  const dialog = mate.getByRole("dialog", { name: "New issue" });
  const title = `Inbox issue ${id}`;
  await dialog.getByLabel("Issue title", { exact: true }).fill(title);
  await mate.keyboard.press("ControlOrMeta+Enter");
  await expect(dialog).toBeHidden();

  // The owner comments on it.
  await owner.goto(`/${urlKey}/team/ENG/all`);
  await owner
    .getByRole("link", { name: new RegExp(title) })
    .first()
    .click();
  const box = owner.getByRole("textbox", { name: "Leave a comment" });
  await box.click();
  await owner.keyboard.type("Looks good to me");
  await owner.keyboard.press("ControlOrMeta+Enter");
  await expect(owner.getByText("Looks good to me")).toBeVisible();

  // The teammate's sidebar counts it, live, and the inbox lists it.
  const inboxLink = mate
    .getByRole("navigation", { name: "Main" })
    .getByRole("link", { name: /^Inbox/ });
  await expect(inboxLink).toContainText("1 unread", { timeout: 15_000 });
  await inboxLink.click();
  const list = mate.getByRole("listbox", { name: "Inbox" });
  const row = list.getByRole("option", { name: new RegExp(title) });
  await expect(row).toHaveAccessibleName(/^Unread: .*Olly Owner commented/);

  // Opening it shows the issue and reads it.
  await row.click();
  await expect(mate).toHaveURL(/inbox\?item=issue/);
  await expect(mate.getByLabel("Issue title", { exact: true })).toHaveValue(title);
  await expect(row).toHaveAccessibleName(new RegExp(`^ENG-\\d+ ${title}`));
  await expect(inboxLink).not.toContainText("unread");

  // U marks it unread again.
  await mate.getByRole("heading", { level: 1, name: "Inbox" }).click();
  await mate.keyboard.press("u");
  await expect(row).toHaveAccessibleName(/^Unread: /);

  // H snoozes it: it leaves the list, and "Show snoozed" brings it back.
  await mate.keyboard.press("h");
  await mate.getByRole("menuitem", { name: /In 1 hour/ }).click();
  await expect(row).toBeHidden();
  await expect(mate.getByText("You're all caught up")).toBeVisible();
  await mate.getByRole("button", { name: "Inbox options" }).click();
  await mate.getByRole("menuitemcheckbox", { name: "Show snoozed" }).click();
  await mate.keyboard.press("Escape");
  await expect(row).toBeVisible();
  await expect(row.getByLabel("Snoozed")).toBeVisible();

  // Unsnooze, then delete it with Backspace.
  await row.click();
  await mate.getByRole("heading", { level: 1, name: "Inbox" }).click();
  await mate.getByRole("button", { name: "Snooze" }).click();
  await mate.getByRole("menuitem", { name: "Unsnooze" }).click();
  await expect(row.getByLabel("Snoozed")).toBeHidden();
  await mate.getByRole("heading", { level: 1, name: "Inbox" }).click();
  await mate.keyboard.press("Backspace");
  await expect(row).toBeHidden();
  await mate.reload();
  await expect(mate.getByText("You're all caught up")).toBeVisible();
});

test("notification settings: turn a category off and keep it", async ({ page }) => {
  const id = unique();
  const urlKey = await onboardOwner(page, id);
  await page.getByRole("button", { name: "Skip for now" }).click();
  await expect(page.getByText("No issues yet")).toBeVisible();

  // G then I opens the inbox.
  await page.getByRole("heading", { level: 1, name: "Issues" }).click();
  await page.keyboard.press("g");
  await page.keyboard.press("i");
  await expect(page).toHaveURL(new RegExp(`/${urlKey}/inbox`));

  await page.keyboard.press("g");
  await page.keyboard.press("s");
  await page
    .getByRole("navigation", { name: "Settings" })
    .getByRole("link", { name: "Notifications" })
    .click();
  await expect(page).toHaveURL(new RegExp(`/${urlKey}/settings/notifications$`));
  const comments = page.getByRole("switch", { name: "Comments" });
  await expect(comments).toHaveAttribute("aria-checked", "true");
  await comments.click();
  await expect(comments).toHaveAttribute("aria-checked", "false");
  await page.reload();
  await expect(comments).toHaveAttribute("aria-checked", "false");
  await expect(page.getByRole("switch", { name: "Mentions" })).toHaveAttribute(
    "aria-checked",
    "true",
  );
});
