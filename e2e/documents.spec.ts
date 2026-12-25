import { readFile } from "node:fs/promises";
import { type Browser, expect, type Page, test } from "@playwright/test";
import { completeProfile, latestEmail, linkIn, onboardOwner, PASSWORD, unique } from "./helpers.ts";

test("documents: create, rename, add a page, pin, delete and restore", async ({ page }) => {
  const id = unique();
  const urlKey = await onboardOwner(page, id);
  await page.getByRole("button", { name: "Skip for now" }).click();

  const nav = page.getByRole("navigation", { name: "Main" });
  await nav.getByRole("link", { name: "Documents" }).click();
  await expect(page.getByRole("heading", { level: 1, name: "Documents" })).toBeVisible();
  await page.getByRole("link", { name: "My documents" }).click();
  await expect(page.getByText("No documents yet")).toBeVisible();

  // A new document opens on its own page; the title saves on Enter.
  await page.getByRole("button", { name: "New document" }).first().click();
  const title = page.getByRole("textbox", { name: "Document title" });
  await title.fill("Launch plan");
  await title.press("Enter");
  await expect(page.getByRole("navigation", { name: "Breadcrumbs" })).toContainText("Launch plan");

  // Starred, it shows in the sidebar's Favorites.
  await page.getByRole("button", { name: "Add to favorites" }).click();
  await expect(nav.getByRole("list", { name: "Favorites" })).toContainText("Launch plan");

  // A sub-page shows under its parent and in the breadcrumbs.
  await page.getByRole("button", { name: "Add page" }).click();
  await title.fill("Checklist");
  await title.press("Enter");
  const crumbs = page.getByRole("navigation", { name: "Breadcrumbs" });
  await expect(crumbs.getByRole("link", { name: "Launch plan" })).toBeVisible();
  await crumbs.getByRole("link", { name: "Launch plan" }).click();
  await expect(page.getByRole("list", { name: "Pages" })).toContainText("Checklist");

  // Pin it, then find it first on My documents with its page folded under it.
  await page.getByRole("button", { name: "Document actions" }).click();
  await page.getByRole("menuitem", { name: "Pin to your Documents page" }).click();
  await page.goto(`/${urlKey}/documents?tab=mine`);
  await expect(page.getByRole("region", { name: "Pinned documents" })).toContainText("Launch plan");
  const list = page.getByRole("list", { name: "Documents" });
  await list.getByRole("button", { name: "Expand Launch plan" }).click();
  await expect(list).toContainText("Checklist");

  // Delete the tree, then bring it back from Recently deleted.
  await list.getByRole("link", { name: /Launch plan/ }).click();
  await page.getByRole("button", { name: "Document actions" }).click();
  await page.getByRole("menuitem", { name: "Delete" }).click();
  await expect(page.getByRole("heading", { level: 1, name: "Documents" })).toBeVisible();
  await page.getByRole("button", { name: "Documents options" }).click();
  await page.getByRole("menuitem", { name: "View recently deleted documents" }).click();
  await page.getByRole("button", { name: "Restore Launch plan" }).click();
  await page.keyboard.press("Escape");
  await page.getByRole("link", { name: "My documents" }).click();
  await expect(page.getByRole("list", { name: "Documents" })).toContainText("Launch plan");
});

test("documents: share popover sets link access and moves the document", async ({ page }) => {
  const id = unique();
  await onboardOwner(page, id);
  await page.getByRole("button", { name: "Skip for now" }).click();
  const nav = page.getByRole("navigation", { name: "Main" });
  await nav.getByRole("link", { name: "Documents" }).click();
  await page.getByRole("button", { name: "New document" }).first().click();
  const title = page.getByRole("textbox", { name: "Document title" });
  await title.fill("Shared spec");
  await title.press("Enter");

  await page.getByRole("button", { name: "Share" }).click();
  await expect(page.getByRole("list", { name: "People with access" })).toContainText("Owner");
  await page.getByRole("combobox", { name: "General access" }).click();
  await page.getByRole("option", { name: "Can view" }).click();
  await expect(page.getByRole("combobox", { name: "General access" })).toHaveText(/Can view/);

  // Moving it to the workspace asks first and says who gains access.
  await page.getByRole("combobox", { name: "Document location" }).click();
  await page.getByRole("option").nth(1).click();
  await expect(page.getByRole("dialog")).toContainText("Gains access");
  await page.getByRole("button", { name: "Move" }).click();
  await expect(page.getByRole("navigation", { name: "Breadcrumbs" })).toContainText("Workspace");
});

