// node --test: tooling/scripts/check-core-types.mjs (`pnpm test:tooling`). A workspace under the
// OS temp folder with copies of the script, layers.cjs and the tsconfig bases, and a junction to
// this repo's node_modules for tsc and @types/node.

import assert from 'node:assert/strict';
import { symlinkSync, unlinkSync } from 'node:fs';
import { join } from 'node:path';
import { test } from 'node:test';
import { copyFromRepo, git, repoRoot, runNode, tempDir, write } from './test-helpers.mjs';

const json = (o) => JSON.stringify(o, null, 2);
const RUNTIME = { extends: '../../tooling/tsconfig/core.json' };
const TESTS = { extends: '../../tooling/tsconfig/core-test.json' };
const SOURCES = {
  'src/index.ts': "export { other } from './other.ts';\n",
  'src/other.ts': 'export const other = 1;\n',
  'src/index.test.ts': "import { other } from './index.ts';\nexport const t = other;\n",
  'src/h.test-utils.ts': 'export const h = 1;\n',
  'src/__fixtures__/f.ts': 'export const f = 1;\n',
};

/** Lays out packages/<name> for each entry, stages them in git, runs the check; returns name -> output lines. */
function check(t, packages) {
  const dir = tempDir(t, 'coretypes');
  copyFromRepo(
    dir,
    'tooling/scripts/check-core-types.mjs',
    'tooling/layers.cjs',
    'tooling/tsconfig/base.json',
    'tooling/tsconfig/core.json',
    'tooling/tsconfig/core-test.json',
    'tooling/tsconfig/adapter.json',
    'tooling/tsconfig/adapter-test.json',
    'tooling/tsconfig/worker.json',
    'tooling/tsconfig/universal.d.ts',
  );
  const link = join(dir, 'node_modules');
  symlinkSync(join(repoRoot, 'node_modules'), link, 'junction');
  for (const [name, files] of Object.entries(packages)) {
    write(dir, `packages/${name}/package.json`, json({ name: `@tpg-kit/${name}`, private: true }));
    for (const [path, content] of Object.entries({ ...SOURCES, ...files })) {
      if (content !== null) write(dir, `packages/${name}/${path}`, content);
    }
  }
  git(dir, ['init', '-q']);
  write(dir, '.gitignore', 'node_modules\n');
  git(dir, ['add', '-A']);
  let r;
  try {
    r = runNode(join(dir, 'tooling/scripts/check-core-types.mjs'), [], { cwd: dir });
  } finally {
    unlinkSync(link); // the junction only, before anything removes the folder
  }
  const lines = new Map();
  let current = null;
  for (const line of r.out.split(/\r?\n/)) {
    const m = line.match(/^packages\/([^:]+):$/);
    if (m) {
      current = m[1];
      lines.set(current, []);
    } else if (current && line.startsWith('  ')) {
      lines.get(current).push(line.trim());
    }
  }
  return { r, of: (name) => lines.get(name) ?? [] };
}

test('each core program must hold the package files: solution-style, Vite-style and narrowed configs fail', (t) => {
  const { r, of } = check(t, {
    normal: { 'tsconfig.json': json(RUNTIME), 'tsconfig.test.json': json(TESTS) },
    solution: {
      'tsconfig.json': json({ files: [], include: [], references: [{ path: './tsconfig.app.json' }] }),
      'tsconfig.app.json': json({ ...RUNTIME, compilerOptions: { composite: true } }),
      'tsconfig.test.json': json(TESTS),
    },
    vitestyle: {
      'tsconfig.json': json({ files: [], references: [{ path: './tsconfig.app.json' }, { path: './tsconfig.node.json' }] }),
      'tsconfig.app.json': json({ ...RUNTIME, compilerOptions: { composite: true } }),
      'tsconfig.node.json': json({ compilerOptions: { composite: true }, files: [] }),
      'tsconfig.test.json': json(TESTS),
    },
    partial: { 'tsconfig.json': json({ ...RUNTIME, include: ['src/other.ts'] }), 'tsconfig.test.json': json(TESTS) },
    narrowtests: {
      'tsconfig.json': json(RUNTIME),
      'tsconfig.test.json': json({ ...TESTS, include: ['src/index.test.ts'] }),
    },
  });
  assert.equal(r.code, 1, r.out);
  assert.deepEqual(of('normal'), [], r.out);
  for (const [name, config, kind] of [
    ['solution', 'tsconfig.json', 'runtime files'],
    ['vitestyle', 'tsconfig.json', 'runtime files'],
    ['partial', 'tsconfig.json', 'runtime files'],
    ['narrowtests', 'tsconfig.test.json', 'tests'],
  ]) {
    const problems = of(name).join('\n');
    assert.match(problems, new RegExp(`packages/${name}/${config.replace('.', '\\.')} \\(${kind}\\) leaves out \\d+ of the package's`), `${name}: ${r.out}`);
  }
  assert.match(of('partial').join('\n'), /e\.g\. packages\/partial\/src\/index\.ts/, r.out);
  assert.match(of('narrowtests').join('\n'), /e\.g\. packages\/narrowtests\/src\/(?:h\.test-utils|__fixtures__\/f)\.ts/, r.out);
});

