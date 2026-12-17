// node --test: every number on the site is written one way, 12,345.6, whoever is looking. toLocaleString() with no
// locale writes it the browser's way ("12.345,6" in Danish), beside the numbers that don't go through it ("2.6 km").
// Dates may follow the browser: here they're called on a `new Date(…)`, or with a date's options, so this can tell
// them apart.

import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { readFileSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { test } from 'node:test';

const REPO = resolve(import.meta.dirname, '..', '..');

/** The calls in a source that write a number the browser's way, each with what's before it. */
const browserNumbers = (/** @type {string} */ source) =>
  [...source.matchAll(/\.toLocaleString\((?:\)|undefined\b|\[\])|\bIntl\.NumberFormat\((?:\)|undefined\b|\[\])/g)]
    .map((m) => ({
      before: source.slice(Math.max(0, m.index - 80), m.index),
      call: m[0],
      after: source.slice(m.index + m[0].length, m.index + m[0].length + 40),
    }))
    .filter(
      ({ before, call, after }) =>
        call.startsWith('Intl') || !(/new Date\([^;\n]*\)$/.test(before) || /^,\s*\{\s*(weekday|year|month|day|hour|dateStyle|timeStyle)\b/.test(after)),
    )
    .map(({ before, call }) => `${before.split('\n').at(-1)?.trim()}${call}`);

test('finds a number written the browser’s way, and leaves a date and a named locale alone', () => {
  assert.equal(browserNumbers('n.toLocaleString()').length, 1);
  assert.equal(browserNumbers('n.toLocaleString(undefined, { maximumFractionDigits: 1 })').length, 1);
  assert.equal(browserNumbers('new Intl.NumberFormat().format(n)').length, 1);
  assert.deepEqual(browserNumbers("n.toLocaleString('en-US')"), []);
  assert.deepEqual(browserNumbers('new Date(props.at).toLocaleString(undefined, { month: "short" })'), []);
  assert.deepEqual(browserNumbers("d.toLocaleString([], { weekday: 'long' })"), []);
});

test('no number in the repo is written the browser’s way: name the locale, toLocaleString("en-US")', () => {
  const files = execFileSync('git', ['ls-files', '-co', '--exclude-standard', '--', '*.ts', '*.tsx', '*.mjs'], { cwd: REPO, encoding: 'utf8' })
    .split('\n')
    .filter((f) => f && !/\.test(-utils)?\./.test(f));
  const found = files.flatMap((f) => browserNumbers(readFileSync(join(REPO, f), 'utf8')).map((line) => `${f}: ${line}`));
  assert.deepEqual(found, []);
});
