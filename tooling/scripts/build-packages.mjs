#!/usr/bin/env node
// Builds the public packages (D85) to packages/<name>/dist, for publishing only: in the workspace, everything reads
// their source (D7). `pnpm check:publish` and `pnpm release:publish` run it; on its own, it's `pnpm build:packages`.
//
// One run of the repo's TypeScript writes every module the published entries (publishConfig.exports) reach, and its
// types, as ES modules, file for file. Nothing is bundled, and there are no source maps: the output reads like the
// source, comments included. Two things in it wouldn't work outside this repo, so `portable` mends them.

import { spawnSync } from 'node:child_process';
import { existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { tmpdir } from 'node:os';
import { dirname, join, relative, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

export const repoRoot = resolve(dirname(fileURLToPath(import.meta.url)), '..', '..');

/**
 * The public packages of the checkout at `root` (those in packages/ that aren't private), each after the public ones
 * it depends on: { folder, dir, json }.
 */
export function publicPackages(root = repoRoot) {
  const found = readdirSync(join(root, 'packages'))
    .sort()
    .map((folder) => ({ folder, dir: join(root, 'packages', folder) }))
    .filter(({ dir }) => existsSync(join(dir, 'package.json')))
    .map((pkg) => ({ ...pkg, json: JSON.parse(readFileSync(join(pkg.dir, 'package.json'), 'utf8')) }))
    .filter(({ json }) => json.private !== true);
  const ordered = new Set();
  const add = (pkg) => {
    for (const name of Object.keys(pkg.json.dependencies ?? {})) {
      const dependency = found.find((p) => p.json.name === name);
      if (dependency && !ordered.has(dependency)) add(dependency);
    }
    ordered.add(pkg);
  };
  found.forEach(add);
  return [...ordered];
}

/**
 * The text of a built file, so that it works in any project:
 *   - each relative import gets its file's extension ('./x' → './x.js' or './x/index.js'): the sources leave it out,
 *     and Node and TypeScript's `nodenext` need it;
 *   - types that use the global GeoJSON namespace ask for it (@types/geojson, a dependency of the packages that do): in
 *     this repo some other file always brings it in.
 */
export function portable(text, file) {
  const mended = text.replace(/(\bfrom\s*|\bimport\s*\(?\s*)(['"])(\.\.?\/[^'"]+)\2/g, (whole, before, quote, path) => {
    const target = [path, `${path}.js`, `${path}/index.js`].find((p) => p.endsWith('.js') && existsSync(join(dirname(file), p)));
    if (!target) throw new Error(`build:packages: no built file for ${whole} (in ${file})`);
    return `${before}${quote}${target}${quote}`;
  });
  return file.endsWith('.d.ts') && /\bGeoJSON\./.test(mended) ? `/// <reference types="geojson" />\n${mended}` : mended;
}

/** Builds `packages` (publicPackages') to their dist/, emptied first. Throws with TypeScript's errors. */
export function buildPackages(packages) {
  const out = mkdtempSync(join(tmpdir(), 'tpg-kit-build-'));
  try {
    const tooling = join(repoRoot, 'tooling', 'tsconfig');
    const entries = packages.flatMap(({ dir, json }) =>
      Object.values(json.publishConfig.exports).map((file) => join(dir, file.replace('./dist/', 'src/').replace(/\.js$/, '.ts'))),
    );
    const config = {
      extends: join(tooling, 'core.json'),
      compilerOptions: { noEmit: false, allowImportingTsExtensions: false, declaration: true, rootDir: join(repoRoot, 'packages'), outDir: out },
      files: [join(tooling, 'universal.d.ts'), ...entries],
      include: [],
    };
    writeFileSync(join(out, 'tsconfig.json'), JSON.stringify(config));
    const manifest = createRequire(import.meta.url).resolve('typescript/package.json');
    const tsc = join(dirname(manifest), JSON.parse(readFileSync(manifest, 'utf8')).bin.tsc);
    const r = spawnSync(process.execPath, [tsc, '-p', out, '--pretty', 'false'], { encoding: 'utf8' });
    if (r.status !== 0) throw new Error(`build:packages: TypeScript failed:\n${r.stdout}${r.stderr}`);
    for (const { folder, dir } of packages) {
      const built = join(out, folder, 'src');
      const dist = join(dir, 'dist');
      rmSync(dist, { recursive: true, force: true, maxRetries: 5 });
      for (const file of readdirSync(built, { recursive: true }).filter((f) => f.endsWith('.ts') || f.endsWith('.js'))) {
        const from = join(built, file);
        mkdirSync(dirname(join(dist, file)), { recursive: true });
        writeFileSync(join(dist, file), portable(readFileSync(from, 'utf8'), from));
      }
    }
  } finally {
    rmSync(out, { recursive: true, force: true, maxRetries: 5 });
  }
}

if (import.meta.main) {
  const packages = publicPackages();
  buildPackages(packages);
  console.log(`build:packages: built ${packages.map((p) => relative(repoRoot, join(p.dir, 'dist')).replaceAll('\\', '/')).join(', ')}.`);
}
