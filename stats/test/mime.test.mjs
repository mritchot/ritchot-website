import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mime } from '../src/mime.ts';

/** The decoded body of a part given as its base64 lines, after the blank line. */
const decoded = (part) => Buffer.from(part.split('\r\n\r\n')[1].trim().split('\r\n').join(''), 'base64').toString('utf8');

test('mime builds a CRLF text/plain message with an ASCII subject', () => {
  const raw = mime({
    from: 'stats@ritchot.me',
    fromName: 'ritchot.me stats',
    to: 'me@example.com',
    subject: 'weekly — test',
    text: 'line one\nline two',
    date: new Date('2026-09-10T00:00:00Z'),
    id: 'fixed',
  });
  const lines = raw.split('\r\n');
  assert.equal(lines[0], 'From: ritchot.me stats <stats@ritchot.me>');
  assert.equal(lines[2], 'Subject: weekly - test');
  assert.equal(lines[3], 'Date: Thu, 10 Sep 2026 00:00:00 +0000');
  assert.equal(lines[4], 'Message-ID: <fixed@ritchot.me>');
  assert.equal(lines[7], 'Content-Transfer-Encoding: base64');
  assert.equal(decoded(raw), 'line one\r\nline two');
  assert.doesNotMatch(raw, /[^\r]\n/);
});

test('a subject cannot smuggle a header: CR, LF, and non-ASCII become dashes', () => {
  const raw = mime({ from: 'stats@ritchot.me', to: 'me@example.com', subject: 'x\r\nBcc: e@x.test\ny', text: 't' });
  const lines = raw.split('\r\n');
  assert.equal(lines[2], 'Subject: x--Bcc: e@x.test-y');
  assert.equal(lines.filter((l) => l.startsWith('Bcc:')).length, 0);
});

test('defaults: bare From, generated Message-ID on the sender domain, CRLF body left alone', () => {
  const raw = mime({ from: 'stats@ritchot.me', to: 'me@example.com', subject: 's', text: 'a\r\nb' });
  const lines = raw.split('\r\n');
  assert.equal(lines[0], 'From: stats@ritchot.me');
  assert.match(lines[4], /^Message-ID: <[0-9a-f-]{36}@ritchot\.me>$/);
  assert.equal(decoded(raw), 'a\r\nb');
});

test('a text line of any length is sent in base64 lines of at most 76 characters', () => {
  const text = `caf\u00e9\n${'/a-very-long-path'.repeat(120)}\nend`;
  const raw = mime({ from: 'stats@ritchot.me', to: 'me@example.com', subject: 's', text });
  assert.ok(raw.split('\r\n').every((l) => l.length <= 76));
  assert.equal(decoded(raw), text.replace(/\n/g, '\r\n'));
});

test('with html, a multipart/alternative message: base64 text and HTML parts in short lines', () => {
  const html = '<p>caf\u00e9 ' + '/a-very-long-path'.repeat(80) + '</p>';
  const raw = mime({ from: 'stats@ritchot.me', to: 'me@example.com', subject: 's', text: 'plain\nbody', html, id: 'fixed' });
  const lines = raw.split('\r\n');
  assert.equal(lines[6], 'Content-Type: multipart/alternative; boundary="=_fixed"');
  const parts = raw.split('--=_fixed');
  assert.equal(parts.length, 4);
  assert.match(parts[1], /Content-Type: text\/plain; charset=utf-8\r\nContent-Transfer-Encoding: base64\r\n\r\n/);
  assert.equal(decoded(parts[1]), 'plain\r\nbody');
  assert.match(parts[2], /Content-Type: text\/html; charset=utf-8\r\nContent-Transfer-Encoding: base64\r\n/);
  assert.equal(parts[3], '--\r\n');
  const b64 = parts[2].split('\r\n\r\n')[1].trim().split('\r\n');
  assert.ok(b64.every((l) => l.length <= 76));
  assert.equal(Buffer.from(b64.join(''), 'base64').toString('utf8'), html);
  assert.ok(lines.every((l) => l.length <= 998));
});
