import { expect, test } from "@playwright/test";

// CLYRA_EMAILS=invitations: the screens must not promise emails the server won't send.
test("without account emails, sign-in offers no code and reset points to the admin", async ({
  page,
}) => {
  await page.route("**/api/config", async (route) => {
    const res = await route.fetch();
    await route.fulfill({ json: { ...(await res.json()), accountEmails: false } });
  });
  await page.route("**/api/auth/request-password-reset", (route) =>
    route.fulfill({ json: { status: true } }),
  );

  await page.goto("/login?error=account_not_linked");
  await expect(page.getByRole("alert")).toContainText("Sign in with your password.");
  await expect(page.getByRole("button", { name: "Send link" })).toHaveCount(0);
  await page.getByRole("button", { name: "Continue with email" }).click();
  await expect(page.getByRole("button", { name: "Sign in", exact: true })).toBeVisible();
  await expect(page.getByRole("button", { name: "Email me a sign-in code" })).toHaveCount(0);

  await page.getByRole("link", { name: "Forgot password?" }).click();
  await expect(page.getByText("This server doesn't email reset links")).toBeVisible();
  await page.getByLabel("Email").fill("ada@example.com");
  await page.getByRole("button", { name: "Create reset link" }).click();
  await expect(page.getByText("a reset link is now in the server log")).toBeVisible();
});
