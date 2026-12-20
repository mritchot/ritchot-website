import { test } from 'node:test';
import assert from 'node:assert/strict';
import { draftPayload, findPost, hasEmailFor, preview } from '../scripts/lib/newsletter-draft.mjs';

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
  assert.ok(p.body.includes(POST.html));
  assert.ok(p.body.endsWith(`<a href="${POST.url}">Continue reading on ritchot.me</a></strong></p>`));
});

test('draftPayload refuses template syntax in every field Buttondown renders', () => {
  assert.throws(() => draftPayload({ ...POST, html: '<p>{{ x }}</p>' }), /template syntax/);
  assert.throws(() => draftPayload({ ...POST, title: '{% x %}' }), /template syntax/);
  assert.throws(() => draftPayload({ ...POST, description: '{{ x }}' }), /template syntax/);
  assert.throws(() => draftPayload({ ...POST, html: '<p>{# x #}</p>' }), /template syntax/);
});

const words = (n) => Array(n).fill('word').join(' ');

test('preview keeps whole opening blocks and stops once it has 200 words', () => {
  const first = `<p>${words(120)}</p>`;
  const second = `<ul><li>${words(50)}<ul><li>${words(40)}</li></ul></li><li>last</li></ul>`;
  assert.equal(preview(`${first}\n${second}\n<p>later</p>`), `${first}\n${second}`);
});

test('preview stops at the first heading or rule after the opening', () => {
  assert.equal(preview('<p>Opening.</p>\n<h2>Next</h2>\n<p>Later.</p>'), '<p>Opening.</p>');
  assert.equal(preview('<p>Opening.</p>\n<hr>\n<p>Later.</p>'), '<p>Opening.</p>');
  assert.equal(preview('<h2>Title</h2>\n<p>Opening.</p>'), '<h2>Title</h2>\n<p>Opening.</p>');
});

test('preview keeps images and is not confused by ">" inside an attribute', () => {
  const html = '<figure><img src="https://ritchot.me/a.png" alt="a > b"><figcaption>Hi</figcaption></figure>';
  assert.equal(preview(`${html}\n<p>Opening.</p>`), `${html}\n<p>Opening.</p>`);
});

test('preview drops footnote markers, whose notes stay on the site', () => {
  assert.equal(
    preview('<p>Go<sup><a href="#user-content-fn-1" data-footnote-ref>1</a></sup> is 10<sup>170</sup>.</p>'),
    '<p>Go is 10<sup>170</sup>.</p>',
  );
});

test('preview treats every HTML void element as closed', () => {
  for (const v of ['area', 'base', 'br', 'col', 'embed', 'hr', 'img', 'input', 'link', 'meta', 'source', 'track', 'wbr']) {
    const html = `<div>a<${v}>b</div>\n<p>c</p>`;
    assert.equal(preview(html), html, v);
  }
});

test('draftPayload refuses a post with no content', () => {
  assert.throws(() => draftPayload({ ...POST, html: '' }), /no content/);
});

test('draftPayload refuses a post whose preview comes out empty', () => {
  assert.throws(() => draftPayload({ ...POST, html: 'Text with no tags.' }), /empty preview/);
  assert.throws(() => draftPayload({ ...POST, html: '<div>Never closed.' }), /empty preview/);
});

test('hasEmailFor finds an earlier email for the same post, ignoring deleted ones', () => {
  assert.equal(hasEmailFor([{ canonical_url: POST.url, status: 'draft' }], POST.url), true);
  assert.equal(hasEmailFor([{ canonical_url: POST.url, status: 'deleted' }], POST.url), false);
  assert.equal(hasEmailFor([{ canonical_url: '', status: 'sent' }], POST.url), false);
});
