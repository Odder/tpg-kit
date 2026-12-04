// node --test: tooling/depcruise.cjs (`pnpm test:tooling`). Each test lays out a small workspace
// under the OS temp folder with a copy of this repo's depcruise.cjs and layers.cjs, and runs this
// repo's dependency-cruiser on it. Nothing in it resolves through node_modules (there is none),
// which is exactly the case the two rules below are about.

import assert from 'node:assert/strict';
import { join } from 'node:path';
import { test } from 'node:test';
import { copyFromRepo, repoRoot, runNode, tempDir, write } from './test-helpers.mjs';

const DEPCRUISE = join(repoRoot, 'node_modules', 'dependency-cruiser', 'bin', 'dependency-cruiser.mjs');

/** Lays out `files` ({ path: content }) with the config, runs depcruise; returns path -> rule names. */
function cruise(t, files) {
  const dir = tempDir(t, 'depcruise');
  copyFromRepo(dir, 'tooling/depcruise.cjs', 'tooling/layers.cjs');
  for (const [path, content] of Object.entries(files)) write(dir, path, content);
  // the whole folder, as `pnpm depcruise` cruises `.`
  const r = runNode(DEPCRUISE, ['--config', 'tooling/depcruise.cjs', '--output-type', 'err', '.'], { cwd: dir });
  assert.ok(!/ERROR:/.test(r.out), r.out); // a config that dependency-cruiser refuses
  const errors = new Map();
  // `error <rule>: <from> → <to>`; a cycle prints its path on the lines after the arrow
  for (const m of r.out.matchAll(/^\s*error (\S+): (\S+) →(.*)$/gm)) {
    const list = errors.get(m[2]) ?? [];
    list.push(m[1]);
    errors.set(m[2], list.sort());
  }
  return { r, errors, of: (path) => errors.get(path) ?? [] };
}

const pkg = (name) => JSON.stringify({ name, private: true });

test('unresolved @tpg-kit/<name> imports must name a public workspace package (unknown-tpg-kit-package)', (t) => {
  const { r, of } = cruise(t, {
    'packages/alpha/package.json': pkg('@tpg-kit/alpha'),
    'packages/known/package.json': pkg('@tpg-kit/known'),
    'packages/known/src/index.ts': 'export const k = 1;\n',
    'tooling/tsconfig/package.json': pkg('@tpg-kit/tsconfig'),
    'packages/alpha/src/a.ts': "import '@tpg-kit/nope';\n",
    'packages/alpha/src/b.ts': "import '@tpg-kit/nope/sub';\n",
    'packages/alpha/src/c.ts': "import '@tpg-kit/nope?worker';\n",
    'packages/alpha/src/d.ts': "import '@tpg-kit/nope/sub?worker&inline';\n",
    'packages/alpha/src/e.ts': "import '@tpg-kit/known-not/x?url';\n", // a known name's prefix isn't the name
    // controls: known names with a query pass, in packages/ and in tooling/
    'packages/alpha/src/k.ts': "import '@tpg-kit/known/sub?worker';\n",
    'packages/alpha/src/l.ts': "import '@tpg-kit/known?url';\n",
    'packages/alpha/src/m.ts': "import '@tpg-kit/tsconfig/core.json?raw';\n",
  });
  const show = r.out;
  assert.deepEqual(of('packages/alpha/src/a.ts'), ['not-to-unresolvable', 'unknown-tpg-kit-package'], show);
  assert.deepEqual(of('packages/alpha/src/b.ts'), ['not-to-unresolvable', 'unknown-tpg-kit-package'], show);
  assert.deepEqual(of('packages/alpha/src/c.ts'), ['unknown-tpg-kit-package'], show);
  assert.deepEqual(of('packages/alpha/src/d.ts'), ['unknown-tpg-kit-package'], show);
  assert.deepEqual(of('packages/alpha/src/e.ts'), ['unknown-tpg-kit-package'], show);
  for (const f of ['k', 'l', 'm']) assert.deepEqual(of(`packages/alpha/src/${f}.ts`), [], show);
});

