import { expect, test } from "@playwright/test";
import { chooseEmail, completeProfile, PASSWORD, signUp, unique } from "./helpers.ts";

test("redirects signed-out visitors to sign in", async ({ page }) => {
  await page.goto("/");
  await expect(page).toHaveURL(/\/login$/);
  await expect(page.getByRole("heading", { name: "Welcome back" })).toBeVisible();
  await expect(page.getByRole("button", { name: "Continue with Google" })).toBeVisible();
});

test("validates the sign-in form", async ({ page }) => {
  await page.goto("/login");
  await chooseEmail(page);
  await page.getByRole("button", { name: "Sign in" }).click();
  await expect(page.getByText("Enter a valid email")).toBeVisible();
  await expect(page.getByText("At least 8 characters")).toBeVisible();
});

test("wrong password shows an error", async ({ page }) => {
  const id = unique();
  await signUp(page, `pw.${id}@example.com`);
  await expect(page).toHaveURL(/\/onboarding\/profile$/);
  await page.getByRole("button", { name: "Sign out" }).click();
  await expect(page).toHaveURL(/\/login$/);
  await chooseEmail(page);
  await page.getByLabel("Email").fill(`pw.${id}@example.com`);
  await page.getByLabel("Password", { exact: true }).fill("not-the-password");
  await page.getByRole("button", { name: "Sign in" }).click();
  await expect(page.getByRole("alert")).toContainText(/invalid/i);
  await page.getByLabel("Password", { exact: true }).fill(PASSWORD);
  await page.getByRole("button", { name: "Sign in" }).click();
  await expect(page).toHaveURL(/\/onboarding\/profile$/);
});

test("new user signs up and completes onboarding", async ({ page }) => {
  const id = unique();
  await signUp(page, `e2e.${id}@example.com`);
  await completeProfile(page);

  // 2/4 workspace: URL is derived from the name and checked live
  await expect(page).toHaveURL(/\/onboarding\/workspace$/);
  await page.getByLabel("Workspace name").fill(`E2E ${id}`);
  await expect(page.getByLabel("Workspace URL")).toHaveValue(`e2e-${id}`);
  await expect(page.getByText("is available")).toBeVisible();
  await page.getByRole("button", { name: "Create workspace" }).click();

  // 3/4 team
  await expect(page).toHaveURL(/\/onboarding\/team$/);
  await page.getByLabel("Team name").fill("Platform Core");
  await expect(page.getByLabel("Team identifier")).toHaveValue("PC");
  await page.getByRole("button", { name: "Create team" }).click();

  // 4/4 invites: invalid rows are flagged inline
  await expect(page).toHaveURL(/\/onboarding\/invite$/);
  await page.getByLabel("Email 1").fill("charles@example.com");
  await page.getByLabel("Email 2").fill("not-an-email");
  await page.getByRole("button", { name: "Send invites" }).click();
  await expect(page.getByText("Enter a valid email")).toBeVisible();
  await page.getByLabel("Email 2").fill("mary@example.com");
  await page.getByRole("button", { name: "Send invites" }).click();

  // The workspace root opens the first team's issues.
  await expect(page).toHaveURL(new RegExp(`/e2e-${id}/team/PC/all$`));
  await expect(page.getByText("2 invitations sent")).toBeVisible();
  await expect(page.getByRole("button", { name: "Platform Core team" })).toBeVisible();

  // Finished onboarding can't be re-entered
  await page.goto("/onboarding/workspace");
  await expect(page).toHaveURL(new RegExp(`/e2e-${id}/team/PC/all$`));
});

test("taken workspace URL offers a suggestion", async ({ page }) => {
  const id = unique();
  for (const n of [1, 2]) {
    await page.context().clearCookies();
    await signUp(page, `e2e.${id}.${n}@example.com`);
    await completeProfile(page, "Grace", "Hopper");
    await page.getByLabel("Workspace name").fill(`Taken ${id}`);
    if (n === 1) {
      await expect(page.getByText("is available")).toBeVisible();
      await page.getByRole("button", { name: "Create workspace" }).click();
      await expect(page).toHaveURL(/\/onboarding\/team$/);
    }
  }
  await expect(page.getByText("Already taken")).toBeVisible();
  await page.getByRole("button", { name: `Use taken-${id}-2` }).click();
  await expect(page.getByLabel("Workspace URL")).toHaveValue(`taken-${id}-2`);
});

test("uploaded avatar is served back", async ({ page }) => {
  const id = unique();
  await signUp(page, `img.${id}@example.com`);
  // 1×1 PNG
  const png = Buffer.from(
    "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==",
    "base64",
  );
  await page
    .locator('input[type="file"]')
    .setInputFiles({ name: "a.png", mimeType: "image/png", buffer: png });
  const img = page.locator('img[src^="/uploads/"]').first();
  await expect(img).toBeVisible();
  const loaded = await img.evaluate((el: HTMLImageElement) => el.complete && el.naturalWidth > 0);
  expect(loaded).toBe(true);
});
