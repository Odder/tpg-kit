// No main entry ships the gallery: every entry of @tpg-kit/ui, map,
// widgets and shell but `./gallery` reaches no package's gallery file (src/gallery.tsx or
// src/gallery/) and names no `@tpg-kit/<pkg>/gallery` entry, so a site's bundle carries the entries
// only when it lists this tool (whose pages load them lazily). The walk follows relative imports and
// package-name ones (`@tpg-kit/<pkg>[/<entry>]`, through each workspace package's `exports`),
// static, dynamic, side-effect and type-only alike, across packages. ui/ui's type-only
// gallery-entry.ts is the contract, not an entry, and may be reached.
//
// Known limits (D26): a specifier built at run time, require(), a `new URL(…, import.meta.url)` and
// a Worker aren't followed; nor are `exports` patterns (`./data/*`), which no ui package uses. The
// imports are found by pattern, not parsed; depcruise's gallery-only-from-the-gallery is the parsed
// check (no file but the gallery's imports a gallery file or names a ./gallery subpath).
import { existsSync, readdirSync, readFileSync, statSync } from 'node:fs';
import { dirname, join, relative, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';
import { withoutComments } from '../../../tooling/vitest/gallery.test-utils';

const REPO = resolve(dirname(fileURLToPath(import.meta.url)), '..', '..', '..');
const rel = (f: string) => relative(REPO, f).split('\\').join('/');

/** Every workspace package in packages/, ui/ and tools/, by name: its folder and its exports. */
const PACKAGES = new Map<string, { dir: string; exports: Record<string, unknown> }>();
for (const area of ['packages', 'ui', 'tools'])
  for (const name of readdirSync(join(REPO, area))) {
    const json = join(REPO, area, name, 'package.json');
    if (!existsSync(json)) continue;
    const pkg = JSON.parse(readFileSync(json, 'utf8')) as { name: string; exports?: unknown };
    const exp = typeof pkg.exports === 'string' ? { '.': pkg.exports } : ((pkg.exports ?? {}) as Record<string, unknown>);
    PACKAGES.set(pkg.name, { dir: join(REPO, area, name), exports: exp });
  }

const THE_FOUR = ['@tpg-kit/ui', '@tpg-kit/map', '@tpg-kit/widgets', '@tpg-kit/shell'];

/** A package-name import → the file its `exports` entry points at, or null (not ours, or a pattern). */
function resolvePackageImport(spec: string): string | null {
  const m = /^(@tpg-kit\/[^/]+)(\/.+)?$/.exec(spec.replace(/\?.*$/, ''));
  const pkg = m && PACKAGES.get(m[1]);
  if (!m || !pkg) return null;
  let target: unknown = pkg.exports[m[2] ? `.${m[2]}` : '.'];
  while (target && typeof target === 'object') target = (target as Record<string, unknown>).import ?? (target as Record<string, unknown>).default;
  return typeof target === 'string' ? resolve(pkg.dir, target) : null;
}

/** The specifiers a module imports or re-exports (static, dynamic, side-effect, type-only), comments aside. */
export function importsOf(text: string): string[] {
  const code = withoutComments(text);
  return [...code.matchAll(/(?:\bfrom\s*|\bimport\s*\(\s*|\bimport\s+)['"]([^'"]+)['"]/g)].map((m) => m[1]);
}

/** A package's gallery file: src/gallery.tsx (or .ts) or anything under src/gallery/. */
export const isGalleryFile = (file: string) => /(^|\/)src\/gallery(\.tsx?$|\/)/.test(rel(file));
/** A `./gallery` entry named by package: `@tpg-kit/<pkg>/gallery[/…]`. */
export const isGallerySpec = (spec: string) => /^@tpg-kit\/[^/]+\/gallery(\/|$)/.test(spec.replace(/\?.*$/, ''));

const CODE = /\.(tsx?|mts|mjs|js)$/;
const fileFor = (base: string) =>
  [base, `${base}.ts`, `${base}.tsx`, join(base, 'index.ts'), join(base, 'index.tsx')].find((c) => existsSync(c) && statSync(c).isFile()) ?? null;

/** Every file the entries reach, and every gallery entry named on the way (`file → spec`). */
export function walk(entries: readonly string[]): { files: Set<string>; gallerySpecs: string[] } {
  const files = new Set<string>();
  const gallerySpecs: string[] = [];
  const visit = (file: string) => {
    if (files.has(file)) return;
    files.add(file);
    if (!CODE.test(file)) return;
    for (const spec of importsOf(readFileSync(file, 'utf8'))) {
      if (isGallerySpec(spec)) gallerySpecs.push(`${rel(file)} → ${spec}`);
      const target = spec.startsWith('.') ? fileFor(resolve(dirname(file), spec.replace(/\?.*$/, ''))) : resolvePackageImport(spec);
      if (target) visit(target);
    }
  };
  for (const e of entries) visit(e);
  return { files, gallerySpecs };
}

/** Every entry of the four packages but ./gallery (and their CSS, which imports no code). */
function mainEntries(): string[] {
  return THE_FOUR.flatMap((name) => {
    const pkg = PACKAGES.get(name);
    if (!pkg) throw new Error(`${name} isn't a workspace package`);
    return Object.entries(pkg.exports)
      .filter(([key, target]) => key !== './gallery' && typeof target === 'string' && CODE.test(target))
      .map(([, target]) => resolve(pkg.dir, target as string));
  });
}

describe('no main entry ships the gallery', () => {
  it('every entry of ui, map, widgets and shell but ./gallery reaches no gallery file and names no ./gallery', () => {
    const entries = mainEntries();
    const { files, gallerySpecs } = walk(entries);
    expect([...files].filter(isGalleryFile).map(rel)).toEqual([]);
    expect(gallerySpecs).toEqual([]);
    // It did walk: every package's root and other entries, across packages, the contract included.
    const reached = [...files].map(rel);
    expect(entries.length).toBeGreaterThanOrEqual(16);
    for (const f of [
      'ui/ui/src/index.ts',
      'ui/ui/src/gallery-entry.ts',
      'ui/map/src/Map.tsx',
      'ui/widgets/src/services.tsx',
      'ui/shell/src/ShellApp.tsx',
      'ui/shell/src/settings/index.ts',
      'packages/client/src/index.ts',
    ])
      expect(reached).toContain(f);
  });

  it('each of the four packages has a ./gallery entry, at src/gallery.tsx', () => {
    for (const name of THE_FOUR) expect(PACKAGES.get(name)?.exports['./gallery']).toBe('./src/gallery.tsx');
  });
});

describe('the walk sees what it looks for', () => {
  it('the gallery tool reaches every package’s gallery file, by its ./gallery entry', () => {
    const { files, gallerySpecs } = walk([join(REPO, 'tools/gallery/src/entries.ts')]);
    expect([...files].filter(isGalleryFile).map(rel).sort()).toEqual([
      'ui/map/src/gallery.tsx',
      'ui/shell/src/gallery.tsx',
      'ui/ui/src/gallery.tsx',
      'ui/widgets/src/gallery.tsx',
    ]);
    expect(gallerySpecs.sort()).toEqual(['map', 'shell', 'ui', 'widgets'].map((p) => `tools/gallery/src/entries.ts → @tpg-kit/${p}/gallery`));
  });

  it('a gallery file, a folder of them and a ./gallery spec; not the contract, a test or another entry', () => {
    expect(isGalleryFile(join(REPO, 'ui/map/src/gallery.tsx'))).toBe(true);
    expect(isGalleryFile(join(REPO, 'ui/widgets/src/gallery/inputs.tsx'))).toBe(true);
    expect(isGalleryFile(join(REPO, 'ui/ui/src/gallery-entry.ts'))).toBe(false);
    expect(isGalleryFile(join(REPO, 'ui/ui/src/gallery.test.ts'))).toBe(false);
    expect(isGallerySpec('@tpg-kit/widgets/gallery')).toBe(true);
    expect(isGallerySpec('@tpg-kit/widgets/gallery/inputs')).toBe(true);
    expect(isGallerySpec('@tpg-kit/widgets/mock')).toBe(false);
    expect(isGallerySpec('@tpg-kit/tool-gallery')).toBe(false);
  });

  it('every kind of import, but not one in a comment', () => {
    const code = [
      "import { a } from './a';",
      "import type { B } from '@tpg-kit/ui';",
      "export type { C } from './c';",
      "export * from './d';",
      "import './e.css';",
      "const f = () => import('@tpg-kit/map/gallery');",
      "// import { g } from './g';",
      "/* import { h } from './h'; */",
      // a "/*" in a line comment starts no block comment: the import after it counts
      '// mirrors the cases (src/*.cases.test-utils.tsx)',
      "import { i } from './i';",
      '/** a doc comment */',
    ].join('\n');
    expect(importsOf(code)).toEqual(['./a', '@tpg-kit/ui', './c', './d', './e.css', '@tpg-kit/map/gallery', './i']);
  });
});
