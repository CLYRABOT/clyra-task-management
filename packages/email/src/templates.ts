import type { Email } from "./mailer.ts";

const esc = (s: string) =>
  s.replace(
    /[&<>"']/g,
    (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[c] as string,
  );

/**
 * Minimal, client-safe HTML: one column, inline styles, a single button.
 * Text parts are always included for plain-text clients and spam scoring.
 */
function layout(o: {
  preheader: string;
  heading: string;
  body: string;
  cta: string;
  url: string;
  footer: string;
}) {
  return `<!doctype html>
<html><head><meta charset="utf-8"><meta name="viewport" content="width=device-width"><title>${esc(o.heading)}</title></head>
<body style="margin:0;background:#f5f5f6;font-family:-apple-system,BlinkMacSystemFont,'Segoe UI',Inter,Roboto,sans-serif;color:#18181b">
<span style="display:none;max-height:0;overflow:hidden">${esc(o.preheader)}</span>
<table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="padding:40px 16px"><tr><td align="center">
<table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="max-width:480px;background:#ffffff;border:1px solid #e4e4e7;border-radius:12px">
<tr><td style="padding:32px 32px 8px;font-size:15px;font-weight:600">Clyra</td></tr>
<tr><td style="padding:8px 32px 0;font-size:20px;font-weight:600;line-height:1.3">${esc(o.heading)}</td></tr>
<tr><td style="padding:12px 32px 0;font-size:14px;line-height:1.6;color:#52525b">${o.body}</td></tr>
<tr><td style="padding:24px 32px"><a href="${esc(o.url)}" style="display:inline-block;background:#2563eb;color:#ffffff;text-decoration:none;font-size:14px;font-weight:500;padding:10px 18px;border-radius:8px">${esc(o.cta)}</a></td></tr>
<tr><td style="padding:0 32px 32px;font-size:12px;line-height:1.6;color:#71717a">${esc(o.footer)}<br>Button not working? Paste this link into your browser:<br><a href="${esc(o.url)}" style="color:#2563eb;word-break:break-all">${esc(o.url)}</a></td></tr>
</table></td></tr></table></body></html>`;
}

export function resetPasswordEmail(to: string, url: string): Email {
  return {
    to,
    subject: "Reset your Clyra password",
    html: layout({
      preheader: "Use this link to choose a new password.",
      heading: "Reset your password",
      body: "Someone asked to reset the password for this Clyra account. The link works once and expires in 1 hour.",
      cta: "Choose a new password",
      url,
      footer: "If you didn't ask for this, ignore this email. Your password won't change.",
    }),
    text: `Reset your Clyra password\n\nOpen this link to choose a new password (expires in 1 hour):\n${url}\n\nIf you didn't ask for this, ignore this email.`,
  };
}

/** Passwordless sign-in: one email with both a link and the code it carries (A3). */
export function signInCodeEmail(to: string, code: string, url: string): Email {
  return {
    to,
    subject: `Your Clyra sign-in code: ${code}`,
    html: layout({
      preheader: `Your sign-in code is ${code}. It expires in 10 minutes.`,
      heading: "Sign in to Clyra",
      body: `Click the button to sign in, or enter this code on the sign-in page:<br><span style="display:inline-block;margin-top:12px;font-size:24px;font-weight:600;letter-spacing:6px;color:#18181b">${esc(code)}</span><br>The link and code work once and expire in 10 minutes.`,
      cta: "Sign in to Clyra",
      url,
      footer:
        "If you didn't try to sign in, ignore this email. Nobody can sign in without the code.",
    }),
    text: `Sign in to Clyra

Your code: ${code}

Or open this link to sign in (expires in 10 minutes):
${url}

If you didn't try to sign in, ignore this email.`,
  };
}

export function verifyEmail(to: string, url: string): Email {
  return {
    to,
    subject: "Verify your email for Clyra",
    html: layout({
      preheader: "Confirm this address to finish setting up your account.",
      heading: "Verify your email",
      body: "Confirm that this is your email address to finish setting up your Clyra account.",
      cta: "Verify email",
      url,
      footer: "If you didn't create a Clyra account, ignore this email.",
    }),
    text: `Verify your email for Clyra\n\nOpen this link to confirm your address:\n${url}\n\nIf you didn't create a Clyra account, ignore this email.`,
  };
}

export function invitationEmail(o: {
  to: string;
  url: string;
  inviterName: string;
  workspaceName: string;
}): Email {
  const who = `${o.inviterName} invited you to join ${o.workspaceName} on Clyra`;
  return {
    to: o.to,
    subject: who,
    html: layout({
      preheader: "Accept the invitation to start collaborating.",
      heading: `Join ${o.workspaceName} on Clyra`,
      body: `<strong style="color:#18181b">${esc(o.inviterName)}</strong> invited you to collaborate on issues, cycles and projects in <strong style="color:#18181b">${esc(o.workspaceName)}</strong>.`,
      cta: "Accept invitation",
      url: o.url,
      footer:
        "This invitation expires in 7 days. If you weren't expecting it, you can ignore this email.",
    }),
    text: `${who}.\n\nAccept the invitation (expires in 7 days):\n${o.url}`,
  };
}
