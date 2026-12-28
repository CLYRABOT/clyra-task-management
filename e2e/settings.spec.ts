import { type Browser, expect, type Page, test } from "@playwright/test";
import {
  chooseEmail,
  completeProfile,
  latestEmail,
  linkIn,
  onboardOwner,
  PASSWORD,
  unique,
} from "./helpers.ts";

/** Owner with a workspace, plus a teammate who joined through an invite. */
async function ownerAndMate(browser: Browser, id: string) {
  const invitee = `mate.${id}@example.com`;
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
  await completeProfile(mate, "Mia", "Mate");
  await expect(mate).toHaveURL(new RegExp(`/${urlKey}/team/ENG/all$`));
  return { owner, mate, urlKey };
}

test.describe.configure({ timeout: 60_000 });

const settingsNav = (page: Page) => page.getByRole("navigation", { name: "Settings" });

test("members: an admin suspends a teammate, who is sent away live, then lets them back", async ({
  browser,
}) => {
  const id = unique();
  const { owner, mate, urlKey } = await ownerAndMate(browser, id);

  await owner.goto(`/${urlKey}/settings`);
  await expect(owner.getByRole("heading", { level: 1, name: "Overview" })).toBeVisible();
  await settingsNav(owner).getByRole("link", { name: "Members" }).click();
  const table = owner.getByRole("table", { name: "Workspace members" });
  const mia = table.getByRole("row", { name: /Mia Mate/ });
  await expect(table.getByRole("rowheader", { name: /Active\s*2/ })).toBeVisible();

  await mia.hover();
  await owner.getByRole("button", { name: "Manage Mia Mate" }).click();
  await owner.getByRole("menuitem", { name: "Suspend" }).click();
  await expect(table.getByRole("rowheader", { name: /Suspended\s*1/ })).toBeVisible();

  // The teammate's open tab loses the workspace: they have no other, so onboarding takes over.
  await expect(mate).toHaveURL(/\/onboarding\//, { timeout: 15_000 });

  await owner.getByRole("button", { name: "Show: All" }).click();
  await owner.getByRole("menuitemradio", { name: "Suspended" }).click();
  await expect(table.getByRole("rowheader", { name: /Active/ })).toHaveCount(0);
  await mia.hover();
  await owner.getByRole("button", { name: "Manage Mia Mate" }).click();
  await owner.getByRole("menuitem", { name: "Unsuspend" }).click();
  await expect(mia).toHaveCount(0);

  await mate.goto(`/${urlKey}/team/ENG/all`);
  await expect(mate.getByRole("heading", { level: 1, name: "Issues" })).toBeVisible();

  // Members can't open admin pages, and don't see them in the settings nav.
  await mate.goto(`/${urlKey}/settings/members`);
  await expect(
    mate.getByText("Only workspace owners and admins can open this page."),
  ).toBeVisible();
  await expect(settingsNav(mate).getByRole("link", { name: "Members" })).toHaveCount(0);
  await expect(settingsNav(mate).getByRole("heading", { name: "Administration" })).toHaveCount(0);
});

test("profile and preferences: username, full names, and leaving a workspace", async ({
  browser,
}) => {
  const id = unique();
  const { owner, mate, urlKey } = await ownerAndMate(browser, id);

  // The owner's username is taken; a fresh one is available and saves.
  await owner.goto(`/${urlKey}/settings/profile`);
  const ownerName = await owner.getByRole("textbox", { name: "Username" }).inputValue();
  expect(ownerName.length).toBeGreaterThan(1);

  await mate.goto(`/${urlKey}/settings/profile`);
  const username = mate.getByRole("textbox", { name: "Username" });
  await username.fill(ownerName);
  await expect(mate.getByText("That username is taken")).toBeVisible();
  const handle = `mia${id}`.slice(0, 32);
  await username.fill(handle);
  await expect(mate.getByText(`${handle} is available`)).toBeVisible();
  await mate.getByRole("button", { name: "Save username" }).click();
  await expect(mate.getByText("Username saved")).toBeVisible();

  // With full names off, the owner sees usernames: the teammate shows as their handle.
  await owner.goto(`/${urlKey}/settings/preferences`);
  const fullNames = owner.getByRole("switch", { name: "Display full names" });
  await expect(fullNames).toHaveAttribute("aria-checked", "true");
  await fullNames.click();
  await expect(fullNames).toHaveAttribute("aria-checked", "false");
  await owner.goto(`/${urlKey}/team/ENG/all`);
  await owner.getByRole("heading", { level: 1, name: "Issues" }).click();
  await owner.keyboard.press("c");
  const dialog = owner.getByRole("dialog", { name: "New issue" });
  await dialog.getByRole("button", { name: /Assignee/ }).click();
  await expect(owner.getByRole("option", { name: handle })).toBeVisible();
  await owner.keyboard.press("Escape");

  // Leaving: the teammate confirms, and lands outside the workspace.
  await mate.goto(`/${urlKey}/settings/profile`);
  await mate.getByRole("button", { name: `Leave Team ${id}` }).click();
  await mate.getByRole("button", { name: "Leave workspace" }).click();
  await expect(mate).toHaveURL(/\/onboarding\//);
  await mate.goto(`/${urlKey}/team/ENG/all`);
  await expect(mate).not.toHaveURL(new RegExp(`/${urlKey}/team`));
});

test("sessions: list devices and revoke another one, which signs that tab out", async ({
  browser,
}) => {
  const id = unique();
  const laptop = await (await browser.newContext()).newPage();
  const urlKey = await onboardOwner(laptop, id);
  await laptop.getByRole("button", { name: "Skip for now" }).click();

  // A second sign-in of the same account, kept open on the issues page.
  const phone = await (await browser.newContext()).newPage();
  await phone.goto("/login");
  await chooseEmail(phone);
  await phone.getByLabel("Email").fill(`owner.${id}@example.com`);
  await phone.getByLabel("Password", { exact: true }).fill(PASSWORD);
  await phone.getByRole("button", { name: "Sign in" }).click();
  await expect(phone).not.toHaveURL(/\/login/);
  await phone.goto(`/${urlKey}/team/ENG/all`);
  await expect(phone.getByRole("heading", { level: 1, name: "Issues" })).toBeVisible();

  await laptop.goto(`/${urlKey}/settings/account-security`);
  const sessions = laptop.getByRole("list", { name: "Sessions" });
  await expect(sessions.getByRole("listitem")).toHaveCount(2);
  await expect(sessions.getByText("This device")).toHaveCount(1);
  await laptop.getByRole("button", { name: "Revoke all other sessions" }).click();
  await expect(laptop.getByText("1 session revoked")).toBeVisible();
  await expect(sessions.getByRole("listitem")).toHaveCount(1);

  // The revoked tab is closed out live and lands on sign-in.
  await expect(phone).toHaveURL(/\/login/, { timeout: 15_000 });
});

test("audit log: the owner sees member events, a member is kept out", async ({ browser }) => {
  const id = unique();
  const { owner, mate, urlKey } = await ownerAndMate(browser, id);

  await owner.goto(`/${urlKey}/settings/profile`);
  await settingsNav(owner).getByRole("link", { name: "Audit log" }).click();
  const events = owner.getByRole("list", { name: "Audit events" });
  await expect(events.getByText("joined the workspace")).toBeVisible();
  await expect(events.getByText("invited someone to the workspace")).toBeVisible();

  await events.getByRole("button", { name: /joined the workspace/ }).click();
  await expect(events.getByText("IP address")).toBeVisible();

  await owner.getByRole("combobox", { name: "Event type" }).click();
  await owner.getByRole("option", { name: "Invited someone to the workspace" }).click();
  await expect(events.getByText("joined the workspace")).toHaveCount(0);
  await expect(events.getByText("invited someone to the workspace")).toBeVisible();

  await mate.goto(`/${urlKey}/settings/audit-log`);
  await expect(mate.getByText("Only workspace owners can open this page.")).toBeVisible();
  await expect(settingsNav(mate).getByRole("link", { name: "Audit log" })).toHaveCount(0);
});

test("security: restricting sign-in methods sends a password member to the sign-in screen", async ({
  browser,
}) => {
  const id = unique();
  const { owner, mate, urlKey } = await ownerAndMate(browser, id);

  await owner.goto(`/${urlKey}/settings/profile`);
  await settingsNav(owner).getByRole("link", { name: "Security", exact: true }).click();
  await owner.getByRole("switch", { name: "Restrict sign-in methods" }).click();
  await expect(owner.getByRole("switch", { name: "Email and password" })).toBeChecked();
  await owner.getByRole("switch", { name: "Email and password" }).click();
  await expect(owner.getByRole("switch", { name: "Email and password" })).not.toBeChecked();

  // The teammate signed in with a password: their open tab loses the workspace live.
  await expect(mate.getByRole("heading", { name: "Sign in with an allowed method" })).toBeVisible({
    timeout: 15_000,
  });
  await expect(
    mate.getByRole("list", { name: "Allowed sign-in methods" }).getByText("Google"),
  ).toBeVisible();

  // The owner is never locked out.
  await owner.reload();
  await expect(owner.getByRole("switch", { name: "Restrict sign-in methods" })).toBeChecked();

  await owner.getByRole("switch", { name: "Restrict sign-in methods" }).click();
  await expect(owner.getByText("Security settings saved").first()).toBeVisible();
  await mate.goto(`/${urlKey}`);
  await expect(mate).toHaveURL(new RegExp(`/${urlKey}/team/ENG/all$`));
});

test("passkeys: add, rename, sign in with one, and remove it", async ({ page }) => {
  const id = unique();
  const urlKey = await onboardOwner(page, id);
  // A platform authenticator that always says yes, so no OS prompt appears.
  const cdp = await page.context().newCDPSession(page);
  await cdp.send("WebAuthn.enable");
  await cdp.send("WebAuthn.addVirtualAuthenticator", {
    options: {
      protocol: "ctap2",
      transport: "internal",
      hasResidentKey: true,
      hasUserVerification: true,
      isUserVerified: true,
      automaticPresenceSimulation: true,
    },
  });

  await page.goto(`/${urlKey}/settings/account-security`);
  // The only sign-in provider can't be disconnected.
  const accounts = page.getByRole("list", { name: "Connected accounts" });
  await expect(accounts.getByText("Email and password")).toBeVisible();
  await expect(
    accounts.getByRole("button", { name: "Disconnect Email and password" }),
  ).toBeDisabled();
  await page.getByRole("button", { name: "Add passkey" }).click();
  const list = page.getByRole("list", { name: "Passkeys" });
  await expect(list.getByRole("listitem")).toHaveCount(1);
  await list.getByRole("button", { name: /^Rename/ }).click();
  await page.getByRole("textbox", { name: "Passkey name" }).fill("Work laptop");
  await page.getByRole("button", { name: "Save" }).click();
  await expect(list.getByText("Work laptop")).toBeVisible();

  // From the page, so the request carries the app origin (Better Auth checks it).
  await page.evaluate(() =>
    fetch("/api/auth/sign-out", {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: "{}",
    }),
  );
  await page.goto("/login");
  await page.getByRole("button", { name: "Continue with passkey" }).click();
  await expect(page).toHaveURL(new RegExp(`/${urlKey}/`));

  await page.goto(`/${urlKey}/settings/account-security`);
  await list.getByRole("button", { name: "Remove Work laptop" }).click();
  await expect(page.getByText("No passkeys yet.")).toBeVisible();

  await page.goto(`/${urlKey}/settings/audit-log`);
  const events = page.getByRole("list", { name: "Audit events" });
  await expect(events.getByText("removed a passkey")).toBeVisible();
  await expect(events.getByText("added a passkey")).toBeVisible();
});

test("change email: the old address approves, the new one confirms, then it changes", async ({
  page,
}) => {
  const id = unique();
  const urlKey = await onboardOwner(page, id);
  const oldEmail = `owner.${id}@example.com`;
  const newEmail = `moved.${id}@example.com`;
  // Verified accounts confirm on both addresses, so verify this one first.
  await page.goto(
    linkIn(await latestEmail(oldEmail, "Verify your email"), /http\S+verify-email\S+/),
  );

  await page.goto(`/${urlKey}/settings/profile`);
  await page.getByRole("button", { name: "Change email" }).click();
  await page.getByLabel("New email").fill(newEmail);
  await page.getByRole("button", { name: "Send confirmation" }).click();
  await expect(page.getByRole("status")).toContainText(`Check ${oldEmail}`);

  await page.goto(
    linkIn(
      await latestEmail(oldEmail, "Confirm your Clyra email change"),
      /http\S+verify-email\S+/,
    ),
  );
  await expect(page.locator("#account-email")).toHaveValue(oldEmail);
  await page.goto(
    linkIn(await latestEmail(newEmail, "Confirm your new Clyra email"), /http\S+verify-email\S+/),
  );
  await expect(page).toHaveURL(new RegExp(`/${urlKey}/settings/profile$`));
  await expect(page.locator("#account-email")).toHaveValue(newEmail);

  await page.goto(`/${urlKey}/settings/audit-log`);
  await page.getByRole("button", { name: /changed their email address/ }).click();
  await expect(page.getByRole("list", { name: "Audit events" }).getByText(newEmail)).toBeVisible();
});

test("API keys: create one, call the API with it, and revoke it", async ({ page, playwright }) => {
  const id = unique();
  const urlKey = await onboardOwner(page, id);
  await page.goto(`/${urlKey}/settings/account-security`);
  await expect(page.getByText("No API keys yet.")).toBeVisible();

  await page.getByRole("button", { name: "New API key" }).click();
  await page.getByLabel("Name").fill("Reporting script");
  await page.getByRole("button", { name: "Create key" }).click();
  const secret = await page.getByRole("textbox", { name: "New API key" }).inputValue();
  expect(secret).toMatch(/^clyra_/);
  await page.getByRole("button", { name: "Done" }).click();
  const keys = page.getByRole("list", { name: "API keys" });
  await expect(keys.getByText("Reporting script")).toBeVisible();
  await expect(keys.getByText("Never used")).toBeVisible();

  // A cookie-less client: only the key authenticates it.
  const client = await playwright.request.newContext({
    baseURL: page.url().replace(/^(https?:\/\/[^/]+).*$/, "$1"),
    extraHTTPHeaders: { authorization: `Bearer ${secret}` },
  });
  const me = await client.get("/api/v1/me");
  expect(me.status()).toBe(200);
  const { workspaces } = (await me.json()) as { workspaces: { id: string }[] };
  expect(workspaces).toHaveLength(1);
  const ws = workspaces[0]?.id ?? "";
  expect((await client.get(`/api/v1/workspaces/${ws}/search?q=anything`)).status()).toBe(200);
  // A read key can't change anything, and no key can manage keys or sessions.
  expect(
    (
      await client.post(`/api/v1/workspaces/${ws}/teams`, { data: { name: "X", key: "XX" } })
    ).status(),
  ).toBe(403);
  expect((await client.get(`/api/v1/workspaces/${ws}/api-keys`)).status()).toBe(403);
  expect((await client.get("/api/v1/me/sessions")).status()).toBe(403);

  await page.reload();
  await expect(keys.getByText(/Last used/)).toBeVisible();
  await keys.getByRole("button", { name: "Revoke Reporting script" }).click();
  await expect(page.getByText("No API keys yet.")).toBeVisible();
  expect((await client.get("/api/v1/me")).status()).toBe(401);
  await client.dispose();

  await page.goto(`/${urlKey}/settings/audit-log`);
  const events = page.getByRole("list", { name: "Audit events" });
  await expect(events.getByText("revoked an API key")).toBeVisible();
  await expect(events.getByText("created an API key")).toBeVisible();
});

test("settings mode: menu, back to app, shortcuts, search, and issue labels", async ({ page }) => {
  const id = unique();
  const urlKey = await onboardOwner(page, id);
  await page.goto(`/${urlKey}/team/ENG/active`);
  await expect(page.getByRole("heading", { level: 1 })).toBeVisible();

  // The workspace menu opens settings mode, which replaces the app sidebar.
  await page.getByRole("button", { name: /^Workspace: / }).click();
  await page.getByRole("menuitem", { name: /Workspace settings/ }).click();
  await expect(page.getByRole("heading", { level: 1, name: "Overview" })).toBeVisible();
  await expect(page.getByRole("navigation", { name: "Main" })).toHaveCount(0);
  await page.getByRole("button", { name: "Back to app" }).first().click();
  await expect(page).toHaveURL(new RegExp(`/${urlKey}/team/ENG/active$`));

  // G then S opens Preferences; Esc goes back to the same page.
  await page.getByRole("heading", { level: 1 }).click();
  await page.keyboard.press("g");
  await page.keyboard.press("s");
  await expect(page).toHaveURL(new RegExp(`/${urlKey}/settings/preferences$`));
  await page.getByRole("heading", { level: 1, name: "Preferences" }).click();
  await page.keyboard.press("Escape");
  await expect(page).toHaveURL(new RegExp(`/${urlKey}/team/ENG/active$`));

  // G then K, then settings search: "invite" finds Members, Enter opens it.
  await page.getByRole("heading", { level: 1 }).click();
  await page.keyboard.press("g");
  await page.keyboard.press("k");
  await expect(page.getByRole("heading", { level: 1, name: "Overview" })).toBeVisible();
  const nav = settingsNav(page);
  await page.getByRole("searchbox", { name: "Search settings" }).first().fill("invite");
  await expect(nav.getByRole("link")).toHaveCount(1);
  await page.getByRole("searchbox", { name: "Search settings" }).first().press("Enter");
  await expect(page).toHaveURL(new RegExp(`/${urlKey}/settings/members$`));

  // Issue labels: create a group and a label, rename it, put it in the group, delete it.
  await page.goto(`/${urlKey}/settings/issue-labels`);
  await page.getByRole("button", { name: "New group" }).click();
  await page.getByLabel("New group name").fill("Type");
  await page.getByLabel("New group name").press("Enter");
  await page.getByRole("button", { name: "New label", exact: true }).click();
  await page.getByLabel("New label name").fill("Bugg");
  await page.getByLabel("New label name").press("Enter");
  const table = page.getByRole("table");
  await expect(table.getByText("Bugg")).toBeVisible();

  await page.getByRole("button", { name: "Edit label name: Bugg" }).click();
  await page.getByLabel("Label name", { exact: true }).fill("Bug");
  await page.getByLabel("Label name", { exact: true }).press("Enter");
  await expect(table.getByText("Bug", { exact: true })).toBeVisible();

  await page.getByRole("button", { name: "Actions for Bug" }).click();
  await page.getByRole("menuitem", { name: "Move to group" }).click();
  await page.getByRole("menuitem", { name: "Type" }).click();
  // Grouped labels sit under their group: collapsing the group hides it.
  await page.getByRole("button", { name: "Collapse Type" }).click();
  await expect(table.getByText("Bug", { exact: true })).toBeHidden();
  await page.getByRole("button", { name: "Expand Type" }).click();

  await page.getByRole("button", { name: "Actions for Bug" }).click();
  await page.getByRole("menuitem", { name: "Delete…" }).click();
  await expect(page.getByText(/It isn't used anywhere\./)).toBeVisible();
  await page.getByRole("button", { name: "Delete", exact: true }).click();
  await expect(table.getByText("Bug", { exact: true })).toBeHidden();
  await page.reload();
  await expect(table.getByText("Type")).toBeVisible();
  await expect(table.getByText("Bug", { exact: true })).toBeHidden();
});

test("issue labels: rename with E, convert, group a selection, merge, archive and restore", async ({
  page,
}) => {
  const id = unique();
  const urlKey = await onboardOwner(page, id);
  await page.goto(`/${urlKey}/settings/issue-labels`);
  const table = page.getByRole("table");
  const add = async (name: string) => {
    await page.getByRole("button", { name: "New label", exact: true }).click();
    await page.getByLabel("New label name").fill(name);
    await page.getByLabel("New label name").press("Enter");
    await expect(table.getByText(name, { exact: true })).toBeVisible();
  };
  for (const name of ["Alpha", "Beta", "Gamma", "Platfrm"]) await add(name);
  const row = (name: string) => table.getByRole("row").filter({ hasText: name });

  // E renames the label under the pointer.
  await row("Platfrm").hover();
  await page.keyboard.press("e");
  await page.getByLabel("Label name", { exact: true }).fill("Platform");
  await page.getByLabel("Label name", { exact: true }).press("Enter");
  await expect(table.getByText("Platform", { exact: true })).toBeVisible();

  // An unused label converts into a group.
  await page.getByRole("button", { name: "Actions for Platform" }).click();
  await page.getByRole("menuitem", { name: "Convert to label group" }).click();
  await expect(page.getByRole("button", { name: "Collapse Platform" })).toBeVisible();

  // Selecting two labels: the floating bar and the row menu act on both. Group them.
  await page.getByLabel("Select Alpha").check();
  await page.getByLabel("Select Beta").check();
  const bar = page.getByRole("toolbar", { name: "Selected labels" });
  await expect(bar.getByText("2 selected")).toBeVisible();
  await page.getByRole("button", { name: "Actions for 2 selected labels" }).first().click();
  await page.getByRole("menuitem", { name: "Create new group…" }).click();
  await page.getByLabel("Group name").fill("Area");
  await page.getByRole("button", { name: "Create group" }).click();
  await expect(page.getByRole("button", { name: "Collapse Area" })).toBeVisible();
  await expect(bar).toBeHidden();

  // Merge from the Actions menu (Ctrl+K): Gamma into Alpha.
  await page.getByLabel("Select Alpha").check();
  await page.getByLabel("Select Gamma").check();
  await expect(bar.getByText("2 selected")).toBeVisible();
  await page.keyboard.press("Control+k");
  await page.getByRole("option", { name: "Merge labels…" }).click();
  const merge = page.getByRole("dialog", { name: "Merge 2 labels" });
  await merge.getByText("Alpha", { exact: true }).click();
  await merge.getByRole("button", { name: "Merge into “Alpha”" }).click();
  await expect(table.getByText("Gamma", { exact: true })).toBeHidden();
  await expect(table.getByText("Alpha", { exact: true })).toBeVisible();

  // Archive hides the label; "Show archived labels" brings it back to unarchive it.
  await page.getByRole("button", { name: "Actions for Beta" }).click();
  await page.getByRole("menuitem", { name: "Archive" }).click();
  await expect(table.getByText("Beta", { exact: true })).toBeHidden();
  await page.getByRole("button", { name: "Display options" }).click();
  await page.getByLabel("Show archived labels").click();
  await page.keyboard.press("Escape");
  await expect(row("Beta").getByText("Archived")).toBeVisible();
  await page.getByRole("button", { name: "Actions for Beta" }).click();
  await page.getByRole("menuitem", { name: "Unarchive" }).click();
  await expect(row("Beta").getByText("Archived")).toBeHidden();

  await page.reload();
  await expect(table.getByText("Gamma", { exact: true })).toBeHidden();
  await expect(table.getByText("Beta", { exact: true })).toBeVisible();
});

test("team settings: old URL redirects, tabs, members, a new status, and a team label", async ({
  page,
}) => {
  const id = unique();
  const urlKey = await onboardOwner(page, id);
  await page.goto(`/${urlKey}/team/ENG/settings`);
  await expect(page).toHaveURL(new RegExp(`/${urlKey}/settings/teams/ENG$`));
  // The overview lists each area with its current value.
  const setup = page.getByRole("region", { name: "Team setup" });
  await expect(setup.getByRole("link", { name: "Members: 1 member" })).toBeVisible();
  await expect(setup.getByRole("link", { name: "Access and permissions: Public" })).toBeVisible();
  await setup.getByRole("link", { name: "General", exact: true }).click();
  await expect(page).toHaveURL(/\/settings\/teams\/ENG\/general$/);
  const tabs = page.getByRole("navigation", { name: "Team settings" });
  await expect(tabs.getByRole("link", { name: "General" })).toHaveAttribute("aria-current", "page");

  await tabs.getByRole("link", { name: "Members" }).click();
  await expect(page).toHaveURL(/\/settings\/teams\/ENG\/members$/);
  await expect(page.getByRole("list", { name: "Team members" }).getByText("(you)")).toBeVisible();

  await tabs.getByRole("link", { name: "Workflow" }).click();
  await page.getByRole("button", { name: "Add started status" }).click();
  await page.getByLabel("New status name").fill("In QA");
  await page.getByLabel("New status name").press("Enter");
  const started = page.getByRole("list", { name: "Started statuses", exact: true });
  await expect(started.getByRole("textbox", { name: "Status name" }).last()).toHaveValue("In QA");
  await page.getByRole("button", { name: "Delete In QA" }).click({ force: true });
  await page.getByRole("button", { name: "Delete", exact: true }).click();
  await expect(page.getByRole("button", { name: "Delete In QA" })).toHaveCount(0);

  await tabs.getByRole("link", { name: "Labels" }).click();
  await page.getByRole("button", { name: "New label", exact: true }).click();
  await page.getByLabel("New label name").fill("Backend");
  await page.getByLabel("New label name").press("Enter");
  await expect(page.getByRole("table").getByText("Backend")).toBeVisible();
  // Team labels show on the workspace labels page with the team as "Used in".
  await page.goto(`/${urlKey}/settings/issue-labels`);
  await expect(page.getByRole("row", { name: /Backend/ })).toBeVisible();
});

test("members: invite by email into a team, then revoke the invite", async ({ page }) => {
  const id = unique();
  const urlKey = await onboardOwner(page, id);
  await page.goto(`/${urlKey}/settings/members?invite=1`);
  const dialog = page.getByRole("dialog", { name: "Invite to your workspace" });
  await dialog.getByLabel("People to invite").fill("not-an-email");
  await dialog.getByRole("button", { name: "Send invites" }).click();
  await expect(dialog.getByText("enter a full email: not-an-email")).toBeVisible();

  const email = `new.${id}@example.com`;
  await dialog.getByLabel("People to invite").fill(email);
  await dialog.getByRole("button", { name: "Add to teams" }).click();
  await page.getByRole("option", { name: /ENG/ }).click();
  await page.keyboard.press("Escape");
  await dialog.getByRole("button", { name: "Send invites" }).click();
  await expect(dialog).toBeHidden();

  const table = page.getByRole("table", { name: "Workspace members" });
  const row = table.getByRole("row", { name: new RegExp(email.replace(/\./g, "\\.")) });
  await expect(table.getByRole("rowheader", { name: /Pending invites\s*1/ })).toBeVisible();
  await expect(row).toContainText("1 team");
  await row.hover();
  await page.getByRole("button", { name: `Manage invite for ${email}` }).click();
  await page.getByRole("menuitem", { name: "Revoke invite" }).click();
  await expect(row).toHaveCount(0);
});

test("teams: the table lists teams, and a new team is created from its own page", async ({
  page,
}) => {
  const id = unique();
  const urlKey = await onboardOwner(page, id);
  await page.goto(`/${urlKey}/settings/teams`);
  const table = page.getByRole("table", { name: "Teams" });
  await expect(table.getByRole("rowheader", { name: /All teams\s*1/ })).toBeVisible();

  await page.getByRole("button", { name: "Create team" }).click();
  await expect(page).toHaveURL(new RegExp(`/${urlKey}/settings/new-team$`));
  await expect(page.getByRole("heading", { level: 1, name: "Create a new team" })).toBeVisible();
  await page.getByLabel("Icon & Name").fill("Design Ops");
  await expect(page.getByLabel("Identifier")).not.toHaveValue("");
  await page.getByLabel("Identifier").fill("DSN");
  await page.getByRole("button", { name: "Create team" }).click();
  await expect(page).toHaveURL(new RegExp(`/${urlKey}/settings/teams/DSN$`));
  await expect(page.getByRole("heading", { level: 1, name: "Design Ops" })).toBeVisible();

  await page.goto(`/${urlKey}/settings/teams`);
  await expect(table.getByRole("rowheader", { name: /All teams\s*2/ })).toBeVisible();
  await page.getByRole("searchbox", { name: "Filter teams by name" }).fill("design");
  await expect(table.getByRole("link", { name: /Design Ops/ })).toBeVisible();
  await expect(table.getByRole("rowheader", { name: /All teams\s*1/ })).toBeVisible();
});

test("project statuses: settings search finds the read-only list", async ({ page }) => {
  const id = unique();
  const urlKey = await onboardOwner(page, id);
  await page.goto(`/${urlKey}/settings`);
  const search = page.getByRole("searchbox", { name: "Search settings" }).first();
  await search.fill("paused");
  await search.press("Enter");
  await expect(page).toHaveURL(new RegExp(`/${urlKey}/settings/project-statuses$`));
  const list = page.getByRole("list", { name: "Project statuses" });
  await expect(list.getByRole("listitem")).toHaveCount(6);
  await expect(list.getByText("Paused")).toBeVisible();
});

test("features: turning initiatives off hides them from the sidebar; cycles lists teams", async ({
  page,
}) => {
  const id = unique();
  const urlKey = await onboardOwner(page, id);
  await page.goto(`/${urlKey}/team/ENG/all`);
  const main = page.getByRole("navigation", { name: "Main" });
  await expect(main.getByRole("link", { name: "Initiatives" })).toBeVisible();

  await page.goto(`/${urlKey}/settings/initiatives`);
  const toggle = page.getByRole("switch", { name: "Enable initiatives" });
  await expect(toggle).toBeChecked();
  await toggle.click();
  await expect(toggle).not.toBeChecked();
  await page.getByRole("button", { name: "Back to app" }).first().click();
  await expect(main.getByRole("link", { name: "Initiatives" })).toHaveCount(0);

  await page.goto(`/${urlKey}/settings/cycles`);
  await expect(page.getByRole("list", { name: "Cycles by team" }).getByText("Off")).toBeVisible();
});

test("workspace switcher: create a second workspace, then switch from the submenu and by digit", async ({
  page,
}) => {
  const id = unique();
  const first = await onboardOwner(page, id);
  await page.goto(`/${first}/team/ENG/all`);
  await expect(page.getByRole("heading", { level: 1, name: "Issues" })).toBeVisible();

  const openSwitcher = async () => {
    await page.getByRole("button", { name: /^Workspace: / }).click();
    await page.getByRole("menuitem", { name: /Switch workspace/ }).hover();
  };
  await openSwitcher();
  await page.getByRole("menuitem", { name: /Create or join a workspace/ }).click();
  await page.getByLabel("Workspace name").fill(`Second ${id}`);
  await expect(page.getByText("is available")).toBeVisible();
  await page.getByRole("button", { name: "Create workspace" }).click();
  const second = `second-${id}`;
  await expect(page).toHaveURL(new RegExp(`/${second}/`));

  // Back to the first one from the submenu…
  await page.goto(`/${second}/settings/teams`);
  await page.getByRole("button", { name: "Back to app" }).first().click();
  await openSwitcher();
  await page.getByRole("menuitem", { name: new RegExp(`Team ${id}`) }).click();
  await expect(page).toHaveURL(new RegExp(`/${first}(/|$)`));

  // …and to the second with its digit while the submenu is open.
  await openSwitcher();
  const item = page.getByRole("menuitem", { name: new RegExp(`Second ${id}`) });
  const digit = ((await item.textContent()) ?? "").match(/([1-9])\s*$/)?.[1] ?? "";
  expect(digit).not.toBe("");
  await page.keyboard.press(digit);
  await expect(page).toHaveURL(new RegExp(`/${second}(/|$)`));
});

test.describe("on a phone", () => {
  test.use({ viewport: { width: 390, height: 844 } });

  test("settings open from the menu button, and pages fit the screen", async ({ page }) => {
    const id = unique();
    const urlKey = await onboardOwner(page, id);
    await page.goto(`/${urlKey}/settings/members`);
    await expect(page.getByRole("heading", { level: 1, name: "Members" })).toBeVisible();
    await page.getByRole("button", { name: "Open menu" }).click();
    await settingsNav(page).getByRole("link", { name: "Labels" }).first().click();
    await expect(page.getByRole("heading", { level: 1, name: "Issue labels" })).toBeVisible();
    for (const path of ["members", "teams", "issue-labels", "teams/ENG/workflow"]) {
      await page.goto(`/${urlKey}/settings/${path}`);
      await expect(page.getByRole("heading", { level: 1 })).toBeVisible();
      const overflow = await page.evaluate(
        () => document.documentElement.scrollWidth - window.innerWidth,
      );
      expect(overflow, path).toBeLessThanOrEqual(0);
    }
  });
});

test("team access: the owner limits settings to owners, and a member loses them live", async ({
  browser,
}) => {
  const id = unique();
  const { owner, mate, urlKey } = await ownerAndMate(browser, id);

  await mate.goto(`/${urlKey}/settings/teams/ENG/workflow`);
  await expect(mate.getByRole("button", { name: "Add started status" })).toBeVisible();

  await owner.goto(`/${urlKey}/settings/teams/ENG/members`);
  const ownerRole = owner.getByRole("combobox", { name: "Team role of Olly Owner" });
  await expect(ownerRole).toHaveText("Team owner");
  await owner
    .getByRole("navigation", { name: "Team settings" })
    .getByRole("link", { name: "Access" })
    .click();
  await owner.getByRole("combobox", { name: "Who can change team settings" }).click();
  await owner.getByRole("option", { name: "Team owners and admins" }).click();

  // The member's open page follows through sync: the controls go, a notice explains why.
  await expect(mate.getByRole("button", { name: "Add started status" })).toHaveCount(0);
  await expect(mate.getByText(/Only owners of .* and workspace admins/)).toBeVisible();

  // Promoting the member to team owner gives the controls back.
  await owner.goto(`/${urlKey}/settings/teams/ENG/members`);
  await owner.getByRole("combobox", { name: "Team role of Mia Mate" }).click();
  await owner.getByRole("option", { name: "Team owner" }).click();
  await expect(mate.getByRole("button", { name: "Add started status" })).toBeVisible();
});

test("team key: renaming the identifier renames issues and old links keep working", async ({
  page,
}) => {
  const id = unique();
  const urlKey = await onboardOwner(page, id);
  await page.getByRole("button", { name: "Skip for now" }).click();
  await expect(page.getByText("No issues yet")).toBeVisible();
  await page.keyboard.press("c");
  const dialog = page.getByRole("dialog", { name: "New issue" });
  await dialog.getByLabel("Issue title", { exact: true }).fill("Keep my link");
  await page.keyboard.press("ControlOrMeta+Enter");
  await expect(dialog).toBeHidden();

  await page.goto(`/${urlKey}/settings/teams/ENG/general`);
  const key = page.getByLabel("Identifier");
  await key.fill("plat");
  await key.press("Enter");
  await expect(page.getByText(/Issues are numbered PLAT-123/)).toBeVisible();
  await expect(page.getByText(/old links keep working \(ENG\)/)).toBeVisible();
  await expect(page).toHaveURL(new RegExp(`/${urlKey}/settings/teams/PLAT/general$`));

  await page.goto(`/${urlKey}/issue/ENG-1`);
  await expect(page.getByText("PLAT-1").first()).toBeVisible();
  await expect(page.getByText("Keep my link").first()).toBeVisible();

  await page.goto(`/${urlKey}/team/ENG/all`);
  await expect(page.getByText("Keep my link")).toBeVisible();
});

test("join and leave: a member joins an open team, then leaves it from the sidebar", async ({
  browser,
}) => {
  const id = unique();
  const { owner, mate, urlKey } = await ownerAndMate(browser, id);
  await owner.goto(`/${urlKey}/settings/new-team`);
  await owner.getByLabel("Icon & Name").fill("Design Ops");
  await owner.getByLabel("Identifier").fill("DSN");
  await owner.getByRole("button", { name: "Create team" }).click();
  await expect(owner).toHaveURL(new RegExp(`/${urlKey}/settings/teams/DSN$`));

  // Not on the team: it stays out of the sidebar, and its page offers to join.
  const sidebarTeam = mate.getByRole("button", { name: "Design Ops team", exact: true });
  await mate.goto(`/${urlKey}/team/DSN/all`);
  await expect(mate.getByRole("button", { name: "Join team" })).toBeVisible();
  await expect(sidebarTeam).toHaveCount(0);

  await mate.goto(`/${urlKey}/settings/join-team`);
  await mate.getByRole("button", { name: "Join Design Ops" }).click();
  await expect(mate.getByText("You're on every team you can join.")).toBeVisible();
  await mate.getByRole("button", { name: "Back to app" }).click();
  await expect(sidebarTeam).toBeVisible();

  await sidebarTeam.hover();
  await mate.getByRole("button", { name: "Team options for Design Ops" }).click();
  await mate.getByRole("menuitem", { name: "Leave team…" }).click();
  await mate.getByRole("dialog").getByRole("button", { name: "Leave team" }).click();
  await expect(sidebarTeam).toHaveCount(0);

  // The last owner can't walk away from a team.
  await owner.goto(`/${urlKey}/team/DSN/all`);
  const ownerTeam = owner.getByRole("button", { name: "Design Ops team", exact: true });
  await ownerTeam.hover();
  await owner.getByRole("button", { name: "Team options for Design Ops" }).click();
  await owner.getByRole("menuitem", { name: "Leave team…" }).click();
  await owner.getByRole("dialog").getByRole("button", { name: "Leave team" }).click();
  await expect(owner.getByText("Make someone else an owner before leaving")).toBeVisible();
  await expect(ownerTeam).toBeVisible();
});

test("team creation: admins limit it to themselves and members lose the option", async ({
  browser,
}) => {
  const id = unique();
  const { owner, mate, urlKey } = await ownerAndMate(browser, id);
  await mate.goto(`/${urlKey}/settings/join-team`);
  await expect(
    mate.getByRole("heading", { level: 1, name: "Join or create a team" }),
  ).toBeVisible();

  await owner.goto(`/${urlKey}/settings/security`);
  await owner.getByRole("combobox", { name: "Who can create teams" }).click();
  await owner.getByRole("option", { name: "Only admins" }).click();
  await expect(owner.getByText("Security settings saved")).toBeVisible();

  await mate.reload();
  await expect(mate.getByRole("heading", { level: 1, name: "Join a team" })).toBeVisible();
  await expect(mate.getByRole("link", { name: "Create a team" })).toHaveCount(0);
  await mate.goto(`/${urlKey}/settings/new-team`);
  await expect(
    mate.getByText("Only workspace admins can create teams in this workspace."),
  ).toBeVisible();
});

test("admin teams: owners column, and an admin adds themselves to a team", async ({ browser }) => {
  const id = unique();
  const { owner, mate, urlKey } = await ownerAndMate(browser, id);
  await mate.goto(`/${urlKey}/settings/new-team`);
  await mate.getByLabel("Icon & Name").fill("Mobile");
  await mate.getByLabel("Identifier").fill("MOB");
  await mate.getByRole("button", { name: "Create team" }).click();
  await expect(mate).toHaveURL(new RegExp(`/${urlKey}/settings/teams/MOB$`));

  await owner.setViewportSize({ width: 1400, height: 900 });
  await owner.goto(`/${urlKey}/settings/teams`);
  const row = owner.getByRole("row", { name: /Mobile/ });
  await expect(row.getByRole("cell", { name: "Mia Mate" })).toBeVisible();
  await row.getByRole("button", { name: "Options for Mobile" }).click();
  await owner.getByRole("menuitem", { name: "Add me to the team" }).click();
  await owner.getByRole("dialog").getByRole("button", { name: "Add me" }).click();
  await expect(owner.getByText("You joined Mobile")).toBeVisible();
  await row.getByRole("button", { name: "Options for Mobile" }).click();
  await expect(owner.getByRole("menuitem", { name: "Add me to the team" })).toHaveCount(0);
  await owner.keyboard.press("Escape");
  await owner.getByRole("button", { name: "Back to app" }).first().click();
  await expect(owner.getByRole("button", { name: "Mobile team", exact: true })).toBeVisible();
});

test("visibility: making a team private takes it away from non-members live", async ({
  browser,
}) => {
  const id = unique();
  const { owner, mate, urlKey } = await ownerAndMate(browser, id);
  await owner.goto(`/${urlKey}/settings/new-team`);
  await owner.getByLabel("Icon & Name").fill("Secret Ops");
  await owner.getByLabel("Identifier").fill("SOP");
  await owner.getByRole("button", { name: "Create team" }).click();
  await expect(owner).toHaveURL(new RegExp(`/${urlKey}/settings/teams/SOP$`));

  await mate.goto(`/${urlKey}/team/SOP/all`);
  await expect(mate.getByRole("button", { name: "Join team" })).toBeVisible();

  await owner.getByRole("link", { name: "Access and permissions: Public" }).click();
  await owner.getByRole("button", { name: "Make private" }).click();
  await owner.getByRole("dialog").getByRole("button", { name: "Make private" }).click();
  await expect(owner.getByText("Private team", { exact: true })).toBeVisible();
  await expect(mate.getByText("Team not found")).toBeVisible();

  await owner.getByRole("button", { name: "Make public" }).click();
  await owner.getByRole("dialog").getByRole("button", { name: "Make public" }).click();
  // Back for everyone, but still invite-only until an owner opens it again.
  await expect(mate.getByRole("button", { name: "Secret Ops notifications" })).toBeVisible();
  await expect(mate.getByRole("button", { name: "Join team" })).toHaveCount(0);
});

test("sidebar: your own team order, and teams you open show under Exploring", async ({
  browser,
}) => {
  const id = unique();
  const { owner, mate, urlKey } = await ownerAndMate(browser, id);
  await owner.goto(`/${urlKey}/settings/new-team`);
  await owner.getByLabel("Icon & Name").fill("Alpha Ops");
  await owner.getByLabel("Identifier").fill("ALP");
  await owner.getByRole("button", { name: "Create team" }).click();
  await expect(owner).toHaveURL(new RegExp(`/${urlKey}/settings/teams/ALP$`));

  await owner.goto(`/${urlKey}/my-issues`);
  const yourTeams = owner.getByRole("list", { name: "Your teams" });
  const names = () =>
    yourTeams
      .getByRole("button", { name: / team$/ })
      .evaluateAll((els) => els.map((e) => e.getAttribute("aria-label")));
  await expect.poll(names).toEqual(["Alpha Ops team", "Engineering team"]);
  await owner.getByRole("button", { name: "Engineering team", exact: true }).hover();
  await owner.getByRole("button", { name: "Team options for Engineering" }).click();
  await owner.getByRole("menuitem", { name: "Move up" }).click();
  await expect.poll(names).toEqual(["Engineering team", "Alpha Ops team"]);
  // Saved to the account (the save is debounced), so it survives a reload.
  await owner.waitForTimeout(800);
  await owner.reload();
  await expect.poll(names).toEqual(["Engineering team", "Alpha Ops team"]);

  await mate.goto(`/${urlKey}/team/ALP/all`);
  const exploring = mate.getByRole("button", { name: "Exploring", exact: true });
  await expect(exploring).toBeVisible();
  await mate.getByRole("button", { name: "Join Alpha Ops" }).click();
  await expect(exploring).toHaveCount(0);
  await expect(mate.getByRole("button", { name: "Alpha Ops team", exact: true })).toBeVisible();
});

test("team shortcuts: G A, G B, G C go to the current team's pages; O T opens a team", async ({
  page,
}) => {
  const id = unique();
  const urlKey = await onboardOwner(page, id);
  await page.getByRole("button", { name: "Skip for now" }).click();
  await expect(page.getByText("No issues yet")).toBeVisible();
  const keys = async (a: string, b: string) => {
    await page.locator("h1").first().click();
    await page.keyboard.press(a);
    await page.keyboard.press(b);
  };
  await keys("g", "a");
  await expect(page).toHaveURL(new RegExp(`/${urlKey}/team/ENG/active$`));
  await keys("g", "b");
  await expect(page).toHaveURL(new RegExp(`/${urlKey}/team/ENG/backlog$`));
  await keys("g", "c");
  await expect(page).toHaveURL(new RegExp(`/${urlKey}/team/ENG/cycles$`));

  await page.goto(`/${urlKey}/my-issues`);
  await keys("o", "t");
  const picker = page.getByRole("dialog", { name: "Open team" });
  await picker.getByRole("combobox", { name: "Search teams" }).fill("eng");
  await page.keyboard.press("Enter");
  await expect(page).toHaveURL(new RegExp(`/${urlKey}/team/ENG/all$`));
});

test("create team: icon from the set, private access, time zone, settings copied", async ({
  page,
}) => {
  const id = unique();
  const urlKey = await onboardOwner(page, id);
  await page.goto(`/${urlKey}/settings/new-team`);
  await page.getByLabel("Icon & Name").fill("Platform Ops");
  await page.getByLabel("Identifier").fill("PLO");
  await page.getByRole("button", { name: "Team icon" }).click();
  await page.getByRole("button", { name: "rocket" }).click();
  await page.getByRole("combobox", { name: "Team access" }).click();
  await page.getByRole("option", { name: /Private/ }).click();
  await page.getByRole("combobox", { name: "Timezone" }).click();
  await page.getByRole("option", { name: /Asia\/Tashkent/ }).click();
  await page.getByRole("combobox", { name: "Copy from team" }).click();
  await page.getByRole("option", { name: /Engineering/ }).click();
  await page.getByRole("button", { name: "Create team" }).click();
  await expect(page).toHaveURL(new RegExp(`/${urlKey}/settings/teams/PLO$`));

  await expect(page.getByRole("link", { name: "Access and permissions: Private" })).toBeVisible();
  await page
    .getByRole("region", { name: "Team setup" })
    .getByRole("link", { name: "General", exact: true })
    .click();
  await expect(page.getByRole("combobox", { name: /Time zone/i })).toContainText("Tashkent");
  await page
    .getByRole("navigation", { name: "Team settings" })
    .getByRole("link", { name: "Access" })
    .click();
  await expect(page.getByText("Private team", { exact: true })).toBeVisible();
  // Engineering's statuses came along (the command test checks the copy in detail).
  await page
    .getByRole("navigation", { name: "Team settings" })
    .getByRole("link", { name: "Workflow" })
    .click();
  await expect(page.getByRole("button", { name: "Delete In Review" })).toBeVisible();
});
