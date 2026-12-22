import { test } from 'node:test';
import assert from 'node:assert/strict';
import { toHtml } from 'hast-util-to-html';
import rehypeCodeClasses from '../src/lib/rehype-code-classes.ts';

const el = (tagName, properties = {}, children = []) => ({ type: 'element', tagName, properties, children });
const txt = (value) => ({ type: 'text', value });

const run = async (properties, code) => {
  const tree = { type: 'root', children: [el('blockquote', {}, [el('pre', {}, [el('code', properties, [txt(code)])])])] };
  await rehypeCodeClasses()(tree);
  return toHtml(tree, { allowDangerousHtml: true });
};

test('a fence with a language becomes a highlighted code block', async () => {
  const html = await run({ className: ['language-javascript'] }, 'const a = 1;\n');
  assert.ok(html.startsWith('<blockquote><pre class="code-block"><code><span class="tok-kw">const</span>'), html);
});

test('a code block without a language gets the same block, not highlighted', async () => {
  assert.equal(
    await run({}, 'if (a < b) {}\n'),
    '<blockquote><pre class="code-block"><code>if (a &lt; b) {}</code></pre></blockquote>',
  );
});
