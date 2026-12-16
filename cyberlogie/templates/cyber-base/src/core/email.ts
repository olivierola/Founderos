// NOYAU VERROUILLÉ. Les e-mails : SMTP (SMTP_URL), sinon la console.
import nodemailer from "nodemailer";
import { env } from "./env";

export interface Mail { to: string; subject: string; text: string; html?: string }

/** Les derniers e-mails écrits en console (tests, local). */
export const outbox: Mail[] = [];

export async function sendMail(mail: Mail): Promise<void> {
  const e = env();
  if (!e.SMTP_URL) {
    outbox.push(mail);
    if (outbox.length > 50) outbox.shift();
    console.log(`[mail] à ${mail.to} : ${mail.subject}\n${mail.text}`);
    return;
  }
  const transport = nodemailer.createTransport(e.SMTP_URL);
  await transport.sendMail({ from: e.MAIL_FROM, ...mail });
}
