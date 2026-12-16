#!/usr/bin/env node
// Versions the public packages (D81, D85), from the checkout's root:
//   pnpm release        the plan: which packages move, from what to what, and why. It writes nothing.
//   pnpm release --go   the release, on main with a clean tree. It pushes nothing and publishes nothing
//                       (`pnpm release:publish` does: publish.mjs).
//
// A package's last release is its newest @tpg-kit/<name>@<version> tag reachable from HEAD; with none, it has never
// been released. A private package is never versioned (.changeset/config.json's privatePackages). Package by package:
//   - never released: 0.1.0, through a generated minor changeset. A changeset asking it for a major is refused;
//   - no change to its shipped files (isShipped), or to the catalog's version of one of its dependencies, since its
//     last release: left alone;
//   - changed, and no changeset names it: a generated patch, with the subjects of the commits that touched its shipped
//     files, and the dependencies' new versions, as its changelog;
//   - its API report (api.md) changed since its last release, and the bump is below D81's floor (apiFloor): a generated
//     changeset raises it, and says why.
// Then Changesets' own planner (from @changesets/cli's own dependencies) adds the dependents it bumps, so the plan
// printed is the one `changeset version` carries out: a patch to each package whose `workspace:^` range the new version
// leaves (D83), so a minor before 1.0 or a major.
//
// --go, in order:
//   1. refuses off main, or with any change (untracked files too);
//   2. writes the generated changesets to .changeset/;
//   3. runs `changeset version`: the versions, the changelogs, the changesets used up;
//   4. syncs SCORING_ENGINE.version in packages/scoring/src/engine.ts with @tpg-kit/scoring's version (D48, D50);
//   5. checks that `pnpm install --frozen-lockfile` still passes, then 6. `pnpm check:api`;
//   7. commits `:bookmark: Release: <n> packages`, each release listed in the body (one: `Release: <name>@<version>`);
//   8. tags each release @tpg-kit/<name>@<version> (annotated, as Changesets tags).
// If a step from 2 to 7 fails, it puts the tree back as it was (it was clean): nothing is committed or tagged. If git
// can't (a stale .git/index.lock, say), it says so, lists what's left, and prints the commands that clear it.

