#!/usr/bin/env node
// check:core-types (docs/decisions.md, D20). Core runtime files may see neither Node nor DOM
// types; core test files may see Node types, never DOM. An adapter's runtime files, and its
// Worker program, may not see Node types either (D39: an adapter reads its own platform, which is
// the browser's or a Worker's, never Node's).
//
// `types: []` in the tsconfig bases only stops TypeScript from adding every @types/* package on
// its own. A dependency's .d.ts that says `/// <reference types="node" />` (exifr's does) still
// pulls in the root's @types/node, and with it localStorage, sessionStorage, navigator, process
// and fetch. The typecheck can't see that, so this script looks at what's in each program.
//
// For every core package (packages/* minus the adapters and tokens, from tooling/layers.cjs):
//   <pkg>/tsconfig.json       runtime files: fails on any file under @types/node, or any
//                             lib.dom*, lib.webworker* or lib.scripthost file;
//   <pkg>/tsconfig.test.json  the tests: fails on those lib files (Node types are allowed).
// For every adapter (ADAPTERS in tooling/layers.cjs) that's there:
//   <pkg>/tsconfig.json         runtime files: fails on any file under @types/node (DOM is
//                               the adapter's platform, so its libs are allowed);
//   <pkg>/tsconfig.worker.json  the Worker program (the ./workers entry, D39), where there is
//                               one: fails on any file under @types/node too.
//   An adapter's tests (its tsconfig.test.json, adapter-test.json) may use Node types.
// Each program is listed with `tsc -p <config> --listFilesOnly`. When a file shouldn't be there,
// `--explainFiles` says which file pulled it in.
//
// Each program must also hold the package's own files, so that the typecheck checks them: the
// runtime program every git-tracked TypeScript file in src/ that isn't test code, and the test
// program every test file (*.test.ts), helper (*.test-utils.ts) and fixture (__fixtures__/). A
// solution-style tsconfig ("files": [] with "references", as the Vite and Nx templates write it)
// or a narrowed "include" type-checks nothing and exits 0. A known limit: "the package's files"
// are the ones git knows, tracked or staged (`git ls-files`); a new file that isn't staged yet
// can be left out of a program unnoticed until it is. The adapters' programs aren't held to their
// files this way (yet): only what's in them is checked.

