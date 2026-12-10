// node --test: the gate's order, and the root's `pnpm dev`. ci.yml runs ci:local's quick steps in its order (the slow ones are local only), with
// check:format right after the install, check:lint right after it, typecheck:private right after
// typecheck, test:private right after that and test:tooling right after test. The format and lint
// checks cover the JS and TS, and Biome leaves alone every file a test pins by its git blob id.

import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { existsSync, readFileSync } from 'node:fs';
import { join, posix } from 'node:path';
import { test } from 'node:test';
import { repoRoot } from './test-helpers.mjs';

/** biome.jsonc as an object. Its comments are whole lines starting with //: any other comment fails the parse. */
function biomeConfig() {
  const text = readFileSync(join(repoRoot, 'biome.jsonc'), 'utf8');
  return JSON.parse(
    text
      .split('\n')
      .filter((l) => !/^\s*\/\//.test(l))
      .join('\n'),
  );
}

/**
 * Every step's `run` in a workflow, in order, across every `steps:` list: `- run: x`, a step
 * whose `run:` follows its `name:` (or any other key), and a `run: |` or `run: >` block. A small
 * reader for the shapes a workflow's steps take, not a YAML parser: a value it can't read (a
 * flow mapping, an anchor) fails the comparison rather than passing it.
 */
function stepRuns(yaml) {
  const lines = yaml.split(/\r?\n/);
  const indent = (l) => l.length - l.trimStart().length;
  const blank = (l) => l.trim() === '' || l.trim().startsWith('#');
  const scalar = (v) => {
    const quoted = v.match(/^'(.*)'$/) ?? v.match(/^"(.*)"$/);
    return quoted ? quoted[1] : v.replace(/\s+#.*$/, '');
  };
  const runs = [];
  for (let i = 0; i < lines.length; i++) {
    const list = lines[i].match(/^(\s*)steps:\s*$/);
    if (!list) continue;
    const base = list[1].length;
    let dash = -1; // the indentation of this list's "- "
    let key = -1; // ... and of its steps' keys
    let j = i + 1;
    while (j < lines.length && (blank(lines[j]) || indent(lines[j]) > base)) {
      const line = lines[j];
      const item = line.match(/^(\s*)- (.*)$/);
      if (item && (dash < 0 || item[1].length === dash)) {
        dash = item[1].length;
        key = dash + 2;
      }
      const text = item && item[1].length === dash ? `${' '.repeat(key)}${item[2]}` : line;
      const field = text.match(/^(\s*)([\w-]+):(?:\s+(.*))?$/);
      j++;
      if (!field || field[1].length !== key || field[2] !== 'run') continue;
      const value = (field[3] ?? '').trim();
      const block = value.match(/^([|>])[+-]?$/);
      if (!block) {
        runs.push(scalar(value));
        continue;
      }
      const body = [];
      while (j < lines.length && (lines[j].trim() === '' || indent(lines[j]) > key)) body.push(lines[j++]);
      const cut = Math.min(...body.filter((l) => l.trim()).map(indent));
      const kept = body
        .map((l) => l.slice(cut))
        .join('\n')
        .replace(/\n+$/, '');
      runs.push(block[1] === '|' ? kept : kept.replace(/\n(?!\n)/g, ' '));
    }
    i = j - 1;
  }
  return runs;
}

test('the step reader: - run:, name: then run:, and | or > blocks', () => {
  const yaml = [
    'jobs:',
    '  a:',
    '    steps:',
    '      - uses: x/y@v1',
    '      - run: pnpm one # a comment',
    '      - name: two',
    '        run: pnpm two',
    "      - run: 'pnpm three'",
    '      - run: |',
    '          pnpm four',
    '          true',
    '      - name: five',
    '        run: >-',
    '          pnpm',
    '          five',
    '        env:',
    '          X: 1',
  ].join('\n');
  assert.deepEqual(stepRuns(yaml), ['pnpm one', 'pnpm two', 'pnpm three', 'pnpm four\ntrue', 'pnpm five']);
});

test("ci.yml runs ci:local's quick steps in its order, within ten minutes; typecheck:private follows typecheck, test:private follows it, test:tooling follows test", () => {
  const { scripts } = JSON.parse(readFileSync(join(repoRoot, 'package.json'), 'utf8'));
  assert.equal(scripts['test:tooling'], 'node --test "tooling/scripts/*.test.mjs"');
  assert.equal(typeof scripts['typecheck:private'], 'string');
  assert.equal(typeof scripts['test:private'], 'string');
  const local = scripts['ci:local'].split(' && ');
  assert.equal(local[local.indexOf('pnpm typecheck') + 1], 'pnpm typecheck:private');
  assert.equal(local[local.indexOf('pnpm typecheck:private') + 1], 'pnpm test:private');
  assert.equal(local[local.indexOf('pnpm test') + 1], 'pnpm test:tooling');

  // GitHub runs the quick checks only, in ci:local's order, and stops at ten minutes. The slow steps are
  // ci:local's alone: the typecheck (with the private one and its tests) and every vitest test and the build.
  const LOCAL_ONLY = ['pnpm typecheck', 'pnpm typecheck:private', 'pnpm test:private', 'pnpm test', 'pnpm build'];
  const yaml = readFileSync(join(repoRoot, '.github', 'workflows', 'ci.yml'), 'utf8');
  assert.deepEqual(
    stepRuns(yaml),
    local.filter((s) => !LOCAL_ONLY.includes(s)),
  );
  const timeouts = [...yaml.matchAll(/^ {4}timeout-minutes: (\d+)$/gm)].map((m) => Number(m[1]));
  assert.ok(timeouts.length > 0 && timeouts.every((m) => m <= 10), `every job stops at ten minutes: ${timeouts}`);
});

test("pnpm dev, the README's way to run the site, is Cellery's dev server", () => {
  const { scripts } = JSON.parse(readFileSync(join(repoRoot, 'package.json'), 'utf8'));
  assert.equal(scripts.dev, 'pnpm --filter cellery dev');
  const cellery = JSON.parse(readFileSync(join(repoRoot, 'apps', 'cellery', 'package.json'), 'utf8'));
  assert.equal(cellery.name, 'cellery');
  assert.equal(cellery.scripts.dev, 'vite');
});

test('check:format is `biome format .` (check mode), right after the install, over the JS and TS (and .astro frontmatter) at width 160', () => {
  const { scripts } = JSON.parse(readFileSync(join(repoRoot, 'package.json'), 'utf8'));
  assert.equal(scripts['check:format'], 'biome format .');
  const local = scripts['ci:local'].split(' && ');
  assert.equal(local[0], 'pnpm install --frozen-lockfile');
  assert.equal(local[1], 'pnpm check:format');
  assert.ok(!existsSync(join(repoRoot, 'biome.json')), 'one config: biome.json would win over biome.jsonc');
  const { formatter, javascript } = biomeConfig();
  assert.equal(formatter.enabled, true);
  assert.deepEqual(
    formatter.includes.filter((p) => !p.startsWith('!')),
    ['**/*.ts', '**/*.tsx', '**/*.mjs', '**/*.js', '**/*.cjs', '**/*.astro'],
  );
  assert.deepEqual([formatter.indentStyle, formatter.indentWidth, formatter.lineEnding, formatter.lineWidth], ['space', 2, 'lf', 160]);
  assert.deepEqual(javascript.formatter, { quoteStyle: 'single', quoteProperties: 'preserve' });
});

test('check:lint is `biome lint --error-on-warnings .`, right after check:format, over the same JS and TS; a11y and import sorting are off', () => {
  const { scripts } = JSON.parse(readFileSync(join(repoRoot, 'package.json'), 'utf8'));
  assert.equal(scripts['check:lint'], 'biome lint --error-on-warnings .');
  assert.equal(scripts.lint, undefined, 'one lint script: check:lint');
  const local = scripts['ci:local'].split(' && ');
  assert.equal(local[2], 'pnpm check:lint');
  const { linter, assist } = biomeConfig();
  assert.equal(linter.enabled, true);
  assert.deepEqual(linter.includes, ['**/*.ts', '**/*.tsx', '**/*.mjs', '**/*.js', '**/*.cjs']);
  assert.equal(linter.rules.preset, 'recommended');
  // each fix changes markup the equivalence goldens pin: accessibility is a task of its own (README)
  assert.equal(linter.rules.a11y, 'off');
  assert.equal(assist.actions.source.organizeImports, 'off');
});

test('Biome leaves alone every file a test pins by its git blob id (files.includes: the formatter and the linter), and every path it leaves alone exists', () => {
  const { files, formatter } = biomeConfig();
  const not = (list) => list.filter((p) => p.startsWith('!')).map((p) => p.slice(1));
  assert.equal(files.includes[0], '**');
  const left = not(files.includes);
  // The tests that pin a file's git blob id, each listed with the files it pins: any other
  // test that computes a blob id fails here until it's listed.
  const BLOB_PINS = {
    'packages/geo-gpu/src/shader.test.ts': ['gpu-midpoints.wgsl.ts'],
  };
  const blobHashers = execFileSync('git', ['-C', repoRoot, 'grep', '-l', '-F', '.update(`blob ', '--', '*.test.ts', '*.test.tsx', '*.test.mjs'], {
    encoding: 'utf8',
  })
    .split('\n')
    .filter((f) => f && f !== 'tooling/scripts/ci.test.mjs');
  assert.deepEqual(blobHashers.filter((f) => !(f in BLOB_PINS)).sort(), [], "a test hashes blob ids but isn't in BLOB_PINS");
  const pinned = [];
  for (const [t, list] of Object.entries(BLOB_PINS)) {
    const text = readFileSync(join(repoRoot, t), 'utf8');
    for (const f of list) assert.ok(text.includes(posix.basename(f)), `${t} no longer names ${f}`);
    pinned.push(...list.map((f) => posix.join(posix.dirname(t), f)));
  }
  assert.deepEqual(
    pinned.filter((f) => !left.includes(f)),
    [],
  );
  // a stale exclusion would hide a file that later takes the name (the formatter's own JSX list too)
  const paths = [...left, ...not(formatter.includes)].filter((p) => !p.includes('*') && p !== 'private');
  assert.deepEqual(
    paths.filter((p) => !existsSync(join(repoRoot, p))),
    [],
  );
});