test('our build output (dist/, dist-labs/) is left out, and a real cycle in src/ still fails', (t) => {
  // built chunks import each other in a circle all the time; they aren't source
  const chunk = (other) => `import './${other}.js';\nexport const x = 1;\n`;
  const { r, errors, of } = cruise(t, {
    'apps/cellery/package.json': pkg('@tpg-kit/cellery'),
    'apps/cellery/dist-labs/assets/a.js': chunk('b'),
    'apps/cellery/dist-labs/assets/b.js': chunk('a'),
    'apps/cellery/dist/assets/c.js': chunk('d'),
    'apps/cellery/dist/assets/d.js': chunk('c'),
    'dist-labs/e.js': chunk('f'),
    'dist-labs/f.js': chunk('e'),
    'apps/cellery/src/x.ts': "import './y.ts';\nexport const x = 1;\n",
    'apps/cellery/src/y.ts': "import './x.ts';\nexport const y = 1;\n",
  });
  for (const path of ['apps/cellery/dist-labs/assets/a.js', 'apps/cellery/dist/assets/c.js', 'dist-labs/e.js']) {
    assert.deepEqual(of(path), [], `${path}: ${r.out}`);
  }
  assert.deepEqual(of('apps/cellery/src/x.ts'), ['no-circular'], r.out); // a cycle is reported once
  assert.equal([...errors.values()].flat().length, 1, r.out);
});

test('Node built-ins with a query are built-ins in core runtime files (core-no-node-builtins-with-query)', (t) => {
  const { r, of } = cruise(t, {
    'packages/alpha/package.json': pkg('@tpg-kit/alpha'),
    'packages/browser/package.json': pkg('@tpg-kit/browser'),
    'packages/alpha/src/a.ts': "import 'fs?raw';\n",
    'packages/alpha/src/b.ts': "import 'node:fs?raw';\n",
    'packages/alpha/src/c.ts': "import 'fs/promises?url';\n",
    'packages/alpha/src/d.ts': "import 'node:test?raw';\n", // a node:-only module
    'packages/alpha/src/e.ts': "import 'node:path?worker&inline';\n",
    'packages/alpha/src/f.ts': "import 'node:fs';\n", // the existing rule, still there
    // controls: test code may, an adapter may, and so may a core package's scripts/
    'packages/alpha/src/a.test.ts': "import 'fs?raw';\nimport 'node:fs';\n",
    'packages/alpha/src/h.test-utils.ts': "import 'node:fs?raw';\nimport 'node:fs';\n",
    'packages/alpha/src/__fixtures__/load.ts': "import 'fs/promises?raw';\nimport 'node:fs';\n",
    'packages/alpha/scripts/build.ts': "import 'fs?raw';\n",
    'packages/browser/src/index.ts': "import 'fs?raw';\n",
    'packages/alpha/src/g.ts': "import 'fsevents?raw';\n", // not a built-in: a package that just starts like one
  });
  const show = r.out;
  for (const f of ['a', 'b', 'c', 'd', 'e']) {
    assert.deepEqual(of(`packages/alpha/src/${f}.ts`), ['core-no-node-builtins-with-query'], `${f}: ${show}`);
  }
  assert.deepEqual(of('packages/alpha/src/f.ts'), ['core-no-node-builtins'], show);
  for (const path of [
    'packages/alpha/src/a.test.ts',
    'packages/alpha/src/h.test-utils.ts',
    'packages/alpha/src/__fixtures__/load.ts',
    'packages/alpha/scripts/build.ts',
    'packages/browser/src/index.ts',
    'packages/alpha/src/g.ts',
  ]) {
    assert.deepEqual(of(path), [], `${path}: ${show}`);
  }
});

