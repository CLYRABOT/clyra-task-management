import { describe, expect, it } from "vitest";
import { createMailer, memoryMailer } from "../../../mailer/index.ts";
import { invitationEmail, resetPasswordEmail } from "../../index.ts";

describe("Invitation emails", () => {
  // Given an inviter and workspace whose names someone chose to look like markup
  const invite = invitationEmail({
    to: "a@b.co",
    url: "https://x.test/invite/t",
    inviterName: "<script>alert(1)</script>",
    workspaceName: 'Acme "Inc"',
  });

  it("shows a name containing markup as text, never as HTML", () => {
    expect(invite.html).not.toContain("<script>");
    expect(invite.html).toContain("&lt;script&gt;");
  });

  it("escapes quotes in the workspace name", () => {
    expect(invite.html).toContain("Acme &quot;Inc&quot;");
  });

  it("puts the invitation link in the plain-text part", () => {
    expect(invite.text).toContain("https://x.test/invite/t");
  });
});

describe("Password reset emails", () => {
  const reset = resetPasswordEmail("a@b.co", "https://x.test/r?token=abc&x=1");

  it("puts the reset link in the plain-text part as is", () => {
    expect(reset.text).toContain("https://x.test/r?token=abc&x=1");
  });

  it("puts the reset link in the HTML part, escaped so it still works", () => {
    expect(reset.html).toContain("https://x.test/r?token=abc&amp;x=1");
  });
});

describe("Sending email", () => {
  it("logs an email instead of sending it when no SMTP server is set up", async () => {
    const logged: object[] = [];
    const mailer = createMailer({
      from: "x@y",
      log: { info: (o) => logged.push(o), error: () => {} },
    });
    await mailer.send(resetPasswordEmail("a@b.co", "https://x.test"));
    expect(logged).toHaveLength(1);
  });

  it("keeps sent emails in memory for tests to read", async () => {
    const mailer = memoryMailer();
    await mailer.send(resetPasswordEmail("a@b.co", "https://x.test"));
    expect(mailer.sent[0]?.to).toBe("a@b.co");
  });
});
