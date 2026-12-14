import { test } from 'node:test';
import assert from 'node:assert/strict';
import { draftPayload, findPost, hasEmailFor } from '../scripts/lib/newsletter-draft.mjs';

const FEED =
  '<rss><channel><title>ritchot.me</title><item><title>Q&amp;A</title>' +
  '<link>https://ritchot.me/writing/a-post/</link>' +
  '<description>A &quot;short&quot; one.</description>' +
  '<content:encoded>&lt;p&gt;5 &amp;lt; 6&lt;/p&gt;</content:encoded></item></channel></rss>';

const POST = {
  title: 'Q&A',
  url: 'https://ritchot.me/writing/a-post/',
  description: 'A "short" one.',
  html: '<p>5 &lt; 6</p>',
};

test('findPost returns the matching item with its HTML unescaped', () => {
  assert.deepEqual(findPost(FEED, 'a-post'), POST);
});

test('findPost returns null for a post that is not in the feed', () => {
  assert.equal(findPost(FEED, 'missing'), null);
  assert.equal(findPost(FEED, 'post'), null);
});

test('draftPayload makes a draft, never a send, and keeps it off the web archive', () => {
  const p = draftPayload(POST);
  assert.equal(p.status, 'draft');
  assert.equal(p.archival_mode, 'disabled');
  assert.equal(p.canonical_url, POST.url);
  assert.equal(p.subject, POST.title);
  assert.equal(p.description, POST.description);
  assert.ok(p.body.startsWith('<!-- buttondown-editor-mode: fancy -->'));
  assert.ok(p.body.includes(`<a href="${POST.url}">Read this on ritchot.me</a>`));
  assert.ok(p.body.endsWith(POST.html));
});

test('draftPayload refuses template syntax in every field Buttondown renders', () => {
  assert.throws(() => draftPayload({ ...POST, html: '<p>{{ x }}</p>' }), /template syntax/);
  assert.throws(() => draftPayload({ ...POST, title: '{% x %}' }), /template syntax/);
  assert.throws(() => draftPayload({ ...POST, description: '{{ x }}' }), /template syntax/);
  assert.throws(() => draftPayload({ ...POST, html: '<p>{# x #}</p>' }), /template syntax/);
});

test('draftPayload refuses a post with no content', () => {
  assert.throws(() => draftPayload({ ...POST, html: '' }), /no content/);
});

test('hasEmailFor finds an earlier email for the same post, ignoring deleted ones', () => {
  assert.equal(hasEmailFor([{ canonical_url: POST.url, status: 'draft' }], POST.url), true);
  assert.equal(hasEmailFor([{ canonical_url: POST.url, status: 'deleted' }], POST.url), false);
  assert.equal(hasEmailFor([{ canonical_url: '', status: 'sent' }], POST.url), false);
});
