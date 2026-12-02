import { mkdir, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import nodemailer from 'nodemailer';
import { SendUnknownError, ServiceError, type Email } from '../types.ts';

const SUBJECT = 'Reply to your enquiry';

export const demoEmail = (dir: string): Email => ({
  async send({ id, to, text }) {
    await mkdir(dir, { recursive: true });
    await writeFile(join(dir, `${id}.txt`), `To: ${to}\nSubject: ${SUBJECT}\n\n${text}\n`);
  },
});

// These errors happen before the message is handed over, so nothing was sent.
export function definitelyNotSent(err: { code?: string; command?: string }): boolean {
  return err.command === 'CONN' || ['EDNS', 'EAUTH', 'EENVELOPE'].includes(err.code ?? '');
}

export function smtpEmail(url: string, from: string): Email {
  const transport = nodemailer.createTransport(url);
  return {
    async send({ id, to, text }) {
      try {
        await transport.sendMail({ from, to, subject: SUBJECT, text, messageId: `<${id}@enquiry-desk.invalid>` });
      } catch (err) {
        if (definitelyNotSent(err as { code?: string; command?: string })) throw new ServiceError('email_not_sent', false);
        throw new SendUnknownError('email_unknown');
      }
    },
  };
}
