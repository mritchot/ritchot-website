import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { NEWSLETTER_ENDPOINT } from '../src/lib/newsletter.ts';

test('the endpoint is the Buttondown embed form', () => {
  assert.match(
    NEWSLETTER_ENDPOINT,
    /^https:\/\/buttondown\.com\/api\/emails\/embed-subscribe\/[\w-]+$/,
  );
});

test('the security policy allows the form to post there, and nowhere else', () => {
  const headers = readFileSync(new URL('../public/_headers', import.meta.url), 'utf8');
  const formAction = /form-action ([^;\n]+)/.exec(headers)[1].trim();
  assert.equal(formAction, new URL(NEWSLETTER_ENDPOINT).origin);
});
