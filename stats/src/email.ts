import { EmailMessage } from 'cloudflare:email';
import type { Mail } from './digest.ts';
import type { Env } from './env.ts';
import { mime } from './mime.ts';

export async function sendMail(env: Env, mail: Mail): Promise<void> {
  const to = env.DIGEST_TO;
  const raw = mime({ from: env.EMAIL_FROM, fromName: `${env.SITE_HOST} stats`, to: to ?? 'nobody@invalid', ...mail });
  if (env.DEV === '1') {
    console.log(`stats: DEV mode, not sending:\n${mail.subject}\n\n${mail.text}`);
    return;
  }
  if (!to) throw new Error('stats: DIGEST_TO is not set, so no mail was sent');
  await env.EMAIL.send(new EmailMessage(env.EMAIL_FROM, to, raw));
}