test("documents: the creator is subscribed and can unsubscribe from the bell", async ({ page }) => {
  const id = unique();
  await onboardOwner(page, id);
  await page.getByRole("button", { name: "Skip for now" }).click();
  const nav = page.getByRole("navigation", { name: "Main" });
  await nav.getByRole("link", { name: "Documents" }).click();
  await page.getByRole("button", { name: "New document" }).first().click();
  const title = page.getByRole("textbox", { name: "Document title" });
  await title.fill("Followed spec");
  await title.press("Enter");

  await page.getByRole("button", { name: "Subscribed: change subscribers" }).click();
  const me = page.getByRole("menuitemcheckbox", { name: "You" });
  await expect(me).toHaveAttribute("aria-checked", "true");
  await me.click();
  await expect(me).toHaveAttribute("aria-checked", "false");
  await page.keyboard.press("Escape");
  await expect(page.getByRole("button", { name: "Subscribe" })).toBeVisible();
});

test("documents: the d prefix searches documents", async ({ page }) => {
  const id = unique();
  await onboardOwner(page, id);
  await page.getByRole("button", { name: "Skip for now" }).click();
  const nav = page.getByRole("navigation", { name: "Main" });
  await nav.getByRole("link", { name: "Documents" }).click();
  await page.getByRole("button", { name: "New document" }).first().click();
  const title = page.getByRole("textbox", { name: "Document title" });
  await title.fill("Quarterly zebra plan");
  await title.press("Enter");

  await page.goto(page.url().replace(/\/document\/.*$/, "/search"));
  await page
    .getByRole("textbox", { name: "Search issues, projects and documents" })
    .fill("d zebra");
  await expect(page.getByRole("tab", { name: "Documents" })).toHaveAttribute(
    "aria-selected",
    "true",
  );
  await page
    .getByRole("list", { name: "Document results" })
    .getByRole("link", { name: /zebra/ })
    .click();
  await expect(page.getByRole("textbox", { name: "Document title" })).toHaveValue(
    "Quarterly zebra plan",
  );
});

test("documents: a team's Documents tab creates a document in that team", async ({ page }) => {
  const id = unique();
  const urlKey = await onboardOwner(page, id);
  await page.getByRole("button", { name: "Skip for now" }).click();
  await page.goto(`/${urlKey}/team/ENG?tab=documents`);
  await page.getByRole("button", { name: "New document here" }).click();
  const title = page.getByRole("textbox", { name: "Document title" });
  await title.fill("Team runbook");
  await title.press("Enter");
  await page.goBack();
  await expect(page.getByRole("list", { name: "Documents" })).toContainText("Team runbook");
});

test("documents: an inline comment on selected text shows in the comments", async ({ page }) => {
  const id = unique();
  await onboardOwner(page, id);
  await page.getByRole("button", { name: "Skip for now" }).click();
  const nav = page.getByRole("navigation", { name: "Main" });
  await nav.getByRole("link", { name: "Documents" }).click();
  await page.getByRole("button", { name: "New document" }).first().click();
  const title = page.getByRole("textbox", { name: "Document title" });
  await title.fill("Reviewed spec");
  await title.press("Enter");

  const body = page.getByRole("textbox", { name: "Document body" });
  await body.click();
  await page.keyboard.type("Ship it on Friday");
  await page.keyboard.press("Shift+Home");
  await page.keyboard.press("Control+Alt+m");
  const comments = page.getByRole("region", { name: "Comments" });
  await comments.getByRole("textbox", { name: "Leave a comment" }).fill("Which Friday?");
  await comments.getByRole("button", { name: "Comment", exact: true }).click();
  await expect(comments.getByRole("article", { name: /Comment by/ })).toContainText(
    "Which Friday?",
  );
  await expect(body.locator("[data-comment-thread]")).toHaveText("Ship it on Friday");
});

