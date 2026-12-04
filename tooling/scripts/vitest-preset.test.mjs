// node --test: tooling/vitest/solid.ts, the ui packages' vitest preset (`pnpm test:tooling`). The ui
// packages' own suites show that it works (each one's src/browser-build.test.ts fails on a server
// build or a second copy of Solid). These pin what they can't: where the aliases point, and that
// the jsdom stubs are set up before every test file (every ui/ui test that needs them happens to
// import them as well, so its suite passes without the setup). The last test pins the packages to
// the one shared harness (tooling/vitest/README.md), which their suites can't see either: a copy
// that drifted would still pass its own package's tests.

import assert from 'node:assert/strict';
import { existsSync, readdirSync, readFileSync } from 'node:fs';
import { join, relative } from 'node:path';
import { test } from 'node:test';
import { pathToFileURL } from 'node:url';
import { solidTests } from '../vitest/solid.ts';
import { repoRoot } from './test-helpers.mjs';

const rel = (p) => relative(repoRoot, p).replaceAll('\\', '/');
const configUrl = (pkg) => pathToFileURL(join(repoRoot, pkg, 'vitest.config.ts')).href;

test("Solid's browser build, prod or dev, from the package's own node_modules, inlined", () => {
  const builds = {
    prod: { solid: 'dist/solid.js', web: 'web/dist/web.js', store: 'store/dist/store.js' },
    dev: { solid: 'dist/dev.js', web: 'web/dist/dev.js', store: 'store/dist/dev.js' },
  };
  for (const pkg of ['ui/solid', 'ui/ui']) {
    for (const [build, files] of Object.entries(builds)) {
      const config = solidTests(configUrl(pkg), { build });
      const solid = `${pkg}/node_modules/solid-js`;
      assert.deepEqual(
        config.resolve.alias.map((a) => [a.find, rel(a.replacement)]),
        [
          [/^solid-js\/store$/, `${solid}/${files.store}`],
          [/^solid-js\/web$/, `${solid}/${files.web}`],
          [/^solid-js$/, `${solid}/${files.solid}`],
        ],
        `${pkg} ${build}`,
      );
      for (const a of config.resolve.alias) assert.ok(existsSync(a.replacement), a.replacement);
      assert.deepEqual(config.test.server.deps.inline, [/solid-js/]);
    }
  }
});

test('dom: jsdom, with the shared stubs set up before every test file; without dom: node, and nothing set up', () => {
  const dom = solidTests(configUrl('ui/ui'), { build: 'dev', dom: true }).test;
  assert.equal(dom.environment, 'jsdom');
  assert.deepEqual(dom.setupFiles.map(rel), ['tooling/vitest/jsdom.test-utils.ts']);
  assert.ok(existsSync(dom.setupFiles[0]));
  const node = solidTests(configUrl('ui/solid'), { build: 'prod' }).test;
  assert.equal(node.environment, 'node');
  assert.equal(node.setupFiles, undefined);
});

test('ui/solid (prod, node) and ui/ui (dev, jsdom) are on the preset', () => {
  const read = (pkg) => readFileSync(join(repoRoot, pkg, 'vitest.config.ts'), 'utf8');
  for (const [pkg, call] of [
    ['ui/solid', "solidTests(import.meta.url, { build: 'prod' })"],
    ['ui/ui', "solidTests(import.meta.url, { build: 'dev', dom: true })"],
  ]) {
    const text = read(pkg);
    assert.match(text, /from '\.\.\/\.\.\/tooling\/vitest\/solid'/, pkg);
    assert.ok(text.includes(call), `${pkg} calls ${call}`);
    assert.doesNotMatch(text, /node_modules\/solid-js/, `${pkg} pins no Solid file of its own`);
  }
});

// The helpers a ui package keeps as pointers into tooling/vitest/: each file's code (its comments
// and blank lines aside) is exactly this, and its vitest.config.ts is on the preset with jsdom (the
// setup the harness drives) (tooling/vitest/README.md).
const ON_THE_SHARED_HARNESS = ['ui/ui', 'ui/map', 'ui/widgets'];
const POINTERS = {
  'src/equiv.test-utils.ts': ["export * from '../../../tooling/vitest/equiv.test-utils';"],
  'src/viewport.test-utils.ts': ["export { mediaListenerCount, setViewport } from '../../../tooling/vitest/jsdom.test-utils';"],
  'src/browser-build.test.ts': ["import { browserBuildTests } from '../../../tooling/vitest/browser-build.test-utils';", 'browserBuildTests();'],
};
// What only the shared files define: a package file that holds any of it is a copy of the harness,
// whatever its name.
const SHARED_DEFINITIONS = [
  'export function serialise(node: Node',
  'export async function play(c: Case',
  'export function firstDifference(want: Run',
  'export function toGoldens(runs:',
  'export function setViewport(',
  'export function mediaListenerCount(',
  'it("runs Solid\'s browser build"',
];
const code = (text) =>
  text
    .split(/\r?\n/)
    .map((l) => l.trim())
    .filter((l) => l && !l.startsWith('//'));
const sourceFiles = (dir) =>
  readdirSync(dir, { withFileTypes: true }).flatMap((e) =>
    e.isDirectory()
      ? e.name === 'node_modules' || e.name === '__fixtures__'
        ? []
        : sourceFiles(join(dir, e.name))
      : /\.(?:ts|tsx|mts|cts|js|jsx|mjs|cjs)$/.test(e.name)
        ? [join(dir, e.name)]
        : [],
  );

test('ui/ui, ui/map and ui/widgets take the shared harness: their helpers only point at tooling/vitest/, and hold no copy of it', () => {
  for (const file of ['equiv.test-utils.ts', 'jsdom.test-utils.ts', 'browser-build.test-utils.ts']) {
    assert.ok(existsSync(join(repoRoot, 'tooling/vitest', file)), `tooling/vitest/${file}`);
  }
  for (const pkg of ON_THE_SHARED_HARNESS) {
    const config = readFileSync(join(repoRoot, pkg, 'vitest.config.ts'), 'utf8');
    assert.ok(config.includes("from '../../tooling/vitest/solid'"), `${pkg}/vitest.config.ts imports the preset`);
    assert.ok(config.includes("solidTests(import.meta.url, { build: 'dev', dom: true })"), `${pkg}/vitest.config.ts is on the preset, with jsdom`);
    for (const [file, want] of Object.entries(POINTERS)) {
      assert.deepEqual(code(readFileSync(join(repoRoot, pkg, file), 'utf8')), want, `${pkg}/${file} is only the pointer`);
    }
    for (const file of sourceFiles(join(repoRoot, pkg, 'src'))) {
      const text = readFileSync(file, 'utf8');
      for (const line of SHARED_DEFINITIONS) assert.ok(!text.includes(line), `${rel(file)} defines ${line}…: a copy of the shared harness`);
    }
  }
});
