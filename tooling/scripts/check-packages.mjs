#!/usr/bin/env node
// check:packages: the package conventions (docs/architecture.md, "Package conventions"), for
// every workspace package. Exits 1, naming the package and the rule, if one doesn't follow them.
//
//   name       @tpg-kit/<folder> in packages/ and ui/, @tpg-kit/tool-<folder> in tools/,
//              anything in apps/ and tooling/. Always all lower case, and so are the folders in
//              packages/, ui/ and tools/, which the names are made from
//   private    "private": true, but for the public packages (D85): those in packages/ that leave it out. A public
//              package has what npm needs (publicProblems): `files` (dist, and the licences of others' code in it, as
//              LICENSE-<name>.txt), `homepage`, `repository`, and a `publishConfig` whose exports are the workspace's,
//              built, without the test helpers. It depends only on public packages
//   README     a README.md
//   scripts    a "typecheck" script everywhere, and a "build" script in apps/. A core package's
//              (tooling/layers.cjs) typecheck runs both of its programs (D20), and is exactly
//              `tsc -p tsconfig.json && tsc -p tsconfig.test.json` (whitespace around it aside):
//              tsc takes flags in any case and abbreviated, so nothing looser can be checked.
//              Neither of its tsconfigs sets "noCheck": true, itself or through "extends", and
//              if it names typescript in its dependencies, that's "catalog:". (Known limits, for
//              deliberate tricks only (D26): tooling/tsconfig/README.md.)
//   exports    exports["."] points at the package's entry, which exists: ./src/index.ts in
//              packages/ and ui/, and ./src/tool.ts in tools/ (a tool's main export is its
//              manifest, and the private tools are discovered through src/tool.ts as well).
//              The conditions shorthand, `"exports": { "import": "./src/index.ts" }` (no key
//              starting with "."), is the "." entry, as Node reads it. An exports object that
//              mixes "." keys and conditions is an error, as it is in Node
//
// The root `typecheck` and `build` scripts run `pnpm -r --if-present`. pnpm skips a package
// that lacks the script with or without --if-present (it only fails when no package at all has
// it), so this check, not the flag, is what catches a missing script.
//
// The workspace folders come from pnpm-workspace.yaml. A glob there that this script has no
// rules for is an error too, so a new top-level folder can't slip past.

