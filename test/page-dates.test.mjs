// Runs scripts/page-dates.mjs in a throwaway repository whose files were each
// committed on a known day.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const script = fileURLToPath(new URL('../scripts/page-dates.mjs', import.meta.url));
// The caller's GIT_ variables are left out: a GIT_DIR from a git hook would send
// these commits to the caller's repository.
const env = {
  ...Object.fromEntries(Object.entries(process.env).filter(([key]) => !key.startsWith('GIT_'))),
  GIT_CONFIG_GLOBAL: '/dev/null',
  GIT_CONFIG_NOSYSTEM: '1',
};

function datesFor(files) {
  const cwd = mkdtempSync(join(tmpdir(), 'page-dates-'));
  const git = (...args) =>
    execFileSync('git', ['-c', 'user.name=Test', '-c', 'user.email=test@example.com', ...args], { cwd, env });
  git('init', '--quiet');
  for (const [file, day] of Object.entries(files)) {
    mkdirSync(join(cwd, dirname(file)), { recursive: true });
    writeFileSync(join(cwd, file), day);
    git('add', file);
    git('commit', '--quiet', '-m', file, `--date=${day}T12:00:00Z`);
  }
  execFileSync(process.execPath, [script], { cwd, env });
  const dates = JSON.parse(readFileSync(join(cwd, 'src/data/page-dates.json'), 'utf8'));
  rmSync(cwd, { recursive: true });
  return dates;
}

const files = {
  'src/pages/index.astro': '2026-01-01',
  'src/components/Hero.astro': '2026-01-02',
  'src/data/ai-literacy-hub.ts': '2026-01-04',
  'src/content/projects/ai-literacy-platform.md': '2026-01-01',
  'src/content/projects/smart-mirror.md': '2026-01-01',
};

test('the homepage has the date of its newest source: the page, the hero, or a project', () => {
  assert.equal(datesFor(files)['/'], '2026-01-02');
  assert.equal(datesFor({ ...files, 'src/content/projects/smart-mirror.md': '2026-01-03' })['/'], '2026-01-03');
});

test('only the AI literacy page has the date of the hub data', () => {
  const dates = datesFor(files);
  assert.equal(dates['/projects/ai-literacy-platform/'], '2026-01-04');
  assert.equal(dates['/projects/smart-mirror/'], '2026-01-01');
  assert.equal(dates['/projects/'], '2026-01-01');
});