test("documents: a workspace template is offered on a team's Documents tab", async ({ page }) => {
  const id = unique();
  const urlKey = await onboardOwner(page, id);
  await page.getByRole("button", { name: "Skip for now" }).click();
  await page.goto(`/${urlKey}/settings/document-templates`);
  await page.getByRole("button", { name: "New template" }).click();
  await page.getByRole("textbox", { name: "Template name" }).fill("Decision record");
  await page.getByRole("textbox", { name: "Template body" }).click();
  await page.keyboard.type("Context and decision");
  await page.getByRole("button", { name: "Create template" }).click();
  await expect(page.getByRole("list", { name: "Templates" })).toContainText("Decision record");

  await page.goto(`/${urlKey}/team/ENG?tab=documents`);
  await page.getByRole("button", { name: "New document here" }).click();
  await page.getByRole("menuitem", { name: "Decision record" }).click();
  await expect(page.getByRole("textbox", { name: "Document body" })).toContainText(
    "Context and decision",
  );
});

test("documents: version history opens from the actions menu", async ({ page }) => {
  const id = unique();
  await onboardOwner(page, id);
  await page.getByRole("button", { name: "Skip for now" }).click();
  await page
    .getByRole("navigation", { name: "Main" })
    .getByRole("link", { name: "Documents" })
    .click();
  await page.getByRole("button", { name: "New document" }).first().click();
  const title = page.getByRole("textbox", { name: "Document title" });
  await title.fill("Versioned");
  await title.press("Enter");

  // Versions are taken by the worker after minutes of quiet; a new document has none yet.
  await page.getByRole("button", { name: "Document actions" }).click();
  await page.getByRole("menuitem", { name: "Show document history" }).click();
  const dialog = page.getByRole("dialog", { name: "Version history" });
  await expect(dialog).toContainText("No versions yet");
  await expect(dialog.getByRole("switch", { name: "Highlight changes" })).toBeChecked();
  await expect(dialog.getByRole("button", { name: "Restore this version" })).toBeDisabled();
  await page.keyboard.press("Escape");
  await expect(dialog).toBeHidden();
});

test("documents: show author names colours your text and lists you", async ({ page }) => {
  const id = unique();
  await onboardOwner(page, id);
  await page.getByRole("button", { name: "Skip for now" }).click();
  await page
    .getByRole("navigation", { name: "Main" })
    .getByRole("link", { name: "Documents" })
    .click();
  await page.getByRole("button", { name: "New document" }).first().click();
  const title = page.getByRole("textbox", { name: "Document title" });
  await title.fill("Authored");
  await title.press("Enter");
  await page.getByRole("textbox", { name: "Document body" }).click();
  await page.keyboard.type("Written by me");

  await page.getByRole("button", { name: "Document actions" }).click();
  await page.getByRole("menuitem", { name: "Show author names" }).click();
  await expect(page.getByRole("list", { name: "Authors" })).toBeVisible();
  await expect(page.locator(".rich-text .author-text").first()).toContainText("Written");

  // Remembered: still on after a reload, and the menu offers to hide it.
  await page.reload();
  await expect(page.getByRole("list", { name: "Authors" })).toBeVisible();
  await page.getByRole("button", { name: "Document actions" }).click();
  await page.getByRole("menuitem", { name: "Hide author names" }).click();
  await expect(page.getByRole("list", { name: "Authors" })).toBeHidden();
});

test("documents: admins set who can publish in Settings → Document sharing", async ({ page }) => {
  const id = unique();
  const urlKey = await onboardOwner(page, id);
  await page.getByRole("button", { name: "Skip for now" }).click();
  await page.goto(`/${urlKey}/settings/document-sharing`);
  await expect(page.getByRole("heading", { name: "Document sharing" })).toBeVisible();
  await expect(page.getByText("No documents are public.")).toBeVisible();

  const workspaceDocs = page.getByRole("combobox", { name: "Workspace documents" });
  await expect(workspaceDocs).toHaveText("Only admins");
  await workspaceDocs.click();
  await page.getByRole("option", { name: "Nobody" }).click();
  await expect(page.getByText("Document sharing settings saved")).toBeVisible();
  await page.reload();
  await expect(page.getByRole("combobox", { name: "Workspace documents" })).toHaveText("Nobody");
});