test("tokens' runtime files import nothing, types included; its tests and vitest.config.ts may (tokens-import-nothing)", (t) => {
  // stand-ins for the npm packages, so these imports resolve and only the layer rule speaks
  const npm = (name) => ({
    [`node_modules/${name}/package.json`]: JSON.stringify({ name, main: 'index.js' }),
    [`node_modules/${name}/index.js`]: 'module.exports = {};\n',
  });
  const { r, of } = cruise(t, {
    ...npm('vitest'),
    ...npm('tailwindcss'),
    ...npm('postcss'),
    'node_modules/vitest/config.js': 'module.exports = {};\n',
    'packages/tokens/package.json': pkg('@tpg-kit/tokens'),
    'packages/base/package.json': pkg('@tpg-kit/base'),
    'packages/base/src/index.ts': 'export const k = 1;\n',
    // runtime files: every import out of the package fails, a type-only one too
    'packages/tokens/src/a.ts': "import 'node:fs';\n",
    'packages/tokens/src/b.ts': "import type { Config } from 'tailwindcss';\nexport type C = Config;\n",
    'packages/tokens/src/c.ts': "import { it } from 'vitest';\nexport const c = it;\n",
    'packages/tokens/src/d.ts': "import { k } from '../../base/src/index.ts';\nexport const d = k;\n",
    'packages/tokens/src/vitest.config.ts': "import 'vitest/config';\n", // only the package's own config is exempt
    'packages/tokens/tailwind.ts': "import 'tailwindcss';\n", // outside src/ is runtime too
    'packages/tokens/scripts/gen.ts': "import 'node:fs';\n", // no scripts/ exemption
    // controls: test code and the package's vitest.config.ts may, and anything may import itself
    'packages/tokens/src/ok.ts': "import { z } from './z.ts';\nexport const ok = z;\n",
    'packages/tokens/src/z.ts': 'export const z = 1;\n',
    'packages/tokens/src/ok.test.ts': "import 'node:fs';\nimport 'vitest';\nimport 'tailwindcss';\nimport 'postcss';\nimport './ok.ts';\n",
    'packages/tokens/src/h.test-utils.ts': "import 'node:fs';\nimport type { Config } from 'tailwindcss';\nexport type H = Config;\n",
    'packages/tokens/src/__fixtures__/load.ts': "import 'node:fs';\n",
    'packages/tokens/vitest.config.ts': "import 'vitest/config';\n",
  });
  const show = r.out;
  for (const f of ['src/a.ts', 'src/b.ts', 'src/c.ts', 'src/d.ts', 'src/vitest.config.ts', 'tailwind.ts', 'scripts/gen.ts']) {
    assert.deepEqual(of(`packages/tokens/${f}`), ['tokens-import-nothing'], `${f}: ${show}`);
  }
  for (const f of ['src/ok.ts', 'src/z.ts', 'src/ok.test.ts', 'src/h.test-utils.ts', 'src/__fixtures__/load.ts', 'vitest.config.ts']) {
    assert.deepEqual(of(`packages/tokens/${f}`), [], `${f}: ${show}`);
  }
});

