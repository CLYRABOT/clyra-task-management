import { expect, test } from "@playwright/test";
import { chooseEmail, latestEmail, linkIn, PASSWORD, signUp, unique } from "./helpers.ts";

test("forgot password → email → reset → sign in with the new password", async ({ page }) => {
  const id = unique();
  const email = `reset.${id}@example.com`;
  await signUp(page, email);
  await expect(page).toHaveURL(/\/onboarding\/profile$/);
  await page.context().clearCookies();

  await page.goto("/login");
  await chooseEmail(page);
  await page.getByRole("link", { name: "Forgot password?" }).click();
  await expect(page.getByRole("heading", { name: "Reset your password" })).toBeVisible();
  await page.getByLabel("Email").fill(email);
  await page.getByRole("button", { name: "Send reset link" }).click();
  await expect(page.getByText("a reset link is on its way")).toBeVisible();

  const link = linkIn(await latestEmail(email, "Reset"), /http\S+reset-password\/\S+/);
  await page.goto(link);
  await expect(page).toHaveURL(/\/reset-password\?token=/);
  await page.getByLabel("New password").fill("brand-new-password");
  await page.getByLabel("Confirm password").fill("different-password");
  await page.getByRole("button", { name: "Update password" }).click();
  await expect(page.getByText("Passwords don't match")).toBeVisible();
  await page.getByLabel("Confirm password").fill("brand-new-password");
  await page.getByRole("button", { name: "Update password" }).click();
  await expect(page).toHaveURL(/\/login$/);
  await expect(page.getByRole("heading", { name: "Welcome back" })).toBeVisible();

  await chooseEmail(page);
  await page.getByLabel("Email").fill(email);
  await page.getByLabel("Password", { exact: true }).fill(PASSWORD);
  await page.getByRole("button", { name: "Sign in" }).click();
  await expect(page.getByRole("alert")).toBeVisible();
  await page.getByLabel("Password", { exact: true }).fill("brand-new-password");
  await page.getByRole("button", { name: "Sign in" }).click();
  await expect(page).toHaveURL(/\/onboarding\/profile$/);
});

test("an invalid reset link explains what to do", async ({ page }) => {
  await page.goto("/reset-password?error=INVALID_TOKEN");
  await expect(page.getByText("This reset link is invalid or has expired.")).toBeVisible();
  await expect(page.getByRole("link", { name: "Request a new link" })).toBeVisible();
});

test("open redirects are ignored", async ({ page, baseURL }) => {
  const id = unique();
  await page.goto("/signup?redirect=https://evil.example.com");
  await chooseEmail(page);
  await page.getByLabel("Email").fill(`redir.${id}@example.com`);
  await page.getByLabel("Password", { exact: true }).fill(PASSWORD);
  await page.getByRole("button", { name: "Create account" }).click();
  // Stays on Clyra: the external redirect target is dropped.
  await expect(page).toHaveURL(`${baseURL}/onboarding/profile`);
});

test("OAuth errors land on the login page with an explanation", async ({ page }) => {
  await page.goto("/api/auth/callback/google?state=bogus&code=x");
  await expect(page).toHaveURL(/\/login\?error=/);
  await expect(page.getByRole("alert")).toContainText("Sign-in didn't work");

  await page.goto("/login?error=account_not_linked");
  await expect(page.getByRole("alert")).toContainText("already has a Clyra account");
  await expect(page.getByLabel("Email to verify")).toBeVisible();
});
