import { expect, test } from "@playwright/test";
import { completeProfile, latestEmail, linkIn, onboardOwner, PASSWORD, unique } from "./helpers.ts";

test("header shows who is online; a teammate's issue appears live", async ({ browser }) => {
  const id = unique();
  const invitee = `live.${id}@example.com`;

  // Owner sets up the workspace and invites a teammate.
  const owner = await (await browser.newContext()).newPage();
  const urlKey = await onboardOwner(owner, id);
  await owner.getByLabel("Email 1").fill(invitee);
  await owner.getByRole("button", { name: "Send invites" }).click();
  await expect(owner.getByText("Invitation sent")).toBeVisible();
  await owner.goto(`/${urlKey}/team/ENG/all`);
  await expect(owner.getByRole("button", { name: "1 online" })).toBeVisible();

  // The teammate joins from the email link.
  const link = linkIn(await latestEmail(invitee, "invited you"), /http\S+\/invite\/[A-Za-z0-9_-]+/);
  const mateContext = await browser.newContext();
  const mate = await mateContext.newPage();
  await mate.goto(link);
  await mate.getByRole("link", { name: "Create account and join" }).click();
  await mate.getByLabel("Password", { exact: true }).fill(PASSWORD);
  await mate.getByRole("button", { name: "Create account" }).click();
  await mate.getByRole("button", { name: `Join Team ${id}` }).click();
  await completeProfile(mate, "Mate", "Lastname");
  await expect(mate).toHaveURL(new RegExp(`/${urlKey}/team/ENG/all$`));

  // Both see each other, without a reload.
  await expect(owner.getByRole("button", { name: "2 online" })).toBeVisible({ timeout: 10_000 });
  await expect(mate.getByRole("button", { name: "2 online" })).toBeVisible();
  await owner.getByRole("button", { name: "2 online" }).click();
  const list = owner.getByRole("list", { name: "Online now" });
  await expect(list.getByText("Mate Lastname · Member")).toBeVisible();
  await expect(list.getByText("(you)")).toBeVisible();
  await owner.keyboard.press("Escape");

  // The teammate creates an issue; it shows up on the owner's board live.
  await mate.keyboard.press("c");
  const dialog = mate.getByRole("dialog", { name: "New issue" });
  const title = `From a teammate ${id}`;
  await dialog.getByLabel("Issue title", { exact: true }).fill(title);
  await mate.keyboard.press("ControlOrMeta+Enter");
  await expect(owner.getByText(title)).toBeVisible({ timeout: 5_000 });

  // When the teammate leaves, the owner's header updates.
  await mateContext.close();
  await expect(owner.getByRole("button", { name: "1 online" })).toBeVisible({ timeout: 10_000 });
});
