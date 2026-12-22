import { test } from 'node:test';
import assert from 'node:assert/strict';
import { toHtml } from 'hast-util-to-html';
import rehypeFigures from '../src/lib/rehype-figures.ts';

const el = (tagName, properties = {}, children = []) => ({ type: 'element', tagName, properties, children });
const txt = (value) => ({ type: 'text', value });
const p = (...children) => el('p', {}, children);
const img = (name) => el('img', { src: `/${name}.png` });
const caption = (...children) => el('em', {}, children);
const nl = () => txt('\n');

const run = (...children) => {
  const tree = { type: 'root', children };
  rehypeFigures()(tree);
  return toHtml(tree);
};

const figure = (name, html) => `<figure><img src="/${name}.png"><figcaption>${html}</figcaption></figure>`;

test('an image and its caption in one paragraph become a figure, links included', () => {
  const link = el('a', { href: '/x' }, [txt('source')]);
  assert.equal(
    run(p(img('a'), nl(), caption(txt('From the '), link)), nl(), p(img('b'), nl(), caption(txt('Second')))),
    `${figure('a', 'From the <a href="/x">source</a>')}\n${figure('b', 'Second')}`,
  );
});

test('an image paragraph and the caption paragraph after it join, also two in a row', () => {
  const pair = (name) => [p(img(name)), nl(), p(caption(txt(`Caption ${name}`)))];
  assert.equal(
    run(...pair('a'), nl(), ...pair('b'), nl(), p(txt('Text'))),
    `${figure('a', 'Caption a')}\n${figure('b', 'Caption b')}\n<p>Text</p>`,
  );
});

test('an image without a caption stays as it is, and no text is lost', () => {
  const emphasis = () => caption(txt('Stressed'));
  assert.equal(
    run(p(img('a'), emphasis(), txt(' text'))),
    '<p><img src="/a.png"><em>Stressed</em> text</p>',
  );
  assert.equal(
    run(p(img('a')), nl(), p(emphasis(), txt(' text'))),
    '<p><img src="/a.png"></p>\n<p><em>Stressed</em> text</p>',
  );
  assert.equal(
    run(p(img('a')), nl(), p(el('a', { href: '/x' }, [txt('Link')]))),
    '<p><img src="/a.png"></p>\n<p><a href="/x">Link</a></p>',
  );
});