// An adapter's programs (the folder names are ADAPTERS in tooling/layers.cjs). `node-dep` stands in
// for exifr: an installed package whose .d.ts says `/// <reference types="node" />`, which pulls the
// root's @types/node into any program that imports it. A `paths` mapping to a shim keeps it out.
const NODE_DEP = {
  'node_modules/node-dep/package.json': json({ name: 'node-dep', types: 'index.d.ts' }),
  'node_modules/node-dep/index.d.ts': '/// <reference types="node" />\nexport declare const value: number;\n',
  'shim/node-dep.d.ts': 'export declare const value: number;\n',
};
const USES_DEP = "import { value } from 'node-dep';\nexport const doubled = value * 2;\n";
const ADAPTER = {
  extends: '../../tooling/tsconfig/adapter.json',
  include: ['src'],
  exclude: ['src/**/*.test.ts', 'src/**/*.test-utils.ts', 'src/**/__fixtures__/**'],
};
const WORKER = { extends: '../../tooling/tsconfig/worker.json', include: ['src/workers'] };
const MAPPED = { compilerOptions: { paths: { 'node-dep': ['./shim/node-dep.d.ts'] } } };

test("an adapter's runtime and Worker programs may not hold @types/node; DOM, WebWorker and its tests' Node types are fine", (t) => {
  const { r, of } = check(t, {
    // the runtime program imports node-dep unmapped: fails
    browser: { ...NODE_DEP, 'src/index.ts': USES_DEP, 'tsconfig.json': json(ADAPTER) },
    // mapped to the shim, in both programs: passes (as packages/browser's exifr mapping)
    client: {
      ...NODE_DEP,
      'src/index.ts': USES_DEP,
      'src/workers/index.ts': USES_DEP,
      'tsconfig.json': json({ ...ADAPTER, ...MAPPED }),
      'tsconfig.worker.json': json({ ...WORKER, ...MAPPED }),
    },
    // the runtime program is mapped, the Worker program isn't: fails on the Worker program only
    'geo-gpu': {
      ...NODE_DEP,
      'src/index.ts': USES_DEP,
      'src/workers/index.ts': USES_DEP,
      'tsconfig.json': json({ ...ADAPTER, ...MAPPED }),
      'tsconfig.worker.json': json(WORKER),
    },
    // DOM in the runtime program, no Worker program, Node types in the tests: passes
    'geo-wasm': {
      'src/index.ts': 'export const title = (): string => document.title;\n',
      'src/index.test.ts': "import { title } from './index.ts';\nexport const t = [title, process.platform];\n",
      'tsconfig.json': json(ADAPTER),
      'tsconfig.test.json': json({ extends: '../../tooling/tsconfig/adapter-test.json' }),
    },
    // an adapter without tsconfig.json: fails
    maplibre: { 'src/index.ts': 'export const m = 1;\n' },
    // and a core package, as before
    normal: { 'tsconfig.json': json(RUNTIME), 'tsconfig.test.json': json(TESTS) },
  });
  assert.equal(r.code, 1, r.out);
  for (const name of ['client', 'geo-wasm', 'normal']) assert.deepEqual(of(name), [], `${name}: ${r.out}`);
  const browser = of('browser').join('\n');
  assert.match(browser, /packages\/browser\/tsconfig\.json \(runtime files\): \d+ files that must not be in the program/, r.out);
  assert.match(browser, /@types\/node: \d+ files/, r.out);
  assert.match(browser, /why: Type library referenced via 'node' from file 'packages\/browser\/node_modules\/node-dep\/index\.d\.ts'/, r.out);
  const gpu = of('geo-gpu').join('\n');
  assert.match(gpu, /packages\/geo-gpu\/tsconfig\.worker\.json \(Worker program\): \d+ files that must not be in the program/, r.out);
  assert.doesNotMatch(gpu, /tsconfig\.json \(runtime files\)/, r.out);
  assert.deepEqual(of('maplibre'), ["packages/maplibre/tsconfig.json is missing. An adapter's tsconfig.json is its runtime program."]);
  assert.match(r.out, /check:core-types: 3 of 6 packages \(1 core package, 5 adapters\) failed\./, r.out);
});
