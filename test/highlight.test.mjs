import { test } from 'node:test';
import assert from 'node:assert/strict';
import { highlightHtml } from '../src/lib/highlight.ts';

const CODE = 'if (a < b && c) x = "<b>&amp;";\n';
const ESCAPED = 'if (a &lt; b &amp;&amp; c) x = "&lt;b&gt;&amp;amp;";';

test('a known language gets token classes, and the code between them is escaped', async () => {
  const html = await highlightHtml(CODE, 'javascript');
  assert.ok(html.includes('<span class="tok-kw">if</span>'), html);
  assert.ok(html.includes('<span class="tok-str">&lt;b&gt;&amp;amp;</span>'), html);
  assert.equal(html.replace(/<span class="tok-[a-z]+">|<\/span>/g, ''), `<pre class="code-block"><code>${ESCAPED}</code></pre>`);
});

test('a line that takes seconds is highlighted in full', async (t) => {
  const html = await highlightHtml(CODE, 'javascript');
  let ms = 0;
  t.mock.method(Date, 'now', () => (ms += 1000)); // the clock that Shiki reads
  assert.equal(await highlightHtml(CODE, 'javascript'), html);
});

test('an unknown language gets the same block, escaped and without token classes', async () => {
  assert.equal(await highlightHtml(CODE, 'cobol'), `<pre class="code-block"><code>${ESCAPED}</code></pre>`);
});
