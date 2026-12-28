import { expect, test } from "@playwright/test";
import { onboardOwner, unique } from "./helpers.ts";

test("invite by username: found in the list, and everything updates live on both sides", async ({
  browser,
}) => {
  const a = unique();
  const b = unique();
  const mate = await (await browser.newContext()).newPage();
  await onboardOwner(mate, b);
  await mate.goto(`/team-${b}/inbox`);
  await expect(mate.getByText("You're all caught up")).toBeVisible();
  const { user } = (await (await mate.request.get("/api/v1/me")).json()) as {
    user: { username: string; email: string };
  };

  const owner = await (await browser.newContext()).newPage();
  await onboardOwner(owner, a);
  await owner.goto(`/team-${a}/settings/members?invite=true`);
  const dialog = owner.getByRole("dialog", { name: "Invite to your workspace" });
  const input = dialog.getByRole("combobox", { name: "People to invite" });
  const invite = async () => {
    await input.fill(`@${user.username}`);
    const option = dialog.getByRole("option", { name: new RegExp(`@${user.username}$`) });
    await expect(option).toBeVisible();
    await expect(dialog.getByText(user.email)).toHaveCount(0);
    await input.press("Enter");
    await expect(dialog.getByRole("button", { name: `Remove @${user.username}` })).toBeVisible();
    await dialog.getByRole("button", { name: "Send invites" }).click();
    await expect(dialog).toBeHidden();
  };
  await invite();
  const pending = owner.getByRole("button", { name: `Manage invite for @${user.username}` });
  await expect(pending).toBeAttached();

  // Neither page is reloaded from here on.
  const message = mate.getByText(`Olly Owner invited you to join Team ${a}`);
  await expect(message).toBeVisible();
  await expect(
    mate.getByRole("list", { name: "Invitations" }).getByTitle("Olly Owner"),
  ).toBeVisible();
  await mate.getByRole("button", { name: "Decline" }).click();
  await expect(message).toBeHidden();
  await expect(pending).toHaveCount(0);

  await owner.getByRole("button", { name: "Invite", exact: true }).click();
  await invite();
  await expect(message).toBeVisible();
  await owner.getByRole("table").getByText(`@${user.username}`).hover();
  await pending.click();
  await owner.getByRole("menuitem", { name: "Revoke invite" }).click();
  await expect(message).toBeHidden();

  await owner.getByRole("button", { name: "Invite", exact: true }).click();
  await invite();
  await mate.getByRole("button", { name: "Join" }).click();
  await expect(mate).toHaveURL(new RegExp(`/team-${a}(/|$)`));
  await expect(owner.getByRole("rowheader", { name: /Active\s*2/ })).toBeVisible();
  await expect(pending).toHaveCount(0);
});
