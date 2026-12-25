import { expect, test } from "@playwright/test";
import { onboardOwner, unique } from "./helpers.ts";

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
  await page.getByRole("menuitem", { name: "Version history" }).click();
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
