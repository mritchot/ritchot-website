import { test } from 'node:test';
import assert from 'node:assert/strict';
import rehypeShy from '../src/lib/rehype-shy.ts';

const el = (tagName, children) => ({ type: 'element', tagName, properties: {}, children });

/** The text after the plugin ran, inside the given nested tags; | marks a soft hyphen. */
const run = (value, ...tags) => {
  const text = { type: 'text', value };
  const tree = { type: 'root', children: [tags.reduceRight((child, tag) => el(tag, [child]), text)] };
  rehypeShy()(tree);
  return text.value.replaceAll('\u00AD', '|');
};

test('words of six letters or more get soft hyphens, at every depth of the prose', () => {
  assert.equal(run('Education on paper', 'p'), 'Ed|u|ca|tion on paper');
  assert.equal(run('letter', 'p'), 'let|ter');
  assert.equal(run('education', 'blockquote', 'ul', 'li', 'em'), 'ed|u|ca|tion');
});

test('headings, code, links, note marks, sidenote copies, and tables get none', () => {
  for (const tag of ['h1', 'h2', 'h3', 'h4', 'h5', 'h6', 'pre', 'code', 'a', 'sup', 'small', 'script', 'style', 'table']) {
    assert.equal(run('education', tag, 'span'), 'education', tag);
  }
});