import { spawnSync } from 'node:child_process';
import { readFileSync, writeFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { basename, dirname, join, relative, resolve } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { parse } from 'yaml';

/** The package whose version its engine repeats (SCORING_ENGINE), and where. */
const SCORING = { name: '@tpg-kit/scoring', file: 'src/engine.ts' };

/** @changesets/cli: its bin, and its own copies of Changesets' modules (the planner `changeset version` runs). */
const CLI_PACKAGE = createRequire(import.meta.url).resolve('@changesets/cli/package.json');
export const CHANGESET_BIN = join(dirname(CLI_PACKAGE), 'bin.js');
export const fromChangesets = (name) => import(pathToFileURL(createRequire(CLI_PACKAGE).resolve(name)).href);

/** Bumps, lowest first. */
const BUMPS = ['none', 'patch', 'minor', 'major'];
const higher = (a, b) => (BUMPS.indexOf(a) >= BUMPS.indexOf(b) ? a : b);

const VERSION = /^(\d+)\.(\d+)\.(\d+)$/;
const versionParts = (v) => v.match(VERSION).slice(1).map(Number);
const compareVersions = (a, b) => {
  const [x, y] = [versionParts(a), versionParts(b)];
  return x[0] - y[0] || x[1] - y[1] || x[2] - y[2];
};

/** `@tpg-kit/geo` → `geo`. */
const short = (name) => name.replace(/^@tpg-kit\//, '');

/** The files a package.json's `exports` names (each target, under any conditions), as paths in its folder, `*` kept. */
function exportedFiles(exports) {
  if (typeof exports === 'string') return [exports.replace(/^\.\//, '')];
  return exports && typeof exports === 'object' ? Object.values(exports).flatMap(exportedFiles) : [];
}

/** Whether `path` is `target`, or one of the files a `*` in it stands for (as in `./data/*`). */
function matchesExport(target, path) {
  if (!target.includes('*')) return target === path;
  const literal = (s) => s.replace(/[.+?^$()|[\]{}\\]/g, '\\$&');
  return new RegExp(`^${target.split('*').map(literal).join('.*')}$`).test(path);
}

/**
 * Whether a package's file ships, by its path in the package's folder (`src/geo.ts`) and the package's `exports`
 * (package.json): every file `exports` names, even one named like a test helper (`@tpg-kit/client/contract` is
 * `src/contract.test-utils.ts`), and every other file but its tests and their setup, and its changelog. It's a rule on
 * the sources, not on package.json's `files`: npm gets dist/, which is built from them and isn't in git.
 */
export function isShipped(path, exports) {
  if (exportedFiles(exports).some((target) => matchesExport(target, path))) return true;
  const parts = path.split('/');
  const file = parts.at(-1);
  if (parts.length === 1 && ['CHANGELOG.md', 'vitest.config.ts', 'tsconfig.test.json'].includes(file)) return false;
  if (parts[0] === 'test' || parts.slice(0, -1).includes('__fixtures__')) return false;
  return !/\.test(?:-utils)?\.ts$/.test(file) && file !== 'test-setup.ts';
}

// ---- The API floor (D81) --------------------------------------------------------------------------------------------

const DECLARATION = /^(?:(?:abstract|async|class|const|declare|default|enum|export|function|interface|let|namespace|type|var)\s+)*([\w$]+)/;

/**
 * An API report's declarations (apps/docs/src/api.mjs writes it): each entry point's exports, and the types it uses but
 * doesn't export, each as `<entry point> <name>` → its text. A function's overloads are one declaration, in order.
 */
export function apiDeclarations(text) {
  const exported = new Map();
  const used = new Map();
  let section = '';
  let into = exported;
  let key;
  for (const line of text.split('\n')) {
    if (line.startsWith('## ')) [section, into, key] = [line.slice(3), exported, undefined];
    else if (line.startsWith('### ')) [into, key] = [used, undefined];
    else if (!section || line.trim() === '' || line.startsWith('```')) continue;
    else if (/^[\s}]/.test(line)) {
      if (key) into.set(key, `${into.get(key)}\n${line}`);
    } else {
      key = `${section} ${line.match(DECLARATION)?.[1] ?? line}`;
      into.set(key, into.has(key) ? `${into.get(key)}\n${line}` : line);
    }
  }
  return { exported, used };
}

/**
 * What changed between two API reports: exports added, removed and changed. A type the exports use but the package
 * doesn't export counts as changed when its text did (it changes the exports that use it); its coming or going is
 * an export's change, counted there.
 */
export function apiChanges(before, after) {
  const [a, b] = [apiDeclarations(before), apiDeclarations(after)];
  const changes = { added: 0, removed: 0, changed: 0 };
  for (const [key, text] of b.exported) {
    if (!a.exported.has(key)) changes.added++;
    else if (a.exported.get(key) !== text) changes.changed++;
  }
  for (const key of a.exported.keys()) if (!b.exported.has(key)) changes.removed++;
  for (const [key, text] of b.used) if (a.used.has(key) && a.used.get(key) !== text) changes.changed++;
  return changes;
}

/** D81's least bump for an API change, from `version`: before 1.0 any change is a minor; from 1.0 an added export is a minor, a removed or changed one a major. */
export function apiFloor(version, { added, removed, changed }) {
  if (!added && !removed && !changed) return 'none';
  if (versionParts(version)[0] === 0) return 'minor';
  return removed || changed ? 'major' : 'minor';
}

/** `2 added, 1 removed`. */
const describeApi = (changes) =>
  ['added', 'removed', 'changed']
    .filter((k) => changes[k])
    .map((k) => `${changes[k]} ${k}`)
    .join(', ');

// ---- git --------------------------------------------------------------------------------------------------------------

/** pnpm, as the one running this script (npm_execpath), or the one on the PATH. */
function pnpmCommand(env) {
  const p = env.npm_execpath;
  if (p && /pnpm/i.test(basename(p))) return /\.[cm]?js$/i.test(p) ? { file: process.execPath, pre: [p], shell: false } : { file: p, pre: [], shell: false };
  return { file: 'pnpm', pre: [], shell: process.platform === 'win32' };
}

/** Runs git, node or pnpm, its output kept (shown only when it fails), or with `terminal`, straight on the terminal, prompts and all. */
export function defaultExec(env) {
  return (tool, args, { cwd, terminal } = {}) => {
    let [file, pre, shell] = [tool, [], false];
    if (tool === 'pnpm') ({ file, pre, shell } = pnpmCommand(env));
    const r = spawnSync(file, [...pre, ...args], {
      cwd,
      env,
      shell,
      stdio: terminal ? 'inherit' : ['ignore', 'pipe', 'pipe'],
      encoding: 'utf8',
      maxBuffer: 256 * 1024 * 1024,
      windowsHide: true,
    });
    return { status: r.status ?? 1, stdout: r.stdout ?? '', stderr: `${r.stderr ?? ''}${r.error ? `\n${r.error.message}` : ''}` };
  };
}

/** git in `root`: its output, or an error with git's. */
export function gitIn(root, exec) {
  const run = (args) => exec('git', ['-C', root, '-c', 'core.quotepath=false', ...args]);
  const git = (args) => {
    const r = run(args);
    if (r.status !== 0) throw new Error(`git ${args.join(' ')} failed: ${r.stderr.trim()}`);
    return r.stdout;
  };
  git.run = run;
  return git;
}

/** A package's last release: its newest `<name>@<version>` tag reachable from HEAD, or null (never released). */
export function lastRelease(git, name) {
  const versions = git(['tag', '--list', '--merged', 'HEAD', `${name}@*`])
    .split('\n')
    .map((t) => t.trim().slice(name.length + 1))
    .filter((v) => VERSION.test(v));
  if (!versions.length) return null;
  const version = versions.sort(compareVersions).at(-1);
  return { version, tag: `${name}@${version}` };
}

/** The package's shipped files (by path from the root) that differ between `tag` and HEAD. `exports`: its package.json's. */
function shippedChanges(git, tag, folder, exports) {
  return git(['diff', '--name-only', '--no-renames', tag, 'HEAD', '--', folder])
    .split('\n')
    .filter((f) => f && isShipped(f.slice(folder.length + 1), exports));
}

/** The `dependencies` whose version in the catalog (pnpm-workspace.yaml) differs between `tag` and HEAD: `pbf 5.2.1 -> 5.3.0`. */
function catalogChanges(git, tag, dependencies = {}) {
  const [before, after] = [tag, 'HEAD'].map((ref) => parse(show(git, ref, 'pnpm-workspace.yaml'))?.catalog ?? {});
  return Object.keys(dependencies)
    .filter((name) => dependencies[name] === 'catalog:' && before[name] !== after[name])
    .map((name) => `${name} ${before[name]} -> ${after[name]}`);
}

/**
 * What changed in what a package publishes since `tag`: its shipped `files`, and the catalog's versions of its
 * `dependencies`. Null when nothing did.
 */
export function changesSince(git, tag, folder, { exports, dependencies }) {
  const changes = { files: shippedChanges(git, tag, folder, exports), dependencies: catalogChanges(git, tag, dependencies) };
  return changes.files.length || changes.dependencies.length ? changes : null;
}

/** The commits since `tag` that touched the package's shipped files, oldest first: { sha, subject }. */
function commitsSince(git, tag, folder, exports) {
  return git(['log', '--no-merges', '--no-renames', '--topo-order', '--reverse', '--name-only', '--format=%x00%H %s', `${tag}..HEAD`, '--', folder])
    .split('\0')
    .filter((block) => block.trim())
    .map((block) => {
      const [head, ...files] = block.split('\n').filter(Boolean);
      const [sha, ...subject] = head.split(' ');
      return { sha, subject: subject.join(' '), files };
    })
    .filter((c) => c.files.some((f) => isShipped(f.slice(folder.length + 1), exports)));
}

/** A commit's subject without its gitmoji codes (`:bug: Fix x` → `Fix x`). */
export const withoutGitmoji = (subject) => subject.replace(/^(?::[\w+-]+:\s*)+/, '') || subject;

/**
 * A generated patch's changelog line: the subject of the one commit, or the subjects as a list. With none (only a
 * merge touched the package, in a conflict's resolution), it says so.
 */
export function patchSummary(from, subjects) {
  if (subjects.length === 1) return subjects[0];
  if (!subjects.length) return `Changed in a merge since ${from}.`;
  return [`Since ${from}:`, ...subjects.map((s) => `- ${s}`)].join('\n');
}

/** A file's text at `ref`, or '' if it isn't there. */
const show = (git, ref, path) => {
  const r = git.run(['show', `${ref}:${path}`]);
  return r.status === 0 ? r.stdout : '';
};

/** `git status --porcelain` lines, the first 10 of them, each on its own indented line. */
const listPaths = (lines) => [...lines.slice(0, 10), ...(lines.length > 10 ? ['…'] : [])].map((l) => `\n    ${l}`).join('');

/** Why `--go` can't release from this tree (not main, or changes), or null. */
export function treeProblem(git) {
  const branch = git.run(['symbolic-ref', '--quiet', '--short', 'HEAD']);
  if (branch.status !== 0) return 'a release is made on main, and HEAD is detached';
  if (branch.stdout.trim() !== 'main') return `a release is made on main, and this is ${JSON.stringify(branch.stdout.trim())}`;
  const lines = git(['status', '--porcelain', '--untracked-files=normal'])
    .split('\n')
    .filter((l) => l.trim());
  if (!lines.length) return null;
  return `a release is made from a clean tree, and ${lines.length} ${lines.length === 1 ? 'path has' : 'paths have'} changes (commit or remove them):${listPaths(lines)}`;
}

// ---- The plan ---------------------------------------------------------------------------------------------------------

/**
 * The release plan for the checkout at `root`, or { problem }. rows: the packages that move ({ name, folder, from, to,
 * why }), as Changesets plans them; unchanged: the packages left alone; generated: the changesets --go writes.
 */
export async function releasePlan(root, git) {
  const [{ getPackages }, { readConfig }, { readChangesets }, { assembleReleasePlan }] = await Promise.all(
    ['@manypkg/get-packages', '@changesets/config', '@changesets/read', '@changesets/assemble-release-plan'].map(fromChangesets),
  );
  const packages = await getPackages(root);
  const { config, errors } = await readConfig(root, packages);
  if (errors) return { problem: `.changeset/config.json has ${errors.length === 1 ? 'a problem' : 'problems'}: ${errors.join('; ')}` };
  const pending = await readChangesets(root);
  const asked = (name) => pending.flatMap((c) => c.releases.filter((r) => r.name === name).map((r) => r.type)).reduce(higher, 'none');

  const versioned = packages.packages
    .map((pkg) => ({ pkg, folder: relative(root, pkg.dir).replaceAll('\\', '/') }))
    .filter(({ pkg, folder }) => !pkg.packageJson.private && /^packages\/[^/]+$/.test(folder));
  const generated = [];
  const why = new Map();
  for (const { pkg, folder } of versioned) {
    const { name, version, exports } = pkg.packageJson;
    const last = lastRelease(git, name);
    if (!last) {
      if (asked(name) === 'major') {
        const files = pending.filter((c) => c.releases.some((r) => r.name === name && r.type === 'major')).map((c) => `.changeset/${c.id}.md`);
        return {
          problem: `${name} has never been released, so its first release is 0.1.0, and ${files.join(', ')} asks for a major: make it a minor or a patch`,
        };
      }
      if (version !== '0.0.0') {
        return {
          problem: `${name} has no release tag, but its package.json says ${version}: if it has been released, fetch the tags (git fetch --tags); if it hasn't, set its version back to 0.0.0`,
        };
      }
      generated.push({ id: `release-first-${basename(folder)}`, summary: 'First release.', releases: [{ name, type: 'minor' }] });
      why.set(name, 'first release');
      continue;
    }
    const changes = changesSince(git, last.tag, folder, pkg.packageJson);
    if (!changes) continue;
    let bump = asked(name);
    if (bump === 'none') {
      const subjects = commitsSince(git, last.tag, folder, exports).map((c) => withoutGitmoji(c.subject));
      const lines = [...subjects, ...changes.dependencies.map((d) => `Dependency: ${d}`)];
      generated.push({ id: `release-patch-${basename(folder)}`, summary: patchSummary(last.version, lines), releases: [{ name, type: 'patch' }] });
      const commits = changes.files.length ? [`${subjects.length} ${subjects.length === 1 ? 'commit' : 'commits'}`] : [];
      why.set(name, `generated patch (${[...commits, ...changes.dependencies].join(', ')})`);
      bump = 'patch';
    }
    const api = apiChanges(show(git, last.tag, `${folder}/api.md`), show(git, 'HEAD', `${folder}/api.md`));
    const floor = apiFloor(version, api);
    if (BUMPS.indexOf(floor) > BUMPS.indexOf(bump)) {
      generated.push({ id: `release-api-${basename(folder)}`, summary: `API changed: ${describeApi(api)}.`, releases: [{ name, type: floor }] });
      why.set(name, `API floor (API changed: ${describeApi(api)})`);
    }
  }
  const plan = assembleReleasePlan([...pending, ...generated], packages, config, undefined);
  const moving = plan.releases.filter((r) => r.type !== 'none');
  const movingNames = new Set(moving.map((r) => r.name));
  const byName = new Map(packages.packages.map((pkg) => [pkg.packageJson.name, pkg]));
  const rows = moving
    .map((r) => {
      const pj = byName.get(r.name).packageJson;
      const dependsOn = Object.keys({ ...pj.dependencies, ...pj.optionalDependencies, ...pj.peerDependencies }).filter((n) => movingNames.has(n));
      const reason = why.get(r.name) ?? (asked(r.name) !== 'none' ? 'changeset' : `dependent (of ${dependsOn.map(short).join(', ')})`);
      return { name: r.name, folder: relative(root, byName.get(r.name).dir).replaceAll('\\', '/'), from: r.oldVersion, to: r.newVersion, why: reason };
    })
    .sort((a, b) => (a.name < b.name ? -1 : 1));
  const wrongFirst = rows.find((r) => r.why === 'first release' && r.to !== '0.1.0');
  if (wrongFirst) return { problem: `${wrongFirst.name}'s first release would be ${wrongFirst.to}, and a first release is 0.1.0` };
  const unchanged = versioned.map(({ pkg }) => pkg.packageJson.name).filter((n) => !movingNames.has(n));
  return { rows, unchanged, generated };
}

/** A changeset's file. */
const changesetText = (c) => `---\n${c.releases.map((r) => `${JSON.stringify(r.name)}: ${r.type}`).join('\n')}\n---\n\n${c.summary}\n`;

/** engine.ts with SCORING_ENGINE's version set to `version`, or null if it can't find it. */
export function syncEngine(text, version) {
  const at = /(export const SCORING_ENGINE\b[^;]*?\bversion: ')[^']*(')/;
  return at.test(text) ? text.replace(at, (_, before, after) => `${before}${version}${after}`) : null;
}

/**
 * The release commit's subject and body: `:bookmark: Release: geo@0.1.1` for one package; for more,
 * `:bookmark: Release: 3 packages`, with each release (`- @tpg-kit/geo@0.1.1`, its tag) in the body.
 */
export function releaseMessage(rows) {
  if (rows.length === 1) return { subject: `:bookmark: Release: ${short(rows[0].name)}@${rows[0].to}`, body: '' };
  return { subject: `:bookmark: Release: ${rows.length} packages`, body: rows.map((r) => `- ${r.name}@${r.to}`).join('\n') };
}

/** The last lines of a step's output, for a failure. */
const tail = (r, n = 30) =>
  `${r.stdout}\n${r.stderr}`
    .split(/\r?\n/)
    .filter((l) => l.trim())
    .slice(-n)
    .join('\n');

// ---- The command ------------------------------------------------------------------------------------------------------

/**
 * `pnpm release [--go]`: the exit code. deps (for the tests): cwd, env, exec (runs git, node and pnpm), out.
 * @param {string[]} argv
 */
export async function main(argv, deps = {}) {
  const say = deps.out ?? console.log;
  const env = deps.env ?? process.env;
  const exec = deps.exec ?? defaultExec(env);
  const args = argv[0] === '--' ? argv.slice(1) : argv;
  if (args.length > 1 || (args.length === 1 && args[0] !== '--go')) {
    say(`pnpm release: --go is its one option.\n  pnpm release        the plan (it writes nothing)\n  pnpm release --go   the release`);
    return 1;
  }
  const go = args[0] === '--go';
  const command = go ? 'pnpm release --go' : 'pnpm release';
  const top = exec('git', ['-C', deps.cwd ?? process.cwd(), 'rev-parse', '--show-toplevel']);
  if (top.status !== 0) {
    say(`${command}: this isn't a git checkout.`);
    return 1;
  }
  const root = resolve(top.stdout.trim());
  const git = gitIn(root, exec);

  // 1. the refusals
  const problem = treeProblem(git);
  if (go && problem) {
    say(`${command} refused: ${problem}.\nNothing was written.`);
    return 1;
  }
  let plan;
  try {
    plan = await releasePlan(root, git);
  } catch (error) {
    // a changeset Changesets can't read or plan (a mixed one, say), or git failing
    plan = { problem: error.message.trim() };
  }
  if (plan.problem) {
    say(`${command} refused: ${plan.problem}.\nNothing was written.`);
    return 1;
  }

  // the plan
  if (!plan.rows.length) {
    say(`${command}: nothing to release. No package's shipped files changed since its last release, and no changeset asks for one.`);
    return 0;
  }
  const width = Math.max(...plan.rows.map((r) => r.name.length));
  say(`${command}: ${plan.rows.length === 1 ? '1 package moves' : `${plan.rows.length} packages move`}:`);
  for (const r of plan.rows) say(`  ${r.name.padEnd(width)}  ${r.from.padStart(6)} -> ${r.to.padEnd(6)}  ${r.why}`);
  if (plan.unchanged.length) say(`Left alone, unchanged since their last release: ${plan.unchanged.map(short).join(', ')}.`);
  if (!go) {
    say(problem ? `\nNothing was written. pnpm release --go would refuse here: ${problem}.` : '\nNothing was written. To release: pnpm release --go');
    return 0;
  }
  const taken = plan.rows.map((r) => `${r.name}@${r.to}`).filter((tag) => git.run(['rev-parse', '--quiet', '--verify', `refs/tags/${tag}`]).status === 0);
  if (taken.length) {
    say(
      `${command} refused: ${taken.length === 1 ? 'the tag' : 'the tags'} ${taken.join(', ')} already ${taken.length === 1 ? 'exists' : 'exist'}, and a release's tag is new (git show ${taken[0]} says where it is).\nNothing was written.`,
    );
    return 1;
  }

  // A failed step: the tree was clean before it, so put it back, and say so only if git did.
  const stop = (what, r) => {
    if (r) say(tail(r));
    const undo = [
      ['reset', '--quiet', '--hard', 'HEAD'],
      ['clean', '-fdq', '--', '.changeset', 'packages'],
    ];
    const failed = undo.map((args) => ({ args, r: git.run(args) })).filter((u) => u.r.status !== 0);
    if (!failed.length) {
      say(`${command} stopped: ${what}. I put the tree back as it was: nothing was committed or tagged.`);
      return 1;
    }
    for (const u of failed) say(`git ${u.args.join(' ')} failed: ${u.r.stderr.trim().split('\n')[0]}`);
    const status = git.run(['status', '--porcelain', '--untracked-files=normal']);
    const left = status.stdout.split('\n').filter((l) => l.trim());
    const remaining =
      status.status !== 0
        ? "git status failed too, so I can't list them"
        : `${left.length} ${left.length === 1 ? 'path still has' : 'paths still have'} the release's changes:${listPaths(left)}`;
    say(
      `${command} stopped: ${what.replace(/\.$/, '')}. Nothing was committed or tagged, but I couldn't put the tree back as it was (git's errors are above): ${remaining}\nTo clear them, once what git says above is fixed:\n    git reset --hard HEAD\n    git clean -fd -- .changeset packages`,
    );
    return 1;
  };
  say('\nReleasing: changeset version, then pnpm install --frozen-lockfile and pnpm check:api (a minute or so)…');
  try {
    return release();
  } catch (error) {
    return stop(error.message.trim());
  }

  function release() {
    // 2. the generated changesets
    for (const c of plan.generated) writeFileSync(join(root, '.changeset', `${c.id}.md`), changesetText(c));
    // 3. the versions and the changelogs
    const versioned = exec(process.execPath, [CHANGESET_BIN, 'version'], { cwd: root });
    if (versioned.status !== 0) return stop('changeset version failed (its last lines are above)', versioned);
    for (const r of plan.rows) {
      const now = JSON.parse(readFileSync(join(root, r.folder, 'package.json'), 'utf8')).version;
      if (now !== r.to) return stop(`changeset version put ${r.name} at ${now}, and the plan said ${r.to}`);
    }
    // 4. the scoring engine's version
    const scoring = plan.rows.find((r) => r.name === SCORING.name);
    if (scoring) {
      const file = join(root, scoring.folder, SCORING.file);
      const synced = syncEngine(readFileSync(file, 'utf8'), scoring.to);
      if (synced === null) return stop(`I couldn't find SCORING_ENGINE's version in ${scoring.folder}/${SCORING.file}`);
      writeFileSync(file, synced);
    }
    // 5. and 6. the checks
    for (const check of [['install', '--frozen-lockfile'], ['check:api']]) {
      const r = exec('pnpm', check, { cwd: root });
      if (r.status !== 0) return stop(`pnpm ${check.join(' ')} failed (its last lines are above)`, r);
    }
    // 7. the commit, and 8. the tags
    const { subject, body } = releaseMessage(plan.rows);
    git(['add', '--all']);
    const committed = git.run(['commit', '--quiet', '-m', subject, ...(body ? ['-m', body] : [])]);
    if (committed.status !== 0) return stop('git commit failed (its last lines are above)', committed);
    const sha = git(['rev-parse', '--short', 'HEAD']).trim();
    for (const r of plan.rows) {
      const tagged = git.run(['tag', '-a', `${r.name}@${r.to}`, '-m', `${r.name}@${r.to}`]);
      if (tagged.status !== 0) {
        say(
          `${tail(tagged)}\n${command} stopped: committed ${sha}, but tagging ${r.name}@${r.to} failed (above). Tag the rest by hand: git tag -a <name>@<version> -m <name>@<version>`,
        );
        return 1;
      }
    }
    say(`\nReleased: committed ${sha} (${subject}), and tagged each release @tpg-kit/<name>@<version>.`);
    const push = 'git push --follow-tags origin main';
    const first = plan.rows.filter((r) => r.why === 'first release');
    const mine = first.length === plan.rows.length ? 'this release' : `the first release of ${first.map((r) => short(r.name)).join(', ')}`;
    say(
      first.length
        ? `Nothing was pushed or published. npm only lets GitHub publish a package it already has, so ${mine} is yours to publish. Next:\n  1. pnpm release:publish\n  2. ${push}`
        : `Nothing was pushed or published. Next:\n  1. ${push}\n  2. GitHub publishes it: Actions, Release, Run workflow`,
    );
    return 0;
  }
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  process.exit(await main(process.argv.slice(2)));
}