test('runtime code never imports test code, so it cannot leave its layer through it (no-runtime-imports-test-code)', (t) => {
  const npm = (name) => ({
    [`node_modules/${name}/package.json`]: JSON.stringify({ name, main: 'index.js' }),
    [`node_modules/${name}/index.js`]: 'module.exports = {};\n',
  });
  // The four ways out of a layer, each through a file that the layer rules exempt by its name:
  // a fixture re-exported from the entry, a *.test-utils.ts, the package's vitest.config.ts, a
  // *.test.ts. For tokens, the file behind it imports Tailwind; for a core package, an adapter.
  // `outside(up)` is that import as written from a file `up` folders below the package root.
  const routes = (pkgDir, outside) => ({
    [`${pkgDir}/src/index.ts`]: "export * from './__fixtures__/leak.ts';\n",
    [`${pkgDir}/src/__fixtures__/leak.ts`]: `export * from '${outside(2)}';\n`,
    [`${pkgDir}/src/b.ts`]: "export * from './h.test-utils.ts';\n",
    [`${pkgDir}/src/h.test-utils.ts`]: `export * from '${outside(1)}';\n`,
    [`${pkgDir}/src/c.ts`]: "import config from '../vitest.config.ts';\nexport const c = config;\n",
    [`${pkgDir}/vitest.config.ts`]: `import '${outside(0)}';\nexport default {};\n`,
    [`${pkgDir}/src/d.ts`]: "export * from './x.test.ts';\n",
    [`${pkgDir}/src/x.test.ts`]: `export * from '${outside(1)}';\n`,
  });
  const { r, of } = cruise(t, {
    ...npm('tailwindcss'),
    'node_modules/tailwindcss/colors.js': 'module.exports = {};\n',
    'packages/tokens/package.json': pkg('@tpg-kit/tokens'),
    ...routes('packages/tokens', () => 'tailwindcss/colors.js'),
    'packages/alpha/package.json': pkg('@tpg-kit/alpha'),
    'packages/browser/package.json': pkg('@tpg-kit/browser'),
    'packages/browser/src/index.ts': 'export const b = 1;\n',
    ...routes('packages/alpha', (up) => `${'../'.repeat(up + 1)}browser/src/index.ts`),
    // the other kinds of test code, from runtime files in other layers
    'ui/ui/package.json': pkg('@tpg-kit/ui'),
    'ui/ui/src/a.ts': "export * from './b.spec.ts';\n",
    'ui/ui/src/b.spec.ts': 'export const s = 1;\n',
    'packages/beta/package.json': pkg('@tpg-kit/beta'),
    'packages/beta/src/a.ts': "import './test-setup.ts';\nimport './u.test-utils.mjs';\n",
    'packages/beta/src/test-setup.ts': 'export {};\n',
    'packages/beta/src/u.test-utils.mjs': 'export {};\n',
    'apps/cellery/package.json': pkg('@tpg-kit/cellery'),
    'apps/cellery/src/main.ts': "import '../vitest.config.mjs';\n",
    'apps/cellery/vitest.config.mjs': 'export default {};\n',
    'tooling/scripts/check.mjs': "import './helpers.test.mjs';\n",
    'tooling/scripts/helpers.test.mjs': 'export {};\n',
    // controls: test code may import test code and runtime code; runtime may import runtime
    'packages/beta/src/a.test.ts': "import './u.test-utils.mjs';\nimport './__fixtures__/f.ts';\nimport './a.ts';\n",
    'packages/beta/src/__fixtures__/f.ts': "import '../test-setup.ts';\n",
    'packages/beta/src/plain.ts': "import './a.ts';\n",
  });
  const show = r.out;
  for (const dir of ['packages/tokens', 'packages/alpha']) {
    for (const f of ['src/index.ts', 'src/b.ts', 'src/c.ts', 'src/d.ts']) {
      // a core package's src/c.ts reaches its own vitest.config.ts, outside src/: core-src-stays-in-src too
      const rules = dir === 'packages/alpha' && f === 'src/c.ts' ? ['core-src-stays-in-src', 'no-runtime-imports-test-code'] : ['no-runtime-imports-test-code'];
      assert.deepEqual(of(`${dir}/${f}`), rules, `${dir}/${f}: ${show}`);
    }
    // the test-named files themselves are test code: the layer rules let them through, as before
    for (const f of ['src/__fixtures__/leak.ts', 'src/h.test-utils.ts', 'vitest.config.ts', 'src/x.test.ts']) {
      assert.deepEqual(of(`${dir}/${f}`), [], `${dir}/${f}: ${show}`);
    }
  }
  for (const path of ['ui/ui/src/a.ts', 'apps/cellery/src/main.ts', 'tooling/scripts/check.mjs']) {
    assert.deepEqual(of(path), ['no-runtime-imports-test-code'], `${path}: ${show}`);
  }
  // two imports of test code from one file: reported once per import
  assert.deepEqual(of('packages/beta/src/a.ts'), ['no-runtime-imports-test-code', 'no-runtime-imports-test-code'], show);
  for (const path of ['packages/beta/src/a.test.ts', 'packages/beta/src/__fixtures__/f.ts', 'packages/beta/src/plain.ts']) {
    assert.deepEqual(of(path), [], `${path}: ${show}`);
  }
});