import { execFile, execFileSync } from 'node:child_process';
import { existsSync, readdirSync } from 'node:fs';
import { createRequire } from 'node:module';
import { availableParallelism } from 'node:os';
import { dirname, join, relative, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const require = createRequire(import.meta.url);
const { ADAPTERS, isCore } = require('../layers.cjs');

const repoRoot = resolve(dirname(fileURLToPath(import.meta.url)), '..', '..');
// TypeScript 7 exports only its package.json and version: its tsc is found beside the former.
const tsc = join(dirname(require.resolve('typescript/package.json', { paths: [repoRoot] })), 'bin', 'tsc');
const rel = (p) => relative(repoRoot, resolve(repoRoot, p)).replaceAll('\\', '/');

const NODE_TYPES = /(?:^|\/)node_modules\/@types\/node\//;
const BROWSER_LIB = /(?:^|\/)lib\.(?:(?:dom|webworker)(?:\.[\w-]+)*|scripthost)\.d\.ts$/i;

/** What a file is, if it may not be in the program, or null. */
function forbidden(file, { nodeAllowed, browserLibsAllowed = false }) {
  if (!browserLibsAllowed && BROWSER_LIB.test(file)) return file.slice(file.lastIndexOf('/') + 1);
  if (!nodeAllowed && NODE_TYPES.test(file)) return '@types/node';
  return null;
}

// The programs each kind of package has, and the rules for each. `files`: which of the package's
// own files the program must hold ('runtime' or 'tests', see trackedSources), or null for no such
// rule. `optional`: a package without that tsconfig has no such program.
const CORE_PROGRAMS = [
  { config: 'tsconfig.json', label: 'runtime files', nodeAllowed: false, files: 'runtime' },
  { config: 'tsconfig.test.json', label: 'tests', nodeAllowed: true, files: 'tests' },
];
const ADAPTER_PROGRAMS = [
  { config: 'tsconfig.json', label: 'runtime files', nodeAllowed: false, browserLibsAllowed: true, files: null },
  { config: 'tsconfig.worker.json', label: 'Worker program', nodeAllowed: false, browserLibsAllowed: true, files: null, optional: true },
];

function runTsc(args) {
  return new Promise((done) => {
    execFile(process.execPath, [tsc, ...args], { cwd: repoRoot, encoding: 'utf8', maxBuffer: 1 << 26 }, (err, stdout, stderr) =>
      done({ code: err ? (err.code ?? 1) : 0, stdout, stderr }),
    );
  });
}

// `--explainFiles` prints each file, then indented lines saying why it's in the program.
function parseExplain(text) {
  const reasons = new Map();
  let current = null;
  for (const line of text.split(/\r?\n/)) {
    if (!line.trim()) continue;
    if (/^\s/.test(line)) {
      if (current) reasons.get(current).push(line.trim());
    } else {
      current = rel(line.trim());
      reasons.set(current, []);
    }
  }
  return reasons;
}

// Test code: what core.json leaves out and core-test.json takes in.
const TEST_CODE = /\.test\.ts$|\.test-utils\.ts$|(?:^|\/)__fixtures__\//;
/** The package's git-tracked TypeScript files in src/, or null outside a git checkout. */
function trackedSources(pkgDir) {
  let out;
  try {
    out = execFileSync('git', ['--no-optional-locks', '-C', repoRoot, 'ls-files', '-z', '--', `${pkgDir}/src`], {
      encoding: 'utf8',
      stdio: ['ignore', 'pipe', 'pipe'],
    });
  } catch {
    return null;
  }
  return out.split('\0').filter((f) => /\.(?:[cm]?ts|tsx)$/.test(f));
}

/** Lists one program (one of CORE_PROGRAMS or ADAPTER_PROGRAMS) and returns its problems (strings), or [] when it's clean. */
async function checkProgram(pkgDir, rules, missing) {
  const config = `${pkgDir}/${rules.config}`;
  if (!existsSync(join(repoRoot, config))) return rules.optional ? [] : [`${config} is missing. ${missing}`];
  const listed = await runTsc(['-p', config, '--listFilesOnly']);
  if (listed.code !== 0) {
    const out = `${listed.stdout}${listed.stderr}`.trim().split(/\r?\n/).slice(0, 20);
    return [`tsc -p ${config} --listFilesOnly failed:`, ...out.map((l) => `    ${l}`)];
  }
  const files = listed.stdout.split(/\r?\n/).filter(Boolean).map(rel);
  const problems = [];
  const tracked = rules.files ? trackedSources(pkgDir) : null;
  if (tracked) {
    const tests = rules.files === 'tests';
    const inProgram = new Set(files);
    const wanted = tracked.filter((f) => TEST_CODE.test(f) === tests);
    const left = wanted.filter((f) => !inProgram.has(f));
    if (left.length) {
      problems.push(
        `${config} (${rules.label}) leaves out ${left.length} of the package's ${wanted.length} ` +
          `${tests ? 'test, helper and fixture' : 'runtime'} file${wanted.length === 1 ? '' : 's'} in src/, e.g. ${left[0]}: ` +
          'its program must hold them all (a solution-style "files": [] or a narrowed "include" checks nothing)',
      );
    }
  }
  const bad = new Map(); // kind -> files
  for (const f of files) {
    const kind = forbidden(f, rules);
    if (kind) bad.set(kind, [...(bad.get(kind) ?? []), f]);
  }
  if (bad.size === 0) return problems;

  // Why is each one there? The forbidden files reference each other and bring files of their own
  // (@types/node brings undici-types, which refers back to it). So: walk the program from its
  // roots (the tsconfig's own files and settings) without passing through a forbidden file. A
  // reason counts only if it comes from a file reached that way, or from no file at all (a
  // tsconfig setting). That names the culprit.
  const explained = parseExplain((await runTsc(['-p', config, '--explainFiles'])).stdout);
  const badFiles = new Set([...bad.values()].flat());
  const sourceOf = (reason) => {
    const from = reason.match(/ from file '([^']+)'/)?.[1];
    return from === undefined ? undefined : rel(from);
  };
  const children = new Map();
  const roots = [];
  for (const [file, reasons] of explained) {
    for (const r of reasons) {
      const from = sourceOf(r);
      if (from === undefined) roots.push(file);
      else children.set(from, [...(children.get(from) ?? []), file]);
    }
  }
  const clean = new Set();
  const stack = roots.filter((f) => !badFiles.has(f));
  while (stack.length) {
    const f = stack.pop();
    if (clean.has(f)) continue;
    clean.add(f);
    for (const c of children.get(f) ?? []) if (!badFiles.has(c) && !clean.has(c)) stack.push(c);
  }
  const counts = (r) => {
    const from = sourceOf(r);
    return from === undefined || clean.has(from);
  };
  const lines = [...problems, `${config} (${rules.label}): ${badFiles.size} file${badFiles.size === 1 ? '' : 's'} that must not be in the program`];
  for (const [kind, list] of bad) {
    const example = [...list].sort((a, b) => a.length - b.length)[0];
    lines.push(`    ${kind}: ${list.length} file${list.length === 1 ? '' : 's'}, e.g. ${example}`);
    const why = new Set(list.flatMap((f) => explained.get(f) ?? []).filter(counts));
    for (const r of why) lines.push(`      why: ${r}`);
  }
  return lines;
}