test("documents: a published document opens for visitors without signing in", async ({
  page,
  browser,
}) => {
  const id = unique();
  await onboardOwner(page, id);
  await page.getByRole("button", { name: "Skip for now" }).click();
  await page
    .getByRole("navigation", { name: "Main" })
    .getByRole("link", { name: "Documents" })
    .click();
  await page.getByRole("link", { name: "Workspace" }).click();
  await page.getByRole("button", { name: "New document" }).first().click();
  const title = page.getByRole("textbox", { name: "Document title" });
  await title.fill("Public handbook");
  await title.press("Enter");
  await page.getByRole("textbox", { name: "Document body" }).click();
  await page.keyboard.type("Welcome, visitor");

  await page.getByRole("button", { name: "Share" }).click();
  await page.getByRole("combobox", { name: "Public access" }).click();
  await page.getByRole("option", { name: "Can view" }).click();
  await page
    .getByRole("dialog", { name: "Publish to the web?" })
    .getByRole("button", { name: "Publish" })
    .click();
  await expect(page.getByText("Published. Copy the link to share it.")).toBeVisible();
  const url = page.url();

  // A visitor with no session sees the page read-only, with a way to sign in and nothing else.
  const visitor = await browser.newContext();
  const anon = await visitor.newPage();
  await anon.goto(url);
  await expect(anon.getByRole("heading", { level: 1, name: "Public handbook" })).toBeVisible();
  await expect(anon.getByRole("document", { name: "Document body" })).toContainText(
    "Welcome, visitor",
  );
  await expect(anon.getByRole("link", { name: "Sign in" })).toBeVisible();
  await expect(anon.locator('meta[name="robots"]')).toHaveAttribute("content", /noindex/);

  // Stopping publishing makes the same link a dead end.
  await page.getByRole("combobox", { name: "Public access" }).click();
  await page.getByRole("option", { name: "No access" }).click();
  await anon.reload();
  await expect(anon.getByText(/isn't public/)).toBeVisible();
  await visitor.close();
});

test("documents: a team can turn off sharing its documents by link", async ({ page }) => {
  const id = unique();
  const urlKey = await onboardOwner(page, id);
  await page.getByRole("button", { name: "Skip for now" }).click();
  await page.goto(`/${urlKey}/settings/teams/ENG/access`);
  const sharing = page.getByRole("combobox", { name: "Share documents by link" });
  await expect(sharing).toHaveText("Allowed");
  await sharing.click();
  await page.getByRole("option", { name: "Turned off" }).click();
  await expect(page.getByRole("combobox", { name: "Share documents by link" })).toHaveText(
    "Turned off",
  );
  await expect(
    page.getByRole("combobox", { name: "Who can share workspace links" }),
  ).toBeDisabled();
});

test("documents: import Markdown into My documents and download it back", async ({ page }) => {
  const id = unique();
  await onboardOwner(page, id);
  await page.getByRole("button", { name: "Skip for now" }).click();
  await page
    .getByRole("navigation", { name: "Main" })
    .getByRole("link", { name: "Documents" })
    .click();

  // Two loose files become two pages; a zip would keep its folder nesting.
  await page.getByLabel("Import Markdown files").setInputFiles([
    { name: "Guide.md", mimeType: "text/markdown", buffer: Buffer.from("# Guide\n\nStart here.") },
    { name: "Setup.md", mimeType: "text/markdown", buffer: Buffer.from("# Setup\n\nInstall it.") },
  ]);
  await expect(page.getByText(/Imported 2 pages to My documents/)).toBeVisible();
  await expect(page.getByRole("link", { name: "My documents" })).toHaveAttribute(
    "aria-current",
    "page",
  );
  await page.getByRole("link", { name: "Guide" }).first().click();
  await expect(page.getByText("Start here.")).toBeVisible();

  await page.getByRole("button", { name: "Document actions" }).click();
  await page.getByRole("menuitem", { name: "Download" }).hover();
  const downloading = page.waitForEvent("download");
  await page.getByRole("menuitem", { name: "Markdown", exact: true }).click();
  const file = await downloading;
  expect(file.suggestedFilename()).toBe("Guide.md");
});

/** Signs up an invitee from their email and finishes onboarding, in a fresh browser context. */
async function join(browser: Browser, email: string, workspace: string, first: string) {
  const link = linkIn(await latestEmail(email, "invited you"), /http\S+\/invite\/[A-Za-z0-9_-]+/);
  const page = await (await browser.newContext()).newPage();
  await page.goto(link);
  await page.getByRole("link", { name: "Create account and join" }).click();
  await page.getByLabel("Password", { exact: true }).fill(PASSWORD);
  await page.getByRole("button", { name: "Create account" }).click();
  await page.getByRole("button", { name: `Join ${workspace}` }).click();
  await completeProfile(page, first, "Lastname");
  return page;
}

async function newDocument(page: Page, urlKey: string, name: string, tab = "mine") {
  await page.goto(`/${urlKey}/documents?tab=${tab}`);
  await page.getByRole("button", { name: "New document" }).first().click();
  const title = page.getByRole("textbox", { name: "Document title" });
  await title.fill(name);
  await title.press("Enter");
  await expect(page.getByRole("navigation", { name: "Breadcrumbs" })).toContainText(name);
  return page.url();
}

const NO_ACCESS = /don't have access|isn't public/;

test("documents: pages nest five levels deep and the sixth is refused", async ({ page }) => {
  const id = unique();
  const urlKey = await onboardOwner(page, id);
  await page.getByRole("button", { name: "Skip for now" }).click();
  await newDocument(page, urlKey, "Level 1");
  const title = page.getByRole("textbox", { name: "Document title" });
  for (const level of [2, 3, 4, 5]) {
    await page.getByRole("button", { name: "Add page" }).click();
    await title.fill(`Level ${level}`);
    await title.press("Enter");
    await expect(page.getByRole("navigation", { name: "Breadcrumbs" })).toContainText(
      `Level ${level}`,
    );
  }
  await page.getByRole("button", { name: "Add page" }).click();
  await expect(page.getByText("Documents nest at most 5 levels deep")).toBeVisible();
  await expect(title).toHaveValue("Level 5");
});

test("documents: sharing, link access, guests and moving between containers", async ({
  browser,
}) => {
  const id = unique();
  const mateEmail = `docmate.${id}@example.com`;
  const guestEmail = `docguest.${id}@example.com`;
  const owner = await (await browser.newContext()).newPage();
  const urlKey = await onboardOwner(owner, id);
  await owner.getByLabel("Email 1").fill(mateEmail);
  await owner.getByLabel("Email 2").fill(guestEmail);
  await owner.getByRole("combobox", { name: "Role 2" }).click();
  await owner.getByRole("option", { name: /Guest/ }).click();
  await owner.getByRole("button", { name: "Send invites" }).click();
  await expect(owner.getByText("Invitation sent")).toBeVisible();
  const mate = await join(browser, mateEmail, `Team ${id}`, "Mate");
  const guest = await join(browser, guestEmail, `Team ${id}`, "Gus");

  // Shared by name: the teammate is told, and finds it under Shared with me.
  await newDocument(owner, urlKey, "Shared plan");
  await owner.getByRole("button", { name: "Share" }).click();
  await owner.getByRole("button", { name: "Add people…" }).click();
  await owner.getByRole("combobox", { name: "Search people" }).fill("Mate");
  await owner.getByRole("option", { name: /Mate Lastname/ }).click();
  await expect(owner.getByRole("list", { name: "People with access" })).toContainText(
    "Mate Lastname",
  );
  await owner.keyboard.press("Escape");
  const inbox = mate
    .getByRole("navigation", { name: "Main" })
    .getByRole("link", { name: /^Inbox/ });
  await expect(inbox).toContainText("1 unread", { timeout: 15_000 });
  await mate.goto(`/${urlKey}/documents?tab=shared`);
  await expect(mate.getByRole("list", { name: "Documents" })).toContainText("Shared plan");

  // Shared by link: a member opens it, a guest can't.
  const linked = await newDocument(owner, urlKey, "Linked notes");
  await owner.getByRole("button", { name: "Share" }).click();
  await owner.getByRole("combobox", { name: "General access" }).click();
  await owner.getByRole("option", { name: "Can view" }).click();
  await expect(owner.getByRole("combobox", { name: "General access" })).toHaveText(/Can view/);
  await owner.keyboard.press("Escape");
  await mate.goto(linked);
  await expect(mate.getByRole("navigation", { name: "Breadcrumbs" })).toContainText("Linked notes");
  await guest.goto(linked);
  await expect(guest.getByText(NO_ACCESS)).toBeVisible();

  // Moved into Engineering, the team sees it; moved back to private, the teammate loses it live.
  const teamDoc = await newDocument(owner, urlKey, "Team notes");
  await owner.getByRole("button", { name: "Share" }).click();
  await owner.getByRole("combobox", { name: "Document location" }).click();
  await owner.getByRole("option", { name: "Engineering" }).click();
  await owner.getByRole("button", { name: "Move" }).click();
  await expect(owner.getByRole("navigation", { name: "Breadcrumbs" })).toContainText("Engineering");
  await mate.goto(`/${urlKey}/team/ENG?tab=documents`);
  await expect(mate.getByRole("list", { name: "Documents" })).toContainText("Team notes");
  await mate.goto(teamDoc);
  await expect(mate.getByRole("navigation", { name: "Breadcrumbs" })).toContainText("Team notes");

  await owner.getByRole("button", { name: "Share" }).click();
  await owner.getByRole("combobox", { name: "Document location" }).click();
  await owner.getByRole("option", { name: "Private documents" }).click();
  await owner.getByRole("button", { name: "Move" }).click();
  await expect(mate.getByText(NO_ACCESS)).toBeVisible({ timeout: 15_000 });
});

test("documents: an inline comment reaches the subscribed author's inbox", async ({ browser }) => {
  const id = unique();
  const mateEmail = `doccomment.${id}@example.com`;
  const owner = await (await browser.newContext()).newPage();
  const urlKey = await onboardOwner(owner, id);
  await owner.getByLabel("Email 1").fill(mateEmail);
  await owner.getByRole("button", { name: "Send invites" }).click();
  await expect(owner.getByText("Invitation sent")).toBeVisible();
  const mate = await join(browser, mateEmail, `Team ${id}`, "Mate");

  // The teammate writes a workspace document, and so follows it.
  const url = await newDocument(mate, urlKey, "Release notes", "workspace");
  await mate.getByRole("textbox", { name: "Document body" }).click();
  await mate.keyboard.type("Ships on Friday");

  await owner.goto(url);
  const body = owner.getByRole("textbox", { name: "Document body" });
  await expect(body).toContainText("Ships on Friday");
  await body.click();
  await owner.keyboard.press("End");
  await owner.keyboard.press("Shift+Home");
  await owner.keyboard.press("Control+Alt+m");
  const comments = owner.getByRole("region", { name: "Comments" });
  await comments.getByRole("textbox", { name: "Leave a comment" }).fill("Which Friday?");
  await comments.getByRole("button", { name: "Comment", exact: true }).click();

  const inbox = mate
    .getByRole("navigation", { name: "Main" })
    .getByRole("link", { name: /^Inbox/ });
  await expect(inbox).toContainText("1 unread", { timeout: 15_000 });
  await inbox.click();
  await expect(
    mate.getByRole("listbox", { name: "Inbox" }).getByRole("option", { name: /Release notes/ }),
  ).toHaveAccessibleName(/Olly Owner commented/);
});

/** A zip with stored (uncompressed) entries: enough for the importer, without a zip library. */
function storedZip(files: Record<string, string>): Buffer {
  const crcTable = Array.from({ length: 256 }, (_, n) => {
    let c = n;
    for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
    return c >>> 0;
  });
  const crc32 = (buf: Buffer) => {
    let c = 0xffffffff;
    for (const b of buf) c = (crcTable[(c ^ b) & 0xff] ?? 0) ^ (c >>> 8);
    return (c ^ 0xffffffff) >>> 0;
  };
  const locals: Buffer[] = [];
  const centrals: Buffer[] = [];
  let offset = 0;
  for (const [path, text] of Object.entries(files)) {
    const name = Buffer.from(path, "utf8");
    const data = Buffer.from(text, "utf8");
    const crc = crc32(data);
    const local = Buffer.alloc(30);
    local.writeUInt32LE(0x04034b50, 0);
    local.writeUInt16LE(20, 4);
    local.writeUInt16LE(0x0800, 6);
    local.writeUInt16LE(0x21, 12);
    local.writeUInt32LE(crc, 14);
    local.writeUInt32LE(data.length, 18);
    local.writeUInt32LE(data.length, 22);
    local.writeUInt16LE(name.length, 26);
    const central = Buffer.alloc(46);
    central.writeUInt32LE(0x02014b50, 0);
    central.writeUInt16LE(20, 4);
    central.writeUInt16LE(20, 6);
    central.writeUInt16LE(0x0800, 8);
    central.writeUInt16LE(0x21, 14);
    central.writeUInt32LE(crc, 16);
    central.writeUInt32LE(data.length, 20);
    central.writeUInt32LE(data.length, 24);
    central.writeUInt16LE(name.length, 28);
    central.writeUInt32LE(offset, 42);
    locals.push(local, name, data);
    centrals.push(central, name);
    offset += local.length + name.length + data.length;
  }
  const directory = Buffer.concat(centrals);
  const end = Buffer.alloc(22);
  end.writeUInt32LE(0x06054b50, 0);
  end.writeUInt16LE(Object.keys(files).length, 8);
  end.writeUInt16LE(Object.keys(files).length, 10);
  end.writeUInt32LE(directory.length, 12);
  end.writeUInt32LE(offset, 16);
  return Buffer.concat([...locals, directory, end]);
}

test("documents: a zip imports as nested pages and downloads back as a zip", async ({ page }) => {
  const id = unique();
  const urlKey = await onboardOwner(page, id);
  await page.getByRole("button", { name: "Skip for now" }).click();
  await page.goto(`/${urlKey}/documents?tab=mine`);
  await page.getByLabel("Import Markdown files").setInputFiles({
    name: "handbook.zip",
    mimeType: "application/zip",
    buffer: storedZip({
      "Handbook.md": "# Handbook\n\nRead me first.",
      "Handbook/Onboarding.md": "# Onboarding\n\nDay one.",
    }),
  });
  await expect(page.getByText(/Imported 2 pages to My documents/)).toBeVisible();
  await page
    .getByRole("link", { name: /Handbook/ })
    .first()
    .click();
  await expect(page.getByRole("list", { name: "Pages" })).toContainText("Onboarding");

  await page.getByRole("button", { name: "Document actions" }).click();
  await page.getByRole("menuitem", { name: "Download" }).hover();
  const downloading = page.waitForEvent("download");
  await page.getByRole("menuitem", { name: "Markdown", exact: true }).click();
  const file = await downloading;
  expect(file.suggestedFilename()).toBe("Handbook.zip");
  // Entry names are stored uncompressed in a zip, so the layout shows in the raw bytes.
  const bytes = await readFile(await file.path());
  expect(bytes.includes(Buffer.from("Handbook/Onboarding.md"))).toBe(true);
});

test("documents: @ finds issues, and a pasted document link becomes a chip", async ({
  page,
  context,
}) => {
  const id = unique();
  const urlKey = await onboardOwner(page, id);
  await page.getByRole("button", { name: "Skip for now" }).click();
  await page.keyboard.press("c");
  const dialog = page.getByRole("dialog", { name: "New issue" });
  await dialog.getByLabel("Issue title", { exact: true }).fill("Mentionable bug");
  await page.keyboard.press("ControlOrMeta+Enter");
  await expect(dialog).toBeHidden();

  const target = await newDocument(page, urlKey, "Target page");
  await newDocument(page, urlKey, "Linking page");
  const body = page.getByRole("textbox", { name: "Document body" });
  await body.click();

  // The picker searches issues by identifier and inserts a live chip.
  await page.keyboard.type("@eng-1");
  const picker = page.getByRole("listbox", { name: "Mention someone or something" });
  await expect(picker).toContainText("Issues");
  await picker.getByRole("option", { name: /ENG-1.*Mentionable bug/ }).click();
  await expect(body.getByRole("link", { name: "ENG-1 Mentionable bug" })).toBeVisible();

  // A copied document link pastes as that document's chip, not a bare URL.
  await context.grantPermissions(["clipboard-read", "clipboard-write"]);
  await page.evaluate((url) => navigator.clipboard.writeText(url), target);
  await page.keyboard.press("ControlOrMeta+v");
  await expect(body.getByRole("link", { name: "Target page" })).toBeVisible();
  await body.getByRole("link", { name: "Target page" }).hover();
  await expect(page.getByText(/Last edited .* by Olly Owner/)).toBeVisible();
});