test('the shared test tooling (tooling/vitest/) is test code, whatever its files are called: runtime code never imports it (no-runtime-imports-test-code)', (t) => {
  const { r, of } = cruise(t, {
    'tooling/vitest/package.json': pkg('@tpg-kit/vitest'),
    // the preset and a helper of the kind it holds, neither of them test-named
    'tooling/vitest/solid.ts': 'export const solidTests = () => ({});\n',
    'tooling/vitest/harness.ts': "import './jsdom.test-utils.ts';\nexport const h = 1;\n",
    'tooling/vitest/jsdom.test-utils.ts': 'export {};\n',
    'tooling/vitest-other/package.json': pkg('@tpg-kit/vitest-other'),
    'tooling/vitest-other/x.ts': 'export const x = 1;\n',
    'ui/ui/package.json': pkg('@tpg-kit/ui'),
    // runtime files: by path, and by name with a query (never resolves, so the rule sees the name)
    'ui/ui/src/preset.ts': "import '../../../tooling/vitest/solid.ts';\n",
    'ui/ui/src/raw.ts': "import '@tpg-kit/vitest/solid.ts?raw';\n",
    // the bare name, as a vitest.config.ts imports it: nothing is installed here, so it never resolves
    // either (and not-to-unresolvable reports that too), with a query and without
    'ui/ui/src/bare.ts': "import '@tpg-kit/vitest';\n",
    'ui/ui/src/bare-raw.ts': "import '@tpg-kit/vitest?raw';\n",
    'tooling/scripts/check.mjs': "import '../vitest/harness.ts';\n",
    // controls: test code imports the tooling; a folder whose name only starts the same isn't it
    'ui/ui/vitest.config.ts': "import '../../tooling/vitest/solid.ts';\nexport default {};\n",
    'ui/ui/src/a.test.ts': "import '../../../tooling/vitest/harness.ts';\n",
    'ui/ui/src/other.ts': "import '../../../tooling/vitest-other/x.ts';\nimport '@tpg-kit/vitest-other/x.ts?raw';\n",
  });
  const show = r.out;
  for (const path of ['ui/ui/src/preset.ts', 'ui/ui/src/raw.ts', 'ui/ui/src/bare-raw.ts', 'tooling/scripts/check.mjs']) {
    assert.deepEqual(of(path), ['no-runtime-imports-test-code'], `${path}: ${show}`);
  }
  assert.deepEqual(of('ui/ui/src/bare.ts'), ['no-runtime-imports-test-code', 'not-to-unresolvable'], show);
  // the tooling's own files are test code too, so one may import a test-named helper
  for (const path of ['tooling/vitest/harness.ts', 'ui/ui/vitest.config.ts', 'ui/ui/src/a.test.ts', 'ui/ui/src/other.ts']) {
    assert.deepEqual(of(path), [], `${path}: ${show}`);
  }
});

