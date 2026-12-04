// The entries (D39): `.` (the widgets), `./mock` (createMockServices), `./leaderboard.css` and
// `./gallery` (tools/gallery's no-ship test proves no main entry reaches it).
// `@tpg-kit/widgets` never loads a mock, its own or another package's, so a site's production bundle
// doesn't carry one; and the mock's runtime files import no test code. The walk follows relative
// imports AND package-name ones (`@tpg-kit/<pkg>[/<entry>]`, through each workspace package's
// `exports`, this one's included), across packages, so neither `../mock` nor `@tpg-kit/widgets/mock`
// nor `@tpg-kit/client/mock` gets past it. (depcruise and tsc don't check this: both are legal imports.)
import { existsSync, readdirSync, readFileSync, statSync } from 'node:fs';
import { dirname, join, relative, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';

const SRC = dirname(fileURLToPath(import.meta.url));
const PKG = resolve(SRC, '..');
const REPO = resolve(PKG, '..', '..');
const rel = (f: string) => relative(REPO, f).replace(/\\/g, '/');

/** Every workspace package in packages/ and ui/, by name: its folder and its exports. */
const PACKAGES = new Map<string, { dir: string; exports: Record<string, unknown> }>();
for (const area of ['packages', 'ui'])
  for (const name of readdirSync(join(REPO, area))) {
    const json = join(REPO, area, name, 'package.json');
    if (!existsSync(json)) continue;
    const pkg = JSON.parse(readFileSync(json, 'utf8')) as { name: string; exports?: unknown };
    const exp = typeof pkg.exports === 'string' ? { '.': pkg.exports } : ((pkg.exports ?? {}) as Record<string, unknown>);
    PACKAGES.set(pkg.name, { dir: join(REPO, area, name), exports: exp });
  }

/** A package-name import → the file its `exports` entry points at, or null (not a workspace package). */
export function resolvePackageImport(spec: string): string | null {
  const m = /^(@tpg-kit\/[^/]+)(\/.+)?$/.exec(spec.replace(/\?.*$/, ''));
  if (!m) return null;
  const pkg = PACKAGES.get(m[1]);
  if (!pkg) return null;
  let target: unknown = pkg.exports[m[2] ? `.${m[2]}` : '.'];
  while (target && typeof target === 'object') target = (target as Record<string, unknown>).import ?? (target as Record<string, unknown>).default;
  if (typeof target !== 'string') throw new Error(`${spec}: no such entry in ${m[1]}'s exports`);
  return resolve(pkg.dir, target);
}

/** The specifiers a module imports or re-exports (static, dynamic, side-effect), comments aside. */
export function importsOf(text: string): string[] {
  const code = text.replace(/\/\*[\s\S]*?\*\//g, '').replace(/(^|[^:'"`\\])\/\/.*$/gm, '$1');
  return [...code.matchAll(/(?:\bfrom\s*|\bimport\s*\(\s*|\bimport\s+)['"]([^'"]+)['"]/g)].map((m) => m[1]);
}

/** An entry that is a mock: a package's `./mock` entry, or a file under a package's src/mock/. */
export const isMockFile = (file: string) => /(^|\/)src\/mock\//.test(rel(file));
export const isMockEntry = (spec: string) => /^@tpg-kit\/[^/]+\/mock(\/|$)/.test(spec.replace(/\?.*$/, ''));

const CODE = /\.(tsx?|mts|mjs|js)$/;
const fileFor = (base: string) =>
  [base, `${base}.ts`, `${base}.tsx`, join(base, 'index.ts'), join(base, 'index.tsx')].find((c) => existsSync(c) && statSync(c).isFile()) ?? null;

/** Every file a module reaches, and every mock entry named on the way. Package imports outside the workspace are leaves. */
function graph(entry: string): { files: Set<string>; mockSpecs: string[] } {
  const files = new Set<string>();
  const mockSpecs: string[] = [];
  const visit = (file: string) => {
    if (files.has(file)) return;
    files.add(file);
    if (!CODE.test(file)) return;
    for (const spec of importsOf(readFileSync(file, 'utf8'))) {
      if (isMockEntry(spec)) mockSpecs.push(`${rel(file)} → ${spec}`);
      let target: string | null;
      if (spec.startsWith('.')) {
        target = fileFor(resolve(dirname(file), spec.replace(/\?.*$/, '')));
        if (!target) {
          // inside this package every import must resolve; elsewhere a generated or asset import is a leaf
          if (rel(file).startsWith('ui/widgets/')) throw new Error(`${rel(file)} imports ${spec}, which doesn't resolve`);
          continue;
        }
      } else {
        target = resolvePackageImport(spec);
        if (!target) continue;
      }
      visit(target);
    }
  };
  visit(entry);
  return { files, mockSpecs };
}

describe('the entries', () => {
  it('are the widgets, the mock, the board’s CSS and the gallery', () => {
    const pkg = JSON.parse(readFileSync(join(PKG, 'package.json'), 'utf8')) as { exports: Record<string, string> };
    expect(pkg.exports).toEqual({
      '.': './src/index.ts',
      './mock': './src/mock/index.ts',
      './leaderboard.css': './src/leaderboard.css',
      './gallery': './src/gallery.tsx',
    });
  });

  it('@tpg-kit/widgets reaches no mock, by a relative path or by a package name, in any package', () => {
    const main = graph(join(SRC, 'index.ts'));
    expect([...main.files].filter(isMockFile).map(rel)).toEqual([]);
    expect(main.mockSpecs).toEqual([]);
    // it does walk across packages: the services' types come from the client, the pilots from fairdraw, geo and ui
    const reached = [...main.files].map(rel);
    for (const f of ['ui/widgets/src/services.tsx', 'packages/client/src/index.ts', 'packages/fairdraw/src/index.ts', 'ui/ui/src/index.ts'])
      expect(reached).toContain(f);
  });

  it('the mock imports no test code, in any package it reaches', () => {
    const mock = graph(join(SRC, 'mock', 'index.ts'));
    const reached = [...mock.files].map(rel);
    expect(reached.filter((f) => /\.test(?:-utils)?\.[^/]+$|(^|\/)__fixtures__\//.test(f))).toEqual([]);
    expect(reached.filter((f) => f.startsWith('ui/widgets/')).sort()).toEqual([
      'ui/widgets/src/mock/data.ts',
      'ui/widgets/src/mock/index.ts',
      'ui/widgets/src/services.tsx',
    ]);
    expect(reached).toContain('packages/client/src/mock/index.ts');
  });
});

describe('the checks see what they look for', () => {
  it('a mock entry by package name, this package’s and another’s, and a file under src/mock/', () => {
    expect(isMockEntry('@tpg-kit/widgets/mock')).toBe(true);
    expect(isMockEntry('@tpg-kit/client/mock')).toBe(true);
    expect(isMockEntry('@tpg-kit/client/mock/seed')).toBe(true);
    expect(isMockEntry('@tpg-kit/client')).toBe(false);
    expect(isMockEntry('@tpg-kit/browser/datasets')).toBe(false);
    expect(rel(resolvePackageImport('@tpg-kit/widgets/mock')!)).toBe('ui/widgets/src/mock/index.ts');
    expect(isMockFile(resolvePackageImport('@tpg-kit/client/mock')!)).toBe(true);
    expect(resolvePackageImport('solid-js')).toBeNull();
  });

  it('every way of importing, and not a comment', () => {
    const text = [
      "import { a } from './a';",
      "import type { B } from '@tpg-kit/client/mock';",
      "export { c } from '../c';",
      "import './side-effect';",
      "const d = await import('@tpg-kit/widgets/mock');",
      "// import { e } from '@tpg-kit/e/mock';",
      "/* export { f } from './f'; */",
      "const url = 'https://api.drand.sh'; import { g } from './g';",
    ].join('\n');
    expect(importsOf(text)).toEqual(['./a', '@tpg-kit/client/mock', '../c', './side-effect', '@tpg-kit/widgets/mock', './g']);
  });
});
