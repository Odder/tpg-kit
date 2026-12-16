#!/usr/bin/env node
// check:publish: what npm would get works in someone else's project. It builds the public packages (D85), packs them,
// and installs the tarballs in an empty project outside the workspace. There:
//   1. Node runs the scoring guide's first example, and loads every entry;
//   2. TypeScript checks each entry on its own, under `nodenext` and under `bundler`, reading the types of the packages
//      and of everything they depend on (skipLibCheck off). On its own, or one entry's types could hide what another's
//      lack;
//   3. Vite bundles the example and every entry, and the bundled example scores the same.
// The project is pnpm's, with `hoist` off and what it installs kept outside its folder (`virtualStoreDir`), so a package
// finds only the dependencies it names: not even the other tarballs, which the project itself has. It publishes nothing.
// `pnpm release:publish` runs the same check, and publishes the tarballs it passed.

import { mkdirSync, mkdtempSync, readFileSync, realpathSync, rmSync, statSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { basename, join } from 'node:path';
import { parse } from 'yaml';
import { buildPackages, publicPackages, repoRoot } from './build-packages.mjs';
import { defaultExec } from './release.mjs';

const GUIDE = 'apps/docs/src/content/docs/guides/scoring-a-hosts-game.md';

/** What the guide says its first example scores. */
const SCORES = [/Alice\W.*\b89\b/, /Bob\W.*\b67\b/, /Cara\W.*\b0\b/];

/** A new folder under the OS temp folder, for `use`, removed after it. */
export function withTempFolder(use) {
  const dir = realpathSync.native(mkdtempSync(join(tmpdir(), 'tpg-kit-publish-')));
  try {
    return use(dir);
  } finally {
    rmSync(dir, { recursive: true, force: true, maxRetries: 5 });
  }
}

/** Packs `packages` (built) into `dir`: each package's tarball, in their order, as { name, version, file, size, files }. */
export function packPackages(packages, dir, exec) {
  const filters = packages.flatMap((p) => ['--filter', p.json.name]);
  const r = exec('pnpm', ['--recursive', ...filters, 'pack', '--json', '--pack-destination', dir], { cwd: repoRoot });
  if (r.status !== 0) throw new Error(`pnpm pack failed:\n${r.stdout}${r.stderr}`);
  const packed = [JSON.parse(r.stdout)].flat(); // one package: pnpm gives the object, not a list
  return packages.map(({ json }) => {
    const { name, version, filename: file } = packed.find((t) => t.name === json.name);
    // the files as tar lists them: pnpm's own list leaves out the LICENSE it adds from the repo's root
    const listed = exec('tar', ['-tf', basename(file)], { cwd: dir });
    if (listed.status !== 0) throw new Error(`listing ${basename(file)} failed:\n${listed.stderr}`);
    const files = listed.stdout.trim().split(/\r?\n/);
    // pnpm adds the root's only to a package with no file named like it: one that has LICENSE-<name>.txt needs a copy
    if (!files.includes('package/LICENSE')) throw new Error(`${name}'s tarball has no LICENSE: copy the repo's to its folder.`);
    return { name, version, file, size: statSync(file).size, files };
  });
}

/** Installs the tarballs in an empty project in `dir`, and uses them there. Throws at the first thing that fails. */
export function tryPackages(packages, tarballs, dir, exec) {
  const app = join(dir, 'app');
  mkdirSync(app);
  const { catalog, minimumReleaseAge, minimumReleaseAgeExclude } = parse(readFileSync(join(repoRoot, 'pnpm-workspace.yaml'), 'utf8'));
  const dependencies = Object.fromEntries(tarballs.map((t) => [t.name, `file:../${basename(t.file)}`]));
  const devDependencies = { typescript: catalog.typescript, vite: catalog.vite };
  writeFileSync(join(app, 'package.json'), JSON.stringify({ private: true, type: 'module', dependencies, devDependencies }));
  // the overrides: the packages' own ranges on each other mean these tarballs too, not npm's. A new version of anything
  // else waits as long as it does in this repo
  const settings = { hoist: false, virtualStoreDir: '../installed', overrides: dependencies, minimumReleaseAge, minimumReleaseAgeExclude };
  writeFileSync(join(app, 'pnpm-workspace.yaml'), JSON.stringify(settings));

  const run = (what, tool, args) => {
    const r = exec(tool, args, { cwd: app });
    if (r.status !== 0) throw new Error(`${what} failed:\n${r.stdout}${r.stderr}`);
    return r.stdout;
  };
  run('installing the tarballs', 'pnpm', ['install', '--prefer-offline', '--no-frozen-lockfile']);

  const example = readFileSync(join(repoRoot, GUIDE), 'utf8').match(/```ts\n([\s\S]*?)```/)[1];
  writeFileSync(join(app, 'example.ts'), example);
  const entries = packages.flatMap(({ json }) => Object.keys(json.publishConfig.exports).map((key) => json.name + key.slice(1)));
  writeFileSync(join(app, 'entries.ts'), entries.map((entry, i) => `export * as entry${i} from '${entry}';\n`).join(''));
  entries.forEach((entry, i) => writeFileSync(join(app, `entry${i}.ts`), `export * from '${entry}';\n`));

  const scores = (what, args) => {
    const out = run(what, process.execPath, args);
    if (!SCORES.every((score) => score.test(out))) throw new Error(`${what}: it doesn't score what ${GUIDE} says:\n${out}`);
  };
  run('loading every entry in Node', process.execPath, ['entries.ts']);
  scores("the scoring guide's example in Node", ['example.ts']);

  const tsc = join('node_modules', 'typescript', 'bin', 'tsc');
  const options = ['--noEmit', '--pretty', 'false', '--strict', '--skipLibCheck', 'false', '--target', 'ES2022', '--lib', 'ES2022,DOM'];
  for (const [moduleResolution, module] of Object.entries({ nodenext: 'nodenext', bundler: 'esnext' })) {
    const check = (what, file) =>
      run(`type-checking ${what} (${moduleResolution})`, process.execPath, [tsc, ...options, '--module', module, '--moduleResolution', moduleResolution, file]);
    check("the scoring guide's example", 'example.ts');
    entries.forEach((entry, i) => check(entry, `entry${i}.ts`));
  }

  writeFileSync(join(app, 'vite.config.js'), `export default { build: { lib: { entry: ['example.ts', 'entries.ts'], formats: ['es'] } } };\n`);
  run('bundling with Vite', process.execPath, [join('node_modules', 'vite', 'bin', 'vite.js'), 'build', '--logLevel', 'warn']);
  scores('the bundled example', [join('dist', 'example.js')]);
}

/** Builds and packs `packages` into `dir`, and tries them: their tarballs (packPackages'). Throws if one doesn't work. */
export function checkPublish(packages, dir, exec = defaultExec(process.env)) {
  buildPackages(packages);
  const tarballs = packPackages(packages, dir, exec);
  tryPackages(packages, tarballs, dir, exec);
  return tarballs;
}

/** A line for each tarball: `@tpg-kit/geo@0.1.0   95.1 kB   66 files`. */
export function listTarballs(tarballs) {
  const ids = tarballs.map((t) => `${t.name}@${t.version}`);
  const width = Math.max(...ids.map((id) => id.length));
  return tarballs
    .map((t, i) => `  ${ids[i].padEnd(width)}  ${(t.size / 1000).toFixed(1).padStart(6)} kB  ${String(t.files.length).padStart(3)} files`)
    .join('\n');
}

if (import.meta.main) {
  const start = performance.now();
  try {
    const tarballs = withTempFolder((dir) => checkPublish(publicPackages(), dir));
    console.log(listTarballs(tarballs));
    const seconds = ((performance.now() - start) / 1000).toFixed(1);
    console.log(`check:publish: the ${tarballs.length} public packages install and work in an empty project (${seconds} s).`);
  } catch (error) {
    console.log(`${error.message.trim()}\n\ncheck:publish: the public packages wouldn't work as published (above).`);
    process.exitCode = 1;
  }
}