test('an adapter never imports another adapter, by path or by name; its test files may (adapter-no-other-adapter)', (t) => {
  const { r, of } = cruise(t, {
    'packages/browser/package.json': pkg('@tpg-kit/browser'),
    'packages/browser/src/index.ts': 'export const b = 1;\n',
    'packages/geo-wasm/package.json': pkg('@tpg-kit/geo-wasm'),
    'packages/geo-wasm/src/index.ts': 'export const w = 1;\n',
    'packages/geo-wasm/src/wasm/helper.ts': "import '../index.ts';\nexport const h = 1;\n",
    'packages/geo-gpu/package.json': pkg('@tpg-kit/geo-gpu'),
    'packages/geo-gpu/src/index.ts': 'export const g = 1;\n',
    'packages/client/package.json': pkg('@tpg-kit/client'),
    'packages/client/src/index.ts': 'export const c = 1;\n',
    'packages/geo/package.json': pkg('@tpg-kit/geo'),
    'packages/geo/src/index.ts': 'export const geo = 1;\n',
    // by path: relative imports into another adapter
    'packages/browser/src/a.ts': "import '../../geo-wasm/src/index.ts';\n",
    'packages/browser/src/datasets/b.ts': "import '../../../geo-wasm/src/wasm/helper.ts';\n",
    'packages/client/src/c.ts': "import '../../browser/src/index.ts';\n",
    'packages/geo-wasm/src/g.ts': "import '../../geo-gpu/src/index.ts';\n",
    // by name: specifiers that never resolve (a Vite query), which the rule sees as written
    'packages/browser/src/d.ts': "import '@tpg-kit/geo-wasm?url';\n",
    'packages/browser/src/e.ts': "import '@tpg-kit/client/sub?worker';\n",
    // controls: itself (by path and by name), a core package, and its test files
    'packages/browser/src/self.ts': "import './index.ts';\nimport '@tpg-kit/browser/storage?url';\n",
    'packages/geo-wasm/src/wasm/self.ts': "import '../index.ts';\nimport '@tpg-kit/geo-wasm?url';\n",
    'packages/browser/src/core.ts': "import '../../geo/src/index.ts';\n",
    'packages/browser/src/x.test.ts': "import '../../geo-wasm/src/index.ts';\nimport '@tpg-kit/client?url';\n",
    'packages/browser/src/h.test-utils.ts': "import '../../geo-wasm/src/index.ts';\n",
    'packages/browser/src/__fixtures__/f.ts': "import '../../../geo-wasm/src/index.ts';\n",
  });
  const show = r.out;
  for (const path of [
    'packages/browser/src/a.ts',
    'packages/browser/src/datasets/b.ts',
    'packages/client/src/c.ts',
    'packages/geo-wasm/src/g.ts',
    'packages/browser/src/d.ts',
    'packages/browser/src/e.ts',
  ]) {
    assert.deepEqual(of(path), ['adapter-no-other-adapter'], `${path}: ${show}`);
  }
  for (const path of [
    'packages/geo-wasm/src/wasm/helper.ts',
    'packages/browser/src/self.ts',
    'packages/geo-wasm/src/wasm/self.ts',
    'packages/browser/src/core.ts',
    'packages/browser/src/x.test.ts',
    'packages/browser/src/h.test-utils.ts',
    'packages/browser/src/__fixtures__/f.ts',
  ]) {
    assert.deepEqual(of(path), [], `${path}: ${show}`);
  }
});

test("a core package's runtime files never import its own files outside src/; its tests may (core-src-stays-in-src)", (t) => {
  const npm = (name) => ({
    [`node_modules/${name}/package.json`]: JSON.stringify({ name, main: 'index.js' }),
    [`node_modules/${name}/index.js`]: 'module.exports = {};\n',
  });
  const { r, of } = cruise(t, {
    ...npm('vitest'),
    'node_modules/vitest/config.js': 'module.exports = {};\n',
    'packages/alpha/package.json': pkg('@tpg-kit/alpha'),
    'packages/browser/package.json': pkg('@tpg-kit/browser'),
    'packages/browser/src/index.ts': 'export const b = 1;\n',
    // the way out: src/ re-exports scripts/, which imports an adapter and Node, and no rule sees it
    'packages/alpha/src/index.ts': "export * from '../scripts/x.ts';\n",
    'packages/alpha/scripts/x.ts': "import 'node:fs';\nexport * from '../../browser/src/index.ts';\n",
    // its other files outside src/: data, the package.json, a file at the package root, its config
    'packages/alpha/src/data.ts': "import table from '../data/table.json';\nexport const t = table;\n",
    'packages/alpha/data/table.json': '{}\n',
    'packages/alpha/src/meta.ts': "import meta from '../package.json';\nexport const m = meta;\n",
    'packages/alpha/src/deep/root.ts': "import { r } from '../../root.ts';\nexport const x = r;\n",
    'packages/alpha/root.ts': 'export const r = 1;\n',
    // controls: its own src/, its tests, helpers and fixtures, another core package's src/, an
    // adapter's own scripts/, and the scripts/ file itself (not a runtime file)
    'packages/alpha/src/ok.ts': "import { t } from './data.ts';\nexport const ok = t;\n",
    'packages/alpha/src/x.test.ts': "import '../scripts/x.ts';\nimport '../data/table.json';\n",
    'packages/alpha/src/h.test-utils.ts': "export * from '../scripts/x.ts';\n",
    'packages/alpha/src/__fixtures__/f.ts': "import '../../data/table.json';\n",
    'packages/beta/package.json': pkg('@tpg-kit/beta'),
    'packages/beta/src/index.ts': "export * from '../../alpha/src/ok.ts';\n",
    'packages/browser/src/run.ts': "export * from '../scripts/build.ts';\n",
    'packages/browser/scripts/build.ts': 'export const s = 1;\n',
  });
  const show = r.out;
  for (const f of ['index.ts', 'data.ts', 'meta.ts', 'deep/root.ts']) {
    assert.deepEqual(of(`packages/alpha/src/${f}`), ['core-src-stays-in-src'], `${f}: ${show}`);
  }
  for (const path of [
    'packages/alpha/src/ok.ts',
    'packages/alpha/src/x.test.ts',
    'packages/alpha/src/h.test-utils.ts',
    'packages/alpha/src/__fixtures__/f.ts',
    'packages/beta/src/index.ts',
    'packages/browser/src/run.ts',
    'packages/alpha/scripts/x.ts', // the gap this rule closes: nothing flags the file outside src/ itself
  ]) {
    assert.deepEqual(of(path), [], `${path}: ${show}`);
  }
});

