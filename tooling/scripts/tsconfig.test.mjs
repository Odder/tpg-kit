// node --test: tooling/tsconfig (`pnpm test:tooling`). A core package's two programs, compiled
// from the real bases with this repo's tsc: test files, test helpers and fixtures are in the
// tests' program only. And ui-test.json, the ui packages' test base.

import assert from 'node:assert/strict';
import { existsSync, readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { test } from 'node:test';
import { repoRoot, runNode, tempDir, write } from './test-helpers.mjs';

const TSC = join(repoRoot, 'node_modules', 'typescript', 'bin', 'tsc');
const base = (file) => join(repoRoot, 'tooling', 'tsconfig', file).replaceAll('\\', '/');

test('core.json leaves out *.test.ts, *.test-utils.ts and __fixtures__/; core-test.json takes them in', (t) => {
  const dir = tempDir(t, 'tsconfig');
  const files = {
    'src/index.ts': 'export const a = 1;\n',
    'src/deep/b.ts': 'export const b = 1;\n',
    'src/a.test.ts': 'export const t = 1;\n',
    'src/h.test-utils.ts': 'export const h = 1;\n',
    'src/__fixtures__/f.ts': 'export const f = 1;\n',
    'src/deep/__fixtures__/g.ts': 'export const g = 1;\n',
  };
  for (const [path, content] of Object.entries(files)) write(dir, path, content);
  write(dir, 'tsconfig.json', JSON.stringify({ extends: base('core.json') }));
  // typeRoots: the temp folder has no node_modules of its own to find @types/node in
  const typeRoots = [join(repoRoot, 'node_modules', '@types').replaceAll('\\', '/')];
  write(dir, 'tsconfig.test.json', JSON.stringify({ extends: base('core-test.json'), compilerOptions: { typeRoots } }));

  const listed = (config) => {
    const r = runNode(TSC, ['-p', join(dir, config), '--listFilesOnly'], { cwd: dir });
    assert.equal(r.code, 0, r.out);
    const prefix = `${dir.replaceAll('\\', '/')}/`;
    return r.stdout
      .split(/\r?\n/)
      .map((l) => l.trim().replaceAll('\\', '/'))
      .filter((l) => l.toLowerCase().startsWith(prefix.toLowerCase()))
      .map((l) => l.slice(prefix.length))
      .sort();
  };
  assert.deepEqual(listed('tsconfig.json'), ['src/deep/b.ts', 'src/index.ts']);
  assert.deepEqual(listed('tsconfig.test.json'), Object.keys(files).sort());
});

test("ui-test.json is ui.json plus Node types: DOM, Solid's JSX and @types/node in one program", (t) => {
  const dir = tempDir(t, 'tsconfig');
  write(dir, 'src/a.ts', 'export const a: string[] = [document.title, process.platform];\n');
  const typeRoots = [join(repoRoot, 'node_modules', '@types').replaceAll('\\', '/')];
  write(dir, 'tsconfig.json', JSON.stringify({ extends: base('ui-test.json'), compilerOptions: { typeRoots }, include: ['src'] }));
  const shown = runNode(TSC, ['-p', join(dir, 'tsconfig.json'), '--showConfig'], { cwd: dir });
  assert.equal(shown.code, 0, shown.out);
  const options = JSON.parse(shown.stdout).compilerOptions;
  assert.deepEqual(options.types, ['node']);
  assert.deepEqual(
    options.lib.map((l) => l.toLowerCase()),
    ['es2022', 'dom', 'dom.iterable'],
  );
  assert.equal(options.jsx, 'preserve');
  assert.equal(options.jsxImportSource, '@solidjs/web');
  const checked = runNode(TSC, ['-p', join(dir, 'tsconfig.json')], { cwd: dir });
  assert.equal(checked.code, 0, checked.out); // document (DOM) and process (Node) both type-check
});

test("the ui packages' test programs take Node types from ui-test.json, not from a `types` of their own", () => {
  const found = [];
  for (const pkg of readdirSync(join(repoRoot, 'ui'))) {
    const file = join(repoRoot, 'ui', pkg, 'tsconfig.test.json');
    if (!existsSync(file)) continue;
    found.push(pkg);
    const config = JSON.parse(readFileSync(file, 'utf8'));
    assert.equal(config.extends, '@tpg-kit/tsconfig/ui-test.json', pkg);
    assert.equal(config.compilerOptions?.types, undefined, pkg);
  }
  assert.deepEqual(
    found.filter((p) => ['solid', 'ui'].includes(p)),
    ['solid', 'ui'],
  );
});

test('@tpg-kit/tsconfig declares the typescript it runs (catalog:)', () => {
  const pkg = JSON.parse(readFileSync(join(repoRoot, 'tooling', 'tsconfig', 'package.json'), 'utf8'));
  assert.equal(pkg.devDependencies?.typescript, 'catalog:');
  assert.match(pkg.scripts.typecheck, /^tsc /);
});