import { existsSync, readdirSync, readFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { isDeepStrictEqual } from 'node:util';

const require = createRequire(import.meta.url);
const { isCore } = require('../layers.cjs');

const repoRoot = resolve(dirname(fileURLToPath(import.meta.url)), '..', '..');

const FOLDERS = {
  // name: the required name (null: anything). entry: what exports["."] must point at (null: no
  // rule). folderIsPackage: a folder here without a package.json is a mistake (tooling/ also
  // holds plain folders, such as tooling/scripts). public: a package here may be public (D85).
  packages: { name: (f) => `@tpg-kit/${f}`, entry: './src/index.ts', build: false, folderIsPackage: true, public: true },
  ui: { name: (f) => `@tpg-kit/${f}`, entry: './src/index.ts', build: false, folderIsPackage: true },
  tools: { name: (f) => `@tpg-kit/tool-${f}`, entry: './src/tool.ts', build: false, folderIsPackage: true },
  apps: { name: null, entry: null, build: true, folderIsPackage: true },
  tooling: { name: null, entry: null, build: false, folderIsPackage: false },
};

// The `packages:` list of pnpm-workspace.yaml. It's a flat list of quoted or bare globs.
function workspaceGlobs() {
  const lines = readFileSync(join(repoRoot, 'pnpm-workspace.yaml'), 'utf8').split(/\r?\n/);
  const start = lines.findIndex((l) => /^packages:\s*$/.test(l));
  if (start === -1) return [];
  const globs = [];
  for (const line of lines.slice(start + 1)) {
    if (/^\S/.test(line)) break; // the next top-level key
    const m = line.match(/^\s+-\s+(['"]?)([^'"#]+?)\1\s*(?:#.*)?$/);
    if (m) globs.push(m[2]);
  }
  return globs;
}

// Every string an exports entry can resolve to (a path, or the leaves of a conditions object).
const leaves = (v) => (typeof v === 'string' ? [v] : v && typeof v === 'object' ? Object.values(v).flatMap(leaves) : []);

// What exports["."] is, as Node reads `exports`: a string or an array is ".", and so is an object
// with no key starting with "." (conditions: { "import": … }). An object with only "." keys is a
// subpath map. One that mixes them is invalid.
function dotExport(exports) {
  if (exports === null || typeof exports !== 'object' || Array.isArray(exports)) return { dot: exports };
  const keys = Object.keys(exports);
  const subpaths = keys.filter((k) => k.startsWith('.')).length;
  if (subpaths === 0) return { dot: keys.length ? exports : undefined };
  if (subpaths < keys.length) return { mixed: true };
  return { dot: exports['.'] };
}

// A core package's typecheck script is exactly this text, give or take whitespace around it. tsc
// reads its flags case-insensitively and takes short and abbreviated ones (`--P`, `--v`, `--h`),
// so any looser rule can be talked past: a second -p wins, --v prints the version and exits 0.
const CORE_TYPECHECK = 'tsc -p tsconfig.json && tsc -p tsconfig.test.json';

// tsconfig files are JSON with comments and trailing commas.
function readJsonc(file) {
  const text = readFileSync(file, 'utf8');
  let out = '';
  let inString = false;
  for (let i = 0; i < text.length; i++) {
    const c = text[i];
    if (inString) {
      out += c;
      if (c === '\\') out += text[++i] ?? '';
      else if (c === '"') inString = false;
    } else if (c === '"') {
      inString = true;
      out += c;
    } else if (c === '/' && text[i + 1] === '/') {
      while (i < text.length && text[i] !== '\n') i++;
      out += '\n';
    } else if (c === '/' && text[i + 1] === '*') {
      const end = text.indexOf('*/', i + 2);
      i = end < 0 ? text.length : end + 1;
    } else {
      out += c;
    }
  }
  return JSON.parse(out.replace(/,(\s*[}\]])/g, '$1'));
}

// Where an `extends` points, if that's cheap to know: a relative path, a path into this repo's
// @tpg-kit/tsconfig, or a package Node can resolve from the config's folder. Otherwise null.
function resolveExtends(spec, from) {
  const withJson = (p) => (existsSync(p) ? p : existsSync(`${p}.json`) ? `${p}.json` : null);
  if (spec.startsWith('.') || spec.startsWith('/') || /^[A-Za-z]:[\\/]/.test(spec)) return withJson(resolve(dirname(from), spec));
  if (spec.startsWith('@tpg-kit/tsconfig/')) return withJson(join(repoRoot, 'tooling', 'tsconfig', spec.slice('@tpg-kit/tsconfig/'.length)));
  try {
    return createRequire(from).resolve(spec);
  } catch {
    return null;
  }
}

/** The noCheck a tsconfig ends up with (its own, else its bases', the last base first), or undefined. */
function noCheckOf(file, seen = new Set()) {
  if (seen.has(file)) return undefined;
  seen.add(file);
  const json = readJsonc(file);
  const own = json?.compilerOptions?.noCheck;
  if (own !== undefined) return own === true;
  const bases = Array.isArray(json?.extends) ? json.extends : json?.extends ? [json.extends] : [];
  for (const spec of [...bases].reverse()) {
    const path = typeof spec === 'string' ? resolveExtends(spec, file) : null;
    const value = path ? noCheckOf(path, seen) : undefined;
    if (value !== undefined) return value;
  }
  return undefined;
}

function coreTypecheckProblems(dir, script) {
  const problems = [];
  if (script.trim() !== CORE_TYPECHECK) {
    problems.push(
      `its "typecheck" script must be exactly \`${CORE_TYPECHECK}\`: a core package typechecks its runtime files and its tests (D20), and tsc takes too many spellings for anything looser to be checked`,
    );
  }
  for (const config of ['tsconfig.json', 'tsconfig.test.json']) {
    const file = join(repoRoot, dir, config);
    if (!existsSync(file)) continue; // check:core-types reports a missing one
    try {
      if (noCheckOf(file) === true) problems.push(`${config} sets "noCheck": true (itself or through "extends"), which skips the type check`);
    } catch (err) {
      problems.push(`${config} can't be read: ${err.message}`);
    }
  }
  return problems;
}

const readPackage = (dir) => JSON.parse(readFileSync(join(repoRoot, dir, 'package.json'), 'utf8'));

/** What a public package's package.json lacks for npm (D85). */
function publicProblems(dir, folder, pkg) {
  const entries = Object.entries(typeof pkg.exports === 'string' ? { '.': pkg.exports } : (pkg.exports ?? {}));
  const published = entries.filter(([, file]) => typeof file === 'string' && !file.includes('.test-utils.'));
  const licences = [pkg.files].flat().filter((f) => /^LICENSE-[\w.-]+\.txt$/.test(f));
  const fields = {
    files: ['dist', ...licences],
    homepage: `https://tpg-kit.odder.dev/reference/${folder}/`,
    // npm's trusted publishing compares the URL with the repo the workflow runs in
    repository: { type: 'git', url: 'git+https://github.com/Odder/tpg-kit.git', directory: dir },
    publishConfig: {
      access: 'public',
      exports: Object.fromEntries(published.map(([key, file]) => [key, file.replace(/^\.\/src\/(.*)\.ts$/, './dist/$1.js')])),
    },
  };
  const problems = Object.entries(fields)
    .filter(([field, want]) => !isDeepStrictEqual(pkg[field], want))
    .map(([field, want]) => `it's public (it doesn't say "private": true), so its "${field}" must be ${JSON.stringify(want)}`);
  for (const f of licences) if (!existsSync(join(repoRoot, dir, f))) problems.push(`its "files" names ${f}, which doesn't exist`);
  for (const name of Object.keys({ ...pkg.dependencies, ...pkg.peerDependencies, ...pkg.optionalDependencies })) {
    const dependency = `packages/${name.replace('@tpg-kit/', '')}`;
    if (!name.startsWith('@tpg-kit/') || (existsSync(join(repoRoot, dependency, 'package.json')) && readPackage(dependency).private === undefined)) continue;
    problems.push(`it's public, but depends on ${name}, which isn't: npm couldn't install it`);
  }
  return problems;
}

function checkPackage(dir, folder, rules) {
  const problems = [];
  const group = dir.split('/')[0];
  let pkg;
  try {
    pkg = readPackage(dir);
  } catch (err) {
    return [`package.json can't be read: ${err.message}`];
  }

  if (rules.name && folder !== folder.toLowerCase()) {
    problems.push(`the folder name must be all lower case: the package name is made from it`);
  }
  if (typeof pkg.name === 'string' && pkg.name !== pkg.name.toLowerCase()) {
    problems.push(`name ${JSON.stringify(pkg.name)} must be all lower case`);
  }
  if (rules.name) {
    const want = rules.name(folder);
    if (pkg.name !== want) {
      problems.push(`name is ${pkg.name === undefined ? 'missing' : JSON.stringify(pkg.name)}, it must be "${want}"`);
    }
  }
  if (rules.public && pkg.private === undefined) {
    problems.push(...publicProblems(dir, folder, pkg));
  } else if (pkg.private !== true) {
    const now = pkg.private === undefined ? 'missing' : JSON.stringify(pkg.private);
    problems.push(`"private" is ${now}, it must be true (a public package, which only packages/ has, leaves it out: D85)`);
  }
  if (!readdirSync(join(repoRoot, dir)).includes('README.md')) {
    problems.push('has no README.md (exactly that name)');
  }
  const scripts = pkg.scripts ?? {};
  if (typeof scripts.typecheck !== 'string' || !scripts.typecheck.trim()) {
    problems.push('has no "typecheck" script (the root `pnpm typecheck` runs every package\'s own)');
  } else if (group === 'packages' && isCore(folder)) {
    problems.push(...coreTypecheckProblems(dir, scripts.typecheck));
  }
  if (group === 'packages' && isCore(folder)) {
    // the typecheck runs whatever `tsc` resolves to: if the package names typescript, it's the catalog's
    for (const field of ['dependencies', 'devDependencies', 'peerDependencies', 'optionalDependencies']) {
      const version = pkg[field]?.typescript;
      if (version !== undefined && version !== 'catalog:') {
        problems.push(`its ${field} has typescript ${JSON.stringify(version)}: a core package that names typescript takes "catalog:"`);
      }
    }
  }
  if (rules.build && (typeof scripts.build !== 'string' || !scripts.build.trim())) {
    problems.push('has no "build" script (every app builds; the root `pnpm build` runs them)');
  }
  if (rules.entry) {
    const entry = rules.entry;
    const { dot, mixed } = dotExport(pkg.exports);
    const targets = leaves(dot);
    if (mixed) {
      problems.push(`exports mixes "." subpaths and conditions, which Node rejects. Put the conditions under "."`);
    } else if (targets.length === 0) {
      problems.push(`has no exports["."], it must point at ${entry} (packages are consumed as source)`);
    } else if (targets.some((t) => t !== entry)) {
      problems.push(`exports["."] points at ${[...new Set(targets)].join(', ')}, it must point at ${entry}`);
    } else if (!existsSync(join(repoRoot, dir, entry))) {
      problems.push(`exports["."] points at ${entry}, which doesn't exist`);
    }
  }
  return problems;
}

const failures = []; // [where, problems[]]
let checked = 0;

for (const glob of workspaceGlobs()) {
  const m = glob.match(/^([^/*]+)\/\*$/);
  const folder = m?.[1];
  if (!folder || !FOLDERS[folder]) {
    failures.push([
      'pnpm-workspace.yaml',
      [
        `lists "${glob}", which check-packages has no rules for (it knows ${Object.keys(FOLDERS)
          .map((f) => `${f}/*`)
          .join(', ')})`,
      ],
    ]);
    continue;
  }
  const rules = FOLDERS[folder];
  if (!existsSync(join(repoRoot, folder))) continue;
  const entries = readdirSync(join(repoRoot, folder), { withFileTypes: true })
    .filter((e) => e.isDirectory())
    .map((e) => e.name)
    .sort();
  for (const name of entries) {
    const dir = `${folder}/${name}`;
    if (!existsSync(join(repoRoot, dir, 'package.json'))) {
      if (rules.folderIsPackage) {
        failures.push([dir, [`has no package.json, so pnpm skips it: every folder in ${folder}/ is a package`]]);
      }
      continue;
    }
    checked++;
    const problems = checkPackage(dir, name, rules);
    if (problems.length) failures.push([dir, problems]);
  }
}

if (failures.length) {
  const count = failures.reduce((n, [, p]) => n + p.length, 0);
  console.error(`check:packages: ${count} problem${count === 1 ? '' : 's'}:`);
  for (const [where, problems] of failures) {
    console.error(`  ${where}`);
    for (const p of problems) console.error(`    - ${p}`);
  }
  process.exit(1);
}
console.log(`check:packages: ${checked} workspace package${checked === 1 ? ' follows' : 's follow'} the conventions.`);
