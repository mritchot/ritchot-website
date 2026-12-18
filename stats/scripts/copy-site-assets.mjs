#!/usr/bin/env node
// Copies the site's design files into public/ before a build or a local run,
// so the dashboard always uses the site's current tokens, fonts, theme script
// and icons. The copies are not tracked.
import { cpSync, mkdirSync, rmSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const stats = join(dirname(fileURLToPath(import.meta.url)), '..');
const site = join(stats, '..');

/** Path in the site, then path under public/ here. */
const FILES = [
  ['src/styles/tokens.css', 'css/tokens.css'],
  ['src/styles/fonts.css', 'css/fonts.css'],
  ['public/theme.js', 'theme.js'],
  ['public/favicon.svg', 'favicon.svg'],
  ['public/apple-touch-icon.png', 'apple-touch-icon.png'],
  ['public/fonts', 'fonts'],
];

for (const [from, to] of FILES) {
  const dest = join(stats, 'public', to);
  rmSync(dest, { recursive: true, force: true });
  mkdirSync(dirname(dest), { recursive: true });
  cpSync(join(site, from), dest, { recursive: true });
}
console.log(`copy-site-assets: copied ${FILES.length} paths from the site`);
