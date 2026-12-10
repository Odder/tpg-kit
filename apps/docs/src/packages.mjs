// The toolkit's packages, read from packages/*/package.json at every build: the API reference (astro.config.mjs) and
// the architecture page's map (components/PackageMap.astro) are both made from this, so neither can fall behind the
// code.

import { existsSync, readdirSync, readFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { fileURLToPath } from 'node:url';

// Which packages are adapters, and which is a layer of its own (tokens): the repo's one list, tooling/layers.cjs.
// (Loaded through createRequire's function rather than a `require`, which TypeScript would follow and check that
// file as this app's own code.)
/** @type {{ ADAPTERS: string[], OWN_LAYER: string[] }} */
const { ADAPTERS, OWN_LAYER } = createRequire(import.meta.url)('../../../tooling/layers.cjs');

/** The repo's packages/ folder, found from this file's own place (apps/docs/src/), never from the current folder. */
export const PACKAGES_DIR = new URL('../../../packages/', import.meta.url);

/**
 * @typedef {object} Entry One TypeScript entry point of a package's `exports`.
 * @property {string} importPath how it's imported: `@tpg-kit/browser`, `@tpg-kit/browser/storage`
 * @property {string} file its source file, absolute, with forward slashes
 *
 * @typedef {object} Package
 * @property {string} folder its folder in packages/: `geo`
 * @property {string} name its name: `@tpg-kit/geo`
 * @property {string} description its package.json's description
 * @property {string} github where its code is on GitHub
 * @property {'core' | 'adapter' | 'tokens'} layer its layer (docs/architecture.md, "Layers and dependency rules")
 * @property {string[]} dependencies the other packages it depends on, by folder, sorted
 * @property {number} depth 0 when it depends on no other package, else 1 + its deepest dependency's
 * @property {Entry[]} entries its TypeScript entry points, `.` first
 * @property {string[]} otherExports its other exports, by import path: data and CSS (`@tpg-kit/geodata/data/*`)
 * @property {string} tsconfig the tsconfig its entry points compile with, absolute
 */

/** A path with forward slashes: TypeDoc and Astro take either, and the output is the same on every system. */
const slashes = (/** @type {string} */ path) => path.replaceAll('\\', '/');

/**
 * The TypeScript entry points in an `exports` map. CSS and data (`./tokens.css`, `./data/*`) aren't code, so they're
 * left out. An entry's value is a path, or conditions whose first `.ts` path is taken.
 * @param {string} name the package's name
 * @param {Record<string, unknown> | string | undefined} exports
 * @returns {{ importPath: string, path: string }[]}
 */
export function typeScriptEntries(name, exports) {
  const map = typeof exports === 'string' ? { '.': exports } : (exports ?? {});
  /** @type {(value: unknown) => string[]} */
  const leaves = (value) => (typeof value === 'string' ? [value] : value && typeof value === 'object' ? Object.values(value).flatMap(leaves) : []);
  return Object.entries(map).flatMap(([subpath, value]) => {
    const path = leaves(value).find((p) => /\.tsx?$/.test(p));
    if (!subpath.startsWith('.') || subpath.includes('*') || !path) return [];
    return [{ importPath: subpath === '.' ? name : `${name}${subpath.slice(1)}`, path }];
  });
}

/**
 * Each package's depth: 0 with no dependency on another package, else 1 + its deepest dependency's.
 * @param {Map<string, string[]>} dependencies each package's dependencies, by folder
 * @returns {Map<string, number>}
 */
export function depths(dependencies) {
  /** @type {Map<string, number>} */
  const depth = new Map();
  /** @type {(folder: string, path: string[]) => number} */
  const of = (folder, path) => {
    const known = depth.get(folder);
    if (known !== undefined) return known;
    if (path.includes(folder)) throw new Error(`packages depend on each other in a cycle: ${[...path, folder].join(' → ')}`);
    const deps = dependencies.get(folder) ?? [];
    const d = deps.length === 0 ? 0 : 1 + Math.max(...deps.map((dep) => of(dep, [...path, folder])));
    depth.set(folder, d);
    return d;
  };
  for (const folder of dependencies.keys()) of(folder, []);
  return depth;
}

/**
 * Every package in packages/, sorted by folder.
 * @param {URL} [dir]
 * @returns {Package[]}
 */
export function readPackages(dir = PACKAGES_DIR) {
  const read = readdirSync(dir, { withFileTypes: true })
    .filter((entry) => entry.isDirectory() && existsSync(new URL(`${entry.name}/package.json`, dir)))
    .map((entry) => ({
      folder: entry.name,
      json: JSON.parse(readFileSync(new URL(`${entry.name}/package.json`, dir), 'utf8')),
    }))
    .sort((a, b) => a.folder.localeCompare(b.folder));
  const folderOf = new Map(read.map((p) => [p.json.name, p.folder]));
  // the packages a package needs to run: its dependencies and peers (a devDependency is only for its tests)
  const dependencies = new Map(
    read.map((p) => [
      p.folder,
      Object.keys({ ...p.json.dependencies, ...p.json.peerDependencies })
        .flatMap((name) => folderOf.get(name) ?? [])
        .sort(),
    ]),
  );
  const depth = depths(dependencies);
  return read.map(({ folder, json }) => {
    const packageDir = new URL(`${folder}/`, dir);
    const entries = typeScriptEntries(json.name, json.exports).map((e) => ({
      importPath: e.importPath,
      file: slashes(fileURLToPath(new URL(e.path, packageDir))),
    }));
    const otherExports = Object.keys(typeof json.exports === 'object' ? json.exports : {})
      .filter((subpath) => subpath.startsWith('.'))
      .map((subpath) => (subpath === '.' ? json.name : `${json.name}${subpath.slice(1)}`))
      .filter((importPath) => !entries.some((e) => e.importPath === importPath));
    // tsconfig.json leaves out the test helpers (*.test-utils.ts), and a few are entry points (./contract,
    // ./testing/seeded-stream), so a package with one is read with tsconfig.test.json, which holds every file
    const forTests = entries.some((e) => e.file.endsWith('.test-utils.ts'));
    return {
      folder,
      name: json.name,
      description: json.description ?? '',
      github: `https://github.com/Odder/tpg-kit/tree/main/packages/${folder}`,
      layer: ADAPTERS.includes(folder) ? 'adapter' : OWN_LAYER.includes(folder) ? 'tokens' : 'core',
      dependencies: dependencies.get(folder) ?? [],
      depth: depth.get(folder) ?? 0,
      entries,
      otherExports,
      tsconfig: slashes(fileURLToPath(new URL(forTests ? 'tsconfig.test.json' : 'tsconfig.json', packageDir))),
    };
  });
}
