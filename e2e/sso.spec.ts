import { expect, test } from "@playwright/test";

// The sign-in itself is covered by packages/auth (sso.test.ts), which plays the identity provider.
test("login offers the server's SSO providers and explains a refused sign-in", async ({ page }) => {
  await page.route("**/api/config", async (route) => {
    const res = await route.fetch();
    const sso = [{ id: "oidc", name: "Acme" }];
    await route.fulfill({ json: { ...(await res.json()), googleAuth: false, sso } });
  });
  let asked: unknown;
  await page.route("**/api/auth/sign-in/sso", (route) => {
    asked = route.request().postDataJSON();
    return route.fulfill({ status: 400, json: { message: "unreachable" } });
  });

  await page.goto("/login?redirect=%2Facme&error=SSO_DOMAIN_NOT_ALLOWED");
  await expect(page.getByRole("alert")).toContainText("isn't in a domain this server accepts");
  const sso = page.getByRole("button", { name: "Continue with Acme" });
  await expect(sso).toHaveAttribute("data-variant", "default");
  await expect(page.getByRole("button", { name: "Continue with email" })).toHaveAttribute(
    "data-variant",
    "outline",
  );

  await sso.click();
  await expect(page.getByText("Couldn't reach your company's sign-in")).toBeVisible();
  expect(asked).toMatchObject({ providerId: "oidc", callbackURL: "/login?redirect=%2Facme" });
});
