#!/usr/bin/env node
// Drafts a Buttondown email with a live post's opening and a link to the rest:
// npm run newsletter:draft -- <slug>
// It never sends; the draft is reviewed and sent by hand in Buttondown.
// Needs BUTTONDOWN_API_KEY, which npm run reads from the gitignored .env.
import { draftPayload, findPost, hasEmailFor } from './lib/newsletter-draft.mjs';

const FEED = 'https://ritchot.me/feed.xml';
const API = 'https://api.buttondown.com/v1/emails';
// Pinned because versions before 2025-06-01 leave drafts out of the email list,
// which would defeat the duplicate check.
const API_VERSION = '2026-11-10';

function stop(message) {
  console.error(message);
  process.exit(1);
}

// Errors carry the status and Buttondown's error code only, so the key in the
// request headers can never reach the terminal or a log.
async function api(url, init = {}) {
  const res = await fetch(url, {
    ...init,
    headers: {
      ...init.headers,
      Authorization: `Token ${key}`,
      'X-API-Version': API_VERSION,
    },
  });
  if (!res.ok) {
    const { code = 'no code' } = await res.json().catch(() => ({}));
    stop(`Buttondown answered ${res.status} (${code}).`);
  }
  return res.json();
}

const slug = process.argv[2];
const key = process.env.BUTTONDOWN_API_KEY?.trim();
if (!slug) stop('Usage: npm run newsletter:draft -- <slug>');
if (!key) stop('BUTTONDOWN_API_KEY is not set. Add it to .env.');

try {
  const feed = await fetch(FEED);
  if (!feed.ok) stop(`The feed answered ${feed.status}.`);
  const post = findPost(await feed.text(), slug);
  if (!post) stop(`Not in the live feed yet: ${slug}`);
  const payload = draftPayload(post);

  for (let page = 1, more = true; more; page += 1) {
    const { results, next } = await api(`${API}?excluded_fields=body&page=${page}`);
    if (hasEmailFor(results, post.url)) stop(`Already has an email: ${post.url}`);
    more = Boolean(next);
  }

  await api(API, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(payload),
  });
  console.log(`Draft ready: ${post.title}\nReview and send: https://buttondown.com/emails`);
} catch (error) {
  stop(error instanceof TypeError ? 'Request failed. Nothing was emailed; check Buttondown for a draft before retrying.' : error.message);
}
