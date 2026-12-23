import { expect, type Page } from "@playwright/test";

export const PASSWORD = "correct-horse-battery";
export const unique = () => `${Date.now()}${Math.floor(Math.random() * 1000)}`;

const MAILPIT = process.env.MAILPIT_URL ?? "http://localhost:8025";

/** Waits for the newest email to `to` (optionally matching subject) and returns its text body. */
export async function latestEmail(to: string, subject?: string): Promise<string> {
  const query = encodeURIComponent(`to:${to}${subject ? ` subject:"${subject}"` : ""}`);
  for (let i = 0; i < 40; i++) {
    const res = await fetch(`${MAILPIT}/api/v1/search?query=${query}`);
    const { messages } = (await res.json()) as { messages: { ID: string }[] };
    const first = messages[0];
    if (first) {
      const msg = (await (await fetch(`${MAILPIT}/api/v1/message/${first.ID}`)).json()) as {
        Text: string;
      };
      return msg.Text;
    }
    await new Promise((r) => setTimeout(r, 250));
  }
  throw new Error(`no email to ${to}${subject ? ` (${subject})` : ""}`);
}

export function linkIn(text: string, pattern: RegExp): string {
  const m = text.replace(/\r/g, "").match(pattern);
  if (!m) throw new Error(`no link matching ${pattern} in:\n${text}`);
  return m[0];
}

/** Chooses "Continue with email" on /login or /signup when the method picker is showing. */
export async function chooseEmail(page: Page) {
  const button = page.getByRole("button", { name: "Continue with email" });
  // The password field only exists on the auth form (other pages also have an "Email" field).
  const field = page.getByLabel("Password", { exact: true });
  await button.or(field).first().waitFor();
  if (await button.isVisible()) await button.click();
  await field.waitFor();
}

export async function signUp(page: Page, email: string) {
  await page.goto("/signup");
  await chooseEmail(page);
  await page.getByLabel("Email").fill(email);
  await page.getByLabel("Password", { exact: true }).fill(PASSWORD);
  await page.getByRole("button", { name: "Create account" }).click();
}

export async function completeProfile(page: Page, first = "Ada", last = "Lovelace") {
  await expect(page).toHaveURL(/\/onboarding\/profile$/);
  await page.getByLabel("First name").fill(first);
  await page.getByLabel("Last name").fill(last);
  await page.getByRole("button", { name: "Continue" }).click();
}

/** Signs up and finishes onboarding with a workspace + team. Returns the workspace URL key. */
export async function onboardOwner(page: Page, id: string): Promise<string> {
  await signUp(page, `owner.${id}@example.com`);
  await completeProfile(page, "Olly", "Owner");
  await page.getByLabel("Workspace name").fill(`Team ${id}`);
  await expect(page.getByText("is available")).toBeVisible();
  await page.getByRole("button", { name: "Create workspace" }).click();
  await page.getByRole("button", { name: "Create team" }).click();
  await expect(page).toHaveURL(/\/onboarding\/invite$/);
  return `team-${id}`;
}
