import { type Mailer, mailer } from "@trackr/domain/mail";

const g = globalThis as unknown as { __trackrMailer?: Mailer | null };

/** The outgoing mail server from SMTP_URL and MAIL_FROM, or null when email is not set up. */
export function getMailer(): Mailer | null {
  if (g.__trackrMailer === undefined) g.__trackrMailer = mailer();
  return g.__trackrMailer;
}
