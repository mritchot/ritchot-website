/** A text/plain message, or multipart/alternative when `html` is given.
 *  Kept dependency-free: two parts need nothing a MIME library would add. */
export function mime(m: {
  from: string;
  fromName?: string;
  to: string;
  subject: string;
  text: string;
  html?: string;
  date?: Date;
  id?: string;
}): string {
  const date = (m.date ?? new Date()).toUTCString().replace(/GMT$/, '+0000');
  const domain = m.from.split('@')[1] ?? 'localhost';
  const id = m.id ?? crypto.randomUUID();
  const from = m.fromName ? `${m.fromName} <${m.from}>` : m.from;
  // Subject stays ASCII so no encoded-word handling is needed.
  const subject = m.subject.replace(/[^\x20-\x7e]/g, '-');
  const head = [
    `From: ${from}`,
    `To: ${m.to}`,
    `Subject: ${subject}`,
    `Date: ${date}`,
    `Message-ID: <${id}@${domain}>`,
    'MIME-Version: 1.0',
  ];
  const textPart = [
    'Content-Type: text/plain; charset=utf-8',
    'Content-Transfer-Encoding: base64',
    '',
    base64Lines(m.text.replace(/\r?\n/g, '\r\n')),
  ];
  if (m.html === undefined) return [...head, ...textPart].join('\r\n');
  const boundary = `=_${id}`;
  return [
    ...head,
    `Content-Type: multipart/alternative; boundary="${boundary}"`,
    '',
    `--${boundary}`,
    ...textPart,
    `--${boundary}`,
    'Content-Type: text/html; charset=utf-8',
    'Content-Transfer-Encoding: base64',
    '',
    base64Lines(m.html),
    `--${boundary}--`,
    '',
  ].join('\r\n');
}

/** Base64 of the UTF-8 bytes in 76-character lines. Text and markup lines
 *  carry stored paths of any length, and SMTP caps a line at 998 bytes. */
function base64Lines(s: string): string {
  let bin = '';
  for (const b of new TextEncoder().encode(s)) bin += String.fromCharCode(b);
  return (btoa(bin).match(/.{1,76}/g) ?? []).join('\r\n');
}