test("only the gallery imports a package's gallery, by path or by name (gallery-only-from-the-gallery)", (t) => {
  const { r, of } = cruise(t, {
    'ui/ui/package.json': pkg('@tpg-kit/ui'),
    'ui/ui/src/index.ts': 'export const Button = () => null;\n',
    'ui/ui/src/gallery-entry.ts': 'export type GalleryEntry = { id: string };\n',
    'ui/ui/src/gallery.tsx': "import { Button } from './index.ts';\nexport const gallery = [Button];\n",
    'ui/ui/src/gallery/more.tsx': 'export const more = 1;\n',
    'ui/shell/package.json': pkg('@tpg-kit/shell'),
    'ui/shell/src/index.ts': 'export const ShellApp = () => null;\n',
    'apps/cellery/package.json': pkg('cellery'),
    'tools/demo/package.json': pkg('@tpg-kit/tool-demo'),
    'tools/gallery/package.json': pkg('@tpg-kit/tool-gallery'),
    'apps/gallery/package.json': pkg('gallery'),
    // a site, a tool and a package's runtime files: by path, and by name (a query keeps it as written)
    'apps/cellery/src/main.ts': "import '../../../ui/ui/src/gallery.tsx';\n",
    'apps/cellery/src/named.ts': "import '@tpg-kit/ui/gallery?raw';\n",
    'tools/demo/src/tool.ts': "import '@tpg-kit/shell/gallery/part?url';\n",
    'tools/demo/src/split.ts': "import '../../../ui/ui/src/gallery/more.tsx';\n",
    'ui/ui/src/Button.ts': "import './gallery.tsx';\n",
    'ui/shell/src/frame.ts': "export * from '../../ui/src/gallery.tsx';\n",
    // controls: the gallery files (and their tests), the gallery tool and site, and the names that
    // only start like a gallery (gallery-entry, the tool's own package)
    'ui/ui/src/gallery.test.ts': "import './gallery.tsx';\nimport './gallery/more.tsx';\n",
    'ui/ui/src/gallery/index.tsx': "import '../gallery.tsx';\n",
    'ui/shell/src/gallery.tsx': "import '../../ui/src/gallery.tsx';\nimport '@tpg-kit/ui/gallery?raw';\n",
    'tools/gallery/src/entries.ts': "import '../../../ui/ui/src/gallery.tsx';\nimport '@tpg-kit/shell/gallery?raw';\n",
    'tools/gallery/src/entries.test.ts': "import '../../../ui/shell/src/gallery.tsx';\n",
    'apps/gallery/src/main.ts': "import '../../../ui/ui/src/gallery/more.tsx';\nimport '@tpg-kit/ui/gallery?url';\n",
    'ui/ui/src/Card.ts': "import './gallery-entry.ts';\n",
    'apps/cellery/src/types.ts': "import '@tpg-kit/ui/gallery-entry?raw';\n",
  });
  const show = r.out;
  for (const path of [
    'apps/cellery/src/main.ts',
    'apps/cellery/src/named.ts',
    'tools/demo/src/tool.ts',
    'tools/demo/src/split.ts',
    'ui/ui/src/Button.ts',
    'ui/shell/src/frame.ts',
  ]) {
    assert.deepEqual(of(path), ['gallery-only-from-the-gallery'], `${path}: ${show}`);
  }
  for (const path of [
    'ui/ui/src/gallery.tsx',
    'ui/ui/src/gallery.test.ts',
    'ui/ui/src/gallery/index.tsx',
    'ui/shell/src/gallery.tsx',
    'tools/gallery/src/entries.ts',
    'tools/gallery/src/entries.test.ts',
    'apps/gallery/src/main.ts',
    'ui/ui/src/Card.ts',
    'apps/cellery/src/types.ts',
  ]) {
    assert.deepEqual(of(path), [], `${path}: ${show}`);
  }
});

