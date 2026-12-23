import { type Browser, expect, type Page, test } from "@playwright/test";
import { completeProfile, latestEmail, linkIn, onboardOwner, PASSWORD, unique } from "./helpers.ts";

/**
 * M1 exit criteria (docs/plan/01-implementation-plan.md): an edit made offline syncs after
 * reconnect; a guest sees only invited teams. The 300 ms latency check is in latency.spec.ts.
 */

async function ownerWithBoard(page: Page) {
  const id = unique();
  const urlKey = await onboardOwner(page, id);
  return { id, urlKey };
}

async function createIssue(page: Page, title: string) {
  // The "c" shortcut is live once the issues view has loaded.
  await expect(page.getByText("No issues yet").or(page.getByTestId("issue-list"))).toBeVisible();
  await page.keyboard.press("c");
  const dialog = page.getByRole("dialog", { name: "New issue" });
  await dialog.getByLabel("Issue title", { exact: true }).fill(title);
  await page.keyboard.press("ControlOrMeta+Enter");
  await expect(dialog).toBeHidden();
}

async function sameUserInNewBrowser(browser: Browser, page: Page, path: string) {
  const context = await browser.newContext({ storageState: await page.context().storageState() });
  const second = await context.newPage();
  await second.goto(path);
  return { context, second };
}

test("an edit made offline syncs after reconnect", async ({ browser, page }) => {
  const { id, urlKey } = await ownerWithBoard(page);
  await page.getByRole("button", { name: "Skip for now" }).click();
  const title = `Offline edit ${id}`;
  await createIssue(page, title);

  const { context, second } = await sameUserInNewBrowser(
    browser,
    page,
    `/${urlKey}/team/ENG/all?layout=list`,
  );
  await expect(second.getByRole("link", { name: new RegExp(title) })).toBeVisible();

  // Open the issue, then lose the network.
  await page.getByText(title).first().click();
  await expect(page).toHaveURL(/\/issue\/ENG-\d+$/);
  await page.context().setOffline(true);
  await expect(page.getByRole("status", { name: /^Offline/ })).toBeVisible();

  // Edit while offline: it applies locally and waits in the outbox.
  const renamed = `${title} (edited offline)`;
  await page.getByLabel("Issue title", { exact: true }).fill(renamed);
  await page.getByLabel("Issue title", { exact: true }).press("Enter");
  await expect(page.getByLabel("Issue title", { exact: true })).toHaveValue(renamed);
  await expect(page.getByRole("status", { name: /1 change will sync/ })).toBeVisible();
  await page.waitForTimeout(1000);
  await expect(second.getByText(renamed)).toHaveCount(0);

  // Back online: the outbox drains, the other browser gets it, the indicator clears.
  await page.context().setOffline(false);
  await expect(second.getByText(renamed)).toBeVisible({ timeout: 15_000 });
  await expect(page.getByRole("status")).toHaveCount(0, { timeout: 15_000 });

  // And the server has it: a reload bootstraps the new title.
  await page.reload();
  await expect(page.getByLabel("Issue title", { exact: true })).toHaveValue(renamed);
  await context.close();
});

test("a guest sees only the teams they are added to", async ({ browser }) => {
  const id = unique();
  const guestEmail = `guest.${id}@example.com`;

  // Owner invites a guest, then creates an issue in Engineering.
  const owner = await (await browser.newContext()).newPage();
  const urlKey = await onboardOwner(owner, id);
  await owner.getByLabel("Email 1").fill(guestEmail);
  await owner.getByRole("combobox", { name: "Role 1" }).click();
  await owner.getByRole("option", { name: /Guest/ }).click();
  await owner.getByRole("button", { name: "Send invites" }).click();
  await expect(owner.getByText("Invitation sent")).toBeVisible();
  await owner.goto(`/${urlKey}/team/ENG/all?layout=list`);
  const secret = `Engineering only ${id}`;
  await createIssue(owner, secret);

  // The guest joins.
  const link = linkIn(
    await latestEmail(guestEmail, "invited you"),
    /http\S+\/invite\/[A-Za-z0-9_-]+/,
  );
  const guest = await (await browser.newContext()).newPage();
  await guest.goto(link);
  await guest.getByRole("link", { name: "Create account and join" }).click();
  await guest.getByLabel("Password", { exact: true }).fill(PASSWORD);
  await guest.getByRole("button", { name: "Create account" }).click();
  await guest.getByRole("button", { name: `Join Team ${id}` }).click();
  await completeProfile(guest, "Gus", "Guest");

  // No teams yet: lands on My issues, Engineering is nowhere, its issue never arrives.
  await expect(guest).toHaveURL(new RegExp(`/${urlKey}/my-issues$`));
  await expect(guest.getByRole("button", { name: "Engineering team" })).toHaveCount(0);
  await guest.goto(`/${urlKey}/team/ENG/all`);
  await expect(guest.getByText("Team not found")).toBeVisible();
  await expect(guest.getByText(secret)).toHaveCount(0);
  const before = await (await guest.request.get(`/api/v1/me`)).json();
  const workspaceId: string = before.workspaces[0].id;
  const guestTeams = await (
    await guest.request.get(`/api/v1/workspaces/${workspaceId}/teams`)
  ).json();
  expect(guestTeams.teams).toEqual([]);

  // The owner adds the guest to Engineering: it appears for the guest live, with its issue.
  const teams = await (await owner.request.get(`/api/v1/workspaces/${workspaceId}/teams`)).json();
  const eng = teams.teams.find((t: { key: string }) => t.key === "ENG");
  const res = await owner.request.post(
    `/api/v1/workspaces/${workspaceId}/teams/${eng.id}/members`,
    {
      data: { principalId: before.user.id },
    },
  );
  expect(res.status()).toBe(204);
  await expect(guest.getByRole("button", { name: "Engineering team" })).toBeVisible({
    timeout: 10_000,
  });
  await guest.goto(`/${urlKey}/team/ENG/all?layout=list`);
  await expect(guest.getByText(secret)).toBeVisible();

  // A guest can't add themselves (or anyone) to a team.
  const denied = await guest.request.post(
    `/api/v1/workspaces/${workspaceId}/teams/${eng.id}/members`,
    { data: { principalId: before.user.id } },
  );
  expect(denied.status()).toBe(403);
});
