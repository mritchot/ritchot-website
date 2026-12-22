import { test } from 'node:test';
import assert from 'node:assert/strict';
import rehypeImgDims from '../src/lib/rehype-img-dims.ts';

const run = async (src) => {
  const img = { type: 'element', tagName: 'img', properties: { src }, children: [] };
  await rehypeImgDims()({ type: 'root', children: [img] });
  return img.properties;
};

test('a site image gets the width and height of its file in public/', async () => {
  const src = '/apple-touch-icon.png';
  assert.deepEqual(await run(src), { src, width: 180, height: 180 });
});

test('an address with escapes and a query names the same file', async () => {
  assert.equal((await run('/apple%2Dtouch%2Dicon.png?v=2')).width, 180);
});

test('an image whose file is missing fails the build and names the path', async () => {
  await assert.rejects(run('/images/writing/typo.png'), /rehype-img-dims: .*\/images\/writing\/typo\.png/);
});

test('an image on another site is left alone', async () => {
  for (const src of ['https://example.com/x.png', '//example.com/x.png']) {
    assert.deepEqual(await run(src), { src });
  }
});
