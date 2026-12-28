import { createTransport } from "nodemailer";

export type Email = { to: string; subject: string; html: string; text: string };

export interface Mailer {
  send(email: Email): Promise<void>;
}

type Log = {
  info: (obj: object, msg: string) => void;
  error: (obj: object, msg: string) => void;
};

/**
 * SMTP when `smtpUrl` is set (smtp://user:pass@host:587, smtps:// for implicit TLS).
 * Without it, emails are written to the log so a fresh self-hosted install still works:
 * an admin can copy reset and invite links from the server output.
 */
export function createMailer(opts: {
  smtpUrl?: string | undefined;
  from: string;
  log: Log;
  /** Why there is no `smtpUrl`, for the log line. */
  logReason?: string;
}): Mailer {
  if (!opts.smtpUrl) {
    return {
      async send(email) {
        opts.log.info(
          { to: email.to, subject: email.subject, text: email.text },
          `email (${opts.logReason ?? "SMTP_URL not set"}, logging instead of sending)`,
        );
      },
    };
  }
  const transport = createTransport(opts.smtpUrl);
  return {
    async send(email) {
      await transport.sendMail({ from: opts.from, ...email });
      opts.log.info({ to: email.to, subject: email.subject }, "email sent");
    },
  };
}

/** Collects emails in memory. For tests. */
export function memoryMailer(): Mailer & { sent: Email[] } {
  const sent: Email[] = [];
  return {
    sent,
    async send(email) {
      sent.push(email);
    },
  };
}