test("an app never imports another app, but the Worker reads Cellery's server list (app-no-other-app, app-worker-only-cellery-servers, D72)", (t) => {
  const { r, of } = cruise(t, {
    'apps/cellery/package.json': pkg('cellery'),
    'apps/cellery/src/servers.ts': 'export const s = 1;\n',
    'apps/cellery/src/site.config.ts': 'export const c = 1;\n',
    'apps/gallery/package.json': pkg('gallery'),
    'apps/gallery/src/main.ts': 'export const g = 1;\n',
    'apps/worker/package.json': pkg('worker'),
    'apps/worker/src/index.ts': 'export const w = 1;\n',
    // the one edge D72 allows: the Worker to Cellery's server list
    'apps/worker/src/lib/servers.ts': "import '../../../cellery/src/servers.ts';\n",
    // the Worker to anything else of Cellery's, or to another app, by path or by name
    'apps/worker/src/a.ts': "import '../../cellery/src/site.config.ts';\n",
    'apps/worker/src/b.ts': "import '../../gallery/src/main.ts';\n",
    'apps/worker/test/c.test.ts': "import '../../cellery/src/site.config.ts';\n",
    'apps/worker/src/d.ts': "import 'cellery/site?url';\n",
    // any other app to another app, Cellery's server list included
    'apps/gallery/src/e.ts': "import '../../cellery/src/servers.ts';\n",
    'apps/cellery/src/f.ts': "import '../../worker/src/index.ts';\n",
    'apps/gallery/src/g.ts': "import 'worker?url';\n",
    // controls: an app's own files, by path and by name
    'apps/cellery/src/self.ts': "import './servers.ts';\nimport 'cellery/servers?url';\n",
    'apps/worker/src/self.ts': "import './index.ts';\nimport 'worker/x?url';\n",
  });
  const show = r.out;
  assert.deepEqual(of('apps/worker/src/lib/servers.ts'), [], show);
  for (const path of ['apps/worker/src/a.ts', 'apps/worker/src/b.ts', 'apps/worker/test/c.test.ts', 'apps/worker/src/d.ts']) {
    assert.deepEqual(of(path), ['app-worker-only-cellery-servers'], `${path}: ${show}`);
  }
  for (const path of ['apps/gallery/src/e.ts', 'apps/cellery/src/f.ts', 'apps/gallery/src/g.ts']) {
    assert.deepEqual(of(path), ['app-no-other-app'], `${path}: ${show}`);
  }
  for (const path of ['apps/cellery/src/self.ts', 'apps/worker/src/self.ts']) assert.deepEqual(of(path), [], `${path}: ${show}`);
});