const MISSING = {
  core: 'A core package has tsconfig.json (runtime) and tsconfig.test.json (tests).',
  adapter: "An adapter's tsconfig.json is its runtime program.",
};

async function checkPackage({ name, kind }) {
  const pkgDir = `packages/${name}`;
  const problems = [];
  for (const rules of kind === 'core' ? CORE_PROGRAMS : ADAPTER_PROGRAMS) problems.push(...(await checkProgram(pkgDir, rules, MISSING[kind])));
  return { pkgDir, problems };
}

const packagesDir = join(repoRoot, 'packages');
const folders = existsSync(packagesDir)
  ? readdirSync(packagesDir, { withFileTypes: true })
      .filter((e) => e.isDirectory() && existsSync(join(packagesDir, e.name, 'package.json')))
      .map((e) => e.name)
      .sort()
  : [];
const core = folders.filter(isCore);
const adapters = folders.filter((f) => ADAPTERS.includes(f));

if (core.length === 0 && adapters.length === 0) {
  console.log('check:core-types: no core packages or adapters yet (packages/* minus tokens), nothing to check.');
  process.exit(0);
}

// A few tsc processes at a time.
const results = [];
const queue = [...core.map((name) => ({ name, kind: 'core' })), ...adapters.map((name) => ({ name, kind: 'adapter' }))];
const workers = Array.from({ length: Math.min(queue.length, Math.max(1, availableParallelism() - 1), 4) }, async () => {
  while (queue.length) results.push(await checkPackage(queue.shift()));
});
await Promise.all(workers);
results.sort((a, b) => a.pkgDir.localeCompare(b.pkgDir));

const failed = results.filter((r) => r.problems.length);
for (const r of failed) {
  console.error(`${r.pkgDir}:`);
  for (const p of r.problems) console.error(`  ${p}`);
}
const count = (list, word) => `${list.length} ${word}${list.length === 1 ? '' : 's'}`;
if (failed.length) {
  const n = `${results.length} package${results.length === 1 ? '' : 's'} (${count(core, 'core package')}, ${count(adapters, 'adapter')})`;
  console.error(`check:core-types: ${failed.length} of ${n} failed.`);
  process.exit(1);
}
console.log(
  `check:core-types: ${count(core, 'core package')} (${core.join(', ')}). Runtime programs have no @types/node and no DOM, WebWorker or ScriptHost lib; test programs have none of those libs. ` +
    `${count(adapters, 'adapter')} (${adapters.join(', ')}). Runtime and Worker programs have no @types/node.`,
);
