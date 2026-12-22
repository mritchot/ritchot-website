import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { runInNewContext } from 'node:vm';

const source = readFileSync(new URL('../public/theme.js', import.meta.url), 'utf8');

/** Runs theme.js on a stub page. `on` holds its listeners; `shown` gives the
 * root's data-theme and the footer control's word. */
function load(getItem, setItem = () => {}) {
  const on = {};
  const addEventListener = (type, listener) => { on[type] = listener; };
  const state = {};
  const button = { style: {}, querySelector: () => state, setAttribute() {}, addEventListener };
  const document = { documentElement: { dataset: {} }, querySelector: () => button, addEventListener };
  const localStorage = { getItem, setItem, removeItem() {} };
  runInNewContext(source, { document, localStorage, window: { addEventListener } });
  on.DOMContentLoaded();
  return { on, shown: () => [document.documentElement.dataset.theme, state.textContent] };
}

test('a page restored by the Back button takes the theme stored since', () => {
  let stored = 'light';
  const { on, shown } = load(() => stored);
  assert.deepEqual(shown(), ['light', 'Light']);
  stored = 'dark';
  on.pageshow({ persisted: true });
  assert.deepEqual(shown(), ['dark', 'Dark']);
  stored = null;
  on.pageshow({ persisted: true });
  assert.deepEqual(shown(), [undefined, 'Auto']);
});

test('with storage blocked, a restored page keeps the theme it shows', () => {
  const blocked = () => { throw new Error('blocked'); };
  const { on, shown } = load(blocked, blocked);
  on.click();
  on.pageshow({ persisted: true });
  assert.deepEqual(shown(), ['light', 'Light']);
  // blocked only after the page read its theme
  let getItem = () => 'dark';
  const later = load(() => getItem());
  getItem = blocked;
  later.on.pageshow({ persisted: true });
  assert.deepEqual(later.shown(), ['dark', 'Dark']);
});

test('with storage full, a restored page keeps the theme chosen on it until another is stored', () => {
  let stored = null;
  const { on, shown } = load(() => stored, () => { throw new Error('full'); });
  on.click();
  on.pageshow({ persisted: true });
  assert.deepEqual(shown(), ['light', 'Light']);
  stored = 'dark';
  on.pageshow({ persisted: true });
  assert.deepEqual(shown(), ['dark', 'Dark']);
});
