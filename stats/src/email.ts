import { EmailMessage } from 'cloudflare:email';
import type { Mail } from './digest.ts';
import type { Env } from './env.ts';
import { mime } from './mime.ts';

export async function sendMail(env: Env, mail: Mail): Promise<void> {
  const to = env.DIGEST_TO;
  const raw = mime({ from: env.EMAIL_FROM, fromName: `${env.SITE_HOST} stats`, to: to ?? 'nobody@invalid', ...mail });
  if (env.DEV === '1' || !to) {
    console.log(`stats: ${to ? 'DEV mode' : 'DIGEST_TO unset'}, not sending:\n${mail.subject}\n\n${mail.text}`);
    return;
  }
  await env.EMAIL.send(new EmailMessage(env.EMAIL_FROM, to, raw));
}
