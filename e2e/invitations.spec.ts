import { expect, test } from "@playwright/test";
import {
  completeProfile,
  latestEmail,
  linkIn,
  onboardOwner,
  PASSWORD,
  signUp,
  unique,
} from "./helpers.ts";

test("invited teammate signs up from the email link and lands in the workspace", async ({
  browser,
}) => {
  const id = unique();
  const invitee = `mate.${id}@example.com`;

  const owner = await (await browser.newContext()).newPage();
  const urlKey = await onboardOwner(owner, id);
  await owner.getByLabel("Email 1").fill(invitee);
  await owner.getByRole("button", { name: "Send invites" }).click();
  await expect(owner.getByText("Invitation sent")).toBeVisible();

  const link = linkIn(await latestEmail(invitee, "invited you"), /http\S+\/invite\/[A-Za-z0-9_-]+/);
  const page = await (await browser.newContext()).newPage();
  await page.goto(link);
  await expect(page.getByRole("heading", { name: `Join Team ${id}` })).toBeVisible();
  await expect(page.getByText("Olly Owner")).toBeVisible();

  await page.getByRole("link", { name: "Create account and join" }).click();
  // Email is prefilled from the invitation, so the form opens directly.
  await expect(page.getByLabel("Email")).toHaveValue(invitee);
  await page.getByLabel("Password", { exact: true }).fill(PASSWORD);
  await page.getByRole("button", { name: "Create account" }).click();

  // Back on the invite page, signed in as the right person.
  await expect(page).toHaveURL(/\/invite\//);
  await page.getByRole("button", { name: `Join Team ${id}` }).click();
  await completeProfile(page, "Mate", "Lastname");
  await expect(page).toHaveURL(new RegExp(`/${urlKey}/team/ENG/all$`));
  await expect(page.getByRole("button", { name: "Engineering team" })).toBeVisible();

  // The link is single-use.
  await page.goto(link);
  await expect(page.getByRole("heading", { name: "Invitation already used" })).toBeVisible();
});

test("pending invitations show up in onboarding; joining needs a verified email", async ({
  browser,
}) => {
  const id = unique();
  const invitee = `direct.${id}@example.com`;
  const owner = await (await browser.newContext()).newPage();
  await onboardOwner(owner, id);
  await owner.getByLabel("Email 1").fill(invitee);
  await owner.getByRole("button", { name: "Send invites" }).click();
  await expect(owner.getByText("Invitation sent")).toBeVisible();

  const page = await (await browser.newContext()).newPage();
  await signUp(page, invitee);
  await completeProfile(page);
  await expect(page.getByRole("heading", { name: "Join your team" })).toBeVisible();
  await page.getByRole("button", { name: "Join" }).click();
  await expect(page.getByText("Confirm it's your email first")).toBeVisible();
});

test("signed in as someone else: offers to switch account", async ({ browser }) => {
  const id = unique();
  const invitee = `right.${id}@example.com`;
  const owner = await (await browser.newContext()).newPage();
  await onboardOwner(owner, id);
  await owner.getByLabel("Email 1").fill(invitee);
  await owner.getByRole("button", { name: "Send invites" }).click();
  await expect(owner.getByText("Invitation sent")).toBeVisible();
  const link = linkIn(await latestEmail(invitee, "invited you"), /http\S+\/invite\/[A-Za-z0-9_-]+/);

  // The owner opens the link in their own session.
  await owner.goto(link);
  await expect(owner.getByText("but this invitation is for")).toBeVisible();
  await owner.getByRole("button", { name: `Sign in as ${invitee}` }).click();
  await expect(owner).toHaveURL(/\/login\?/);
  await expect(owner.getByLabel("Email")).toHaveValue(invitee);
});

test("unknown invitation token", async ({ page }) => {
  await page.goto("/invite/aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa");
  await expect(page.getByRole("heading", { name: "Invitation not found" })).toBeVisible();
});
