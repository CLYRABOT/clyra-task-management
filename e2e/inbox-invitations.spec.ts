import { expect, type Page, test } from "@playwright/test";
import { completeProfile, latestEmail, linkIn, onboardOwner, PASSWORD, unique } from "./helpers.ts";

async function newWorkspace(owner: Page, name: string, urlKey: string, invitee: string) {
  const ws = await owner.request.post("/api/v1/workspaces", {
    data: { name, urlKey, logoUrl: null },
  });
  const { workspace } = (await ws.json()) as { workspace: { id: string } };
  const res = await owner.request.post(`/api/v1/workspaces/${workspace.id}/invitations`, {
    data: { invites: [{ email: invitee, role: "member" }] },
  });
  expect(res.status()).toBe(201);
}

test("an invitation to another workspace arrives in the inbox: decline one, join one", async ({
  browser,
}) => {
  const id = unique();
  const invitee = `inboxinvite.${id}@example.com`;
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
  await completeProfile(mate, "Mate", "Lastname");
  await expect(mate).toHaveURL(new RegExp(`/${urlKey}/team/ENG/all$`));

  await newWorkspace(owner, `No ${id}`, `no-${id}`, invitee);
  await newWorkspace(owner, `Yes ${id}`, `yes-${id}`, invitee);
  await mate.goto(`/${urlKey}/inbox`);
  const invitations = mate.getByRole("list", { name: "Invitations" }).getByRole("listitem");
  await expect(invitations).toHaveCount(2);

  await invitations
    .filter({ hasText: `Olly Owner invited you to join No ${id}` })
    .getByRole("button", { name: "Decline" })
    .click();
  await expect(invitations).toHaveCount(1);
  await invitations.getByRole("button", { name: "Join" }).click();
  await expect(mate).toHaveURL(new RegExp(`/yes-${id}(/|$)`));
  await expect(mate.getByRole("button", { name: `Workspace: Yes ${id}` })).toBeVisible();
});
