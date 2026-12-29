import { describe, expect, it } from "vitest";
import { createMailer, memoryMailer } from "../../../mailer/index.ts";
import { invitationEmail, resetPasswordEmail } from "../../index.ts";

describe("templates", () => {
  it("escapes user-controlled values in HTML", () => {
    const e = invitationEmail({
      to: "a@b.co",
      url: "https://x.test/invite/t",
      inviterName: "<script>alert(1)</script>",
      workspaceName: 'Acme "Inc"',
    });
    expect(e.html).not.toContain("<script>");
    expect(e.html).toContain("&lt;script&gt;");
    expect(e.html).toContain("Acme &quot;Inc&quot;");
    expect(e.text).toContain("https://x.test/invite/t");
  });

  it("includes the link in both parts", () => {
    const e = resetPasswordEmail("a@b.co", "https://x.test/r?token=abc&x=1");
    expect(e.text).toContain("https://x.test/r?token=abc&x=1");
    expect(e.html).toContain("https://x.test/r?token=abc&amp;x=1");
  });
});

describe("mailer", () => {
  it("logs instead of sending without SMTP", async () => {
    const lines: object[] = [];
    const m = createMailer({ from: "x@y", log: { info: (o) => lines.push(o), error: () => {} } });
    await m.send(resetPasswordEmail("a@b.co", "https://x.test"));
    expect(lines).toHaveLength(1);
  });

  it("memory mailer collects", async () => {
    const m = memoryMailer();
    await m.send(resetPasswordEmail("a@b.co", "https://x.test"));
    expect(m.sent[0]?.to).toBe("a@b.co");
  });
});
