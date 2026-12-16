// node --test: `pnpm release:publish` (tooling/scripts/publish.mjs). Each test lays out a workspace in a temp git repo
// and publishes it to a stand-in for npm: a set of versions, behind the pnpm commands the script runs. git is real; the
// check (check-publish.mjs: build, pack, install, use) is a stand-in too, since `pnpm check:publish` is its own gate.
// Covers the refusals, the order, the list printed before anything goes out, the dry run, carrying on after a failure,
// a publish that never reached npm, and npm's prompt showing. And build-packages.mjs: what it mends in a built file, and
// that the real packages come in order.

import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { join } from 'node:path';
import { test } from 'node:test';
import { pathToFileURL } from 'node:url';
import { portable, publicPackages } from './build-packages.mjs';
import { main } from './publish.mjs';
import { cleanEnv, git, repoRoot, tempDir, write } from './test-helpers.mjs';

const manifest = (folder, fields = {}) =>
  `${JSON.stringify({ name: `@tpg-kit/${folder}`, version: '0.1.0', exports: './src/index.ts', ...fields }, null, 2)}\n`;

function commit(dir, subject) {
  git(dir, ['add', '--all']);
  git(dir, ['commit', '--quiet', '-m', subject]);
}

const tag = (dir, id) => git(dir, ['tag', '-a', id, '-m', id]);

/** A released workspace on main: app depends on lib, lib on zed, so they go out as zed, lib, app; quiet is private. */
function workspace(t) {
  const dir = tempDir(t, 'publish-test');
  write(dir, 'pnpm-workspace.yaml', 'packages:\n  - packages/*\n');
  write(dir, 'packages/app/package.json', manifest('app', { dependencies: { '@tpg-kit/lib': 'workspace:^' } }));
  write(dir, 'packages/lib/package.json', manifest('lib', { dependencies: { '@tpg-kit/zed': 'workspace:^' } }));
  write(dir, 'packages/zed/package.json', manifest('zed'));
  write(dir, 'packages/quiet/package.json', manifest('quiet', { version: '0.0.0', private: true }));
  for (const folder of ['app', 'lib', 'zed', 'quiet']) write(dir, `packages/${folder}/src/index.ts`, 'export {};\n');
  git(dir, ['init', '--quiet']);
  git(dir, ['symbolic-ref', 'HEAD', 'refs/heads/main']);
  commit(dir, ':bookmark: Release: 3 packages');
  for (const id of ALL) tag(dir, id);
  return dir;
}

const ALL = ['@tpg-kit/zed@0.1.0', '@tpg-kit/lib@0.1.0', '@tpg-kit/app@0.1.0'];

/**
 * npm, as far as the script sees it: the versions it has, whether you're logged in, the package it refuses, the one
 * whose publish never reaches it though pnpm exits 0, and the errors it gives first when asked about what it was sent.
 */
const registry = () => ({ has: new Set(), loggedIn: true, refuses: undefined, loses: undefined, lag: [], down: false });

/**
 * Runs `pnpm release:publish [args]` in `dir` against `npm`: { code, out, published (by this run, in order), terminals
 * (whether each publish got the terminal), waited (seconds) }.
 */
function publish(dir, npm, args = [], { env = {}, check } = {}) {
  const log = [];
  const published = [];
  const terminals = [];
  let waited = 0;
  let lag = [];
  const exec = (tool, argv, { cwd, terminal } = {}) => {
    if (tool === 'git') return spawnSync('git', argv, { cwd, env: cleanEnv(), encoding: 'utf8' });
    const answer = (status, stdout = '') => ({ status, stdout, stderr: '' });
    const [command, what] = argv;
    if (command === 'whoami') return answer(npm.loggedIn ? 0 : 1);
    if (command === 'view') {
      const code = npm.down ? 'ECONNREFUSED' : ((lag.length ? lag.shift() : undefined) ?? (npm.has.has(what) ? undefined : 'E404'));
      return code ? answer(1, `{\n  "error": {\n    "code": "${code}"\n  }\n}\n`) : answer(0, '"0.1.0"\n');
    }
    assert.equal(command, 'publish', `an unexpected command: pnpm ${argv.join(' ')}`);
    const id = `@tpg-kit/${what.replace('.tgz', '')}`;
    assert.ok(log.join('\n').includes(`${id}  `), `${id} was listed before anything went out`);
    terminals.push(terminal);
    if (npm.refuses === id) return answer(1);
    if (npm.loses === id) return answer(0);
    if (!published.length) lag = [...npm.lag];
    npm.has.add(id);
    published.push(id);
    return answer(0);
  };
  const tarballs = (packages) =>
    packages.map(({ folder, json }) => ({
      name: json.name,
      version: json.version,
      file: `${folder}@${json.version}.tgz`,
      size: 12345,
      files: ['package.json', 'README.md'],
    }));
  const code = main(args, {
    cwd: dir,
    env: cleanEnv({ ACTIONS_ID_TOKEN_REQUEST_URL: undefined, ...env }),
    exec,
    check: check ?? tarballs,
    wait: (seconds) => {
      waited += seconds;
    },
    out: (l) => log.push(l),
  });
  return { code, out: log.join('\n'), published, terminals, waited };
}

/** Asserts that the run refused, for `why`, and published nothing. */
function refused(r, why) {
  assert.equal(r.code, 1, r.out);
  assert.match(r.out, why);
  assert.match(r.out, /^pnpm release:publish refused: [\s\S]*\nNothing was published\.$/m);
  assert.deepEqual(r.published, []);
}

test('it publishes what npm lacks, dependencies first, after listing it; then there is nothing left', (t) => {
  const dir = workspace(t);
  const npm = registry();
  const r = publish(dir, npm);
  assert.equal(r.code, 0, r.out);
  assert.deepEqual(r.published, ALL);
  assert.match(r.out, /Publishing, in this order:\n {2}@tpg-kit\/zed@0\.1\.0 +12\.3 kB +2 files\n {2}@tpg-kit\/lib@0\.1\.0 .*\n {2}@tpg-kit\/app@0\.1\.0 /);
  assert.match(r.out, /Published 3 packages\.$/);
  assert.doesNotMatch(r.out, /quiet/);

  const again = publish(dir, npm);
  assert.equal(again.code, 0);
  assert.match(again.out, /nothing to publish/);
  assert.deepEqual(again.published, []);
});

test('--dry-run stops at the list, logged in or not', (t) => {
  const dir = workspace(t);
  const npm = { ...registry(), loggedIn: false };
  const r = publish(dir, npm, ['--dry-run']);
  assert.equal(r.code, 0, r.out);
  assert.match(r.out, /Would publish, in this order:\n {2}@tpg-kit\/zed@0\.1\.0 /);
  assert.match(r.out, /nothing was published\. To publish, run npm login first\.$/);
  assert.deepEqual(r.published, []);
});

test('a misspelt --dry-run never publishes, logged in too', (t) => {
  const dir = workspace(t);
  for (const args of [['--dryrun'], ['--dry-run', 'x'], ['x', '--dry-run']]) {
    const r = publish(dir, registry(), args);
    assert.equal(r.code, 1, r.out);
    assert.match(r.out, /--dry-run is its one option\.$/);
    assert.deepEqual(r.published, []);
  }
});

test("a publish runs on the terminal's own input and output, so npm's prompt for a code shows", (t) => {
  const dir = workspace(t);
  assert.deepEqual(publish(dir, registry()).terminals, [true, true, true]);

  // what `terminal` does: git reads what's typed, and its answer reaches the output
  const release = pathToFileURL(join(repoRoot, 'tooling/scripts/release.mjs')).href;
  const run = "defaultExec(process.env)('git', ['hash-object', '--stdin'], { terminal: true });\n";
  write(dir, 'typed.mjs', `import { defaultExec } from '${release}';\n${run}`);
  const r = spawnSync(process.execPath, [join(dir, 'typed.mjs')], { env: cleanEnv(), input: '123456\n', encoding: 'utf8' });
  assert.equal(r.stdout, git(dir, ['hash-object', '--stdin'], '123456\n'), r.stderr);
});

test("a publish npm never lists isn't counted, whatever pnpm says; running it again sends only that", (t) => {
  const dir = workspace(t);
  const npm = { ...registry(), loses: '@tpg-kit/lib@0.1.0' };
  const r = publish(dir, npm);
  assert.equal(r.code, 1);
  assert.deepEqual(r.published, ['@tpg-kit/zed@0.1.0', '@tpg-kit/app@0.1.0']);
  assert.match(r.out, /stopped waiting: after 30 minutes npm still doesn't list @tpg-kit\/lib@0\.1\.0\.\n/);
  assert.doesNotMatch(r.out, /Published \d|lib@0\.1\.0 is on npm/);
  assert.equal(r.waited, 30 * 60);

  npm.loses = undefined;
  assert.deepEqual(publish(dir, npm).published, ['@tpg-kit/lib@0.1.0']);
});

test('npm scans a new version before listing it: every package is sent first, then it waits for them all', (t) => {
  // three answers a round: nothing is listed in the first, only zed in the second (the rest without a clear answer)
  const r = publish(workspace(t), { ...registry(), lag: ['E404', 'E404', 'E404', undefined, 'E404', 'ECONNREFUSED'] });
  assert.equal(r.code, 0, r.out);
  assert.deepEqual(r.published, ALL);
  assert.match(r.out, /Published 3 packages\.$/);
  assert.equal(r.waited, 2 * 15);
  assert.ok(r.out.indexOf('Sent to npm') > r.out.lastIndexOf('\n@tpg-kit/app@0.1.0'), 'it waits once, after sending the last');
  for (const id of ALL) assert.equal(r.out.split(`${id} is on npm`).length, 2, `${id} is reported once`);
});

test('after a failure, running it again carries on where it stopped', (t) => {
  const dir = workspace(t);
  const npm = { ...registry(), refuses: '@tpg-kit/lib@0.1.0' };
  const first = publish(dir, npm);
  assert.equal(first.code, 1);
  assert.deepEqual(first.published, ['@tpg-kit/zed@0.1.0'], 'app needs lib, so it waits too');
  assert.match(first.out, /stopped: @tpg-kit\/lib@0\.1\.0 failed .* Sent to npm: @tpg-kit\/zed@0\.1\.0\.\n.*scans each first.* run pnpm release:publish again/);

  npm.refuses = undefined;
  const second = publish(dir, npm);
  assert.equal(second.code, 0, second.out);
  assert.deepEqual(second.published, ['@tpg-kit/lib@0.1.0', '@tpg-kit/app@0.1.0']);
  assert.doesNotMatch(second.out, /zed@/);
});

test('it refuses off main, and on a tree with any change', (t) => {
  const dir = workspace(t);
  git(dir, ['switch', '--quiet', '-c', 'task/T-999']);
  refused(publish(dir, registry()), /a release is made on main, and this is "task\/T-999"/);
  git(dir, ['switch', '--quiet', 'main']);
  write(dir, 'notes.txt', 'a note\n');
  refused(publish(dir, registry()), /clean tree, and 1 path has changes .*\n {4}\?\? notes\.txt/);
});

test('it refuses a version without its release tag, and a package changed since it', (t) => {
  const dir = workspace(t);
  git(dir, ['tag', '-d', '@tpg-kit/lib@0.1.0']);
  refused(publish(dir, registry()), /no release tag for @tpg-kit\/lib@0\.1\.0\. Run pnpm release --go first .*git fetch --tags/);
  tag(dir, '@tpg-kit/lib@0.1.0');

  write(dir, 'packages/lib/src/index.ts', 'export const more = 1;\n');
  commit(dir, ':sparkles: More');
  refused(publish(dir, registry()), /changed since the release tag: @tpg-kit\/lib@0\.1\.0\. Release the changes first: pnpm release --go/);
  // it's on npm as tagged already: the change waits for the next release, and the others can go out
  const npm = { ...registry(), has: new Set(['@tpg-kit/lib@0.1.0']) };
  assert.deepEqual(publish(dir, npm).published, ['@tpg-kit/zed@0.1.0', '@tpg-kit/app@0.1.0']);

  // a version past its tag (a hand edit)
  write(dir, 'packages/zed/package.json', manifest('zed', { version: '0.2.0' }));
  commit(dir, ':bookmark: By hand');
  refused(publish(dir, registry()), /no release tag for @tpg-kit\/zed@0\.2\.0\./);
});

test("it refuses when you aren't logged in to npm; GitHub's workflow needs no login", (t) => {
  const dir = workspace(t);
  const npm = { ...registry(), loggedIn: false };
  refused(publish(dir, npm), /you aren't logged in to npm\. Run npm login first\./);
  const onGitHub = publish(dir, npm, [], { env: { ACTIONS_ID_TOKEN_REQUEST_URL: 'https://example.invalid/' } });
  assert.equal(onGitHub.code, 0, onGitHub.out);
  assert.deepEqual(onGitHub.published, ALL);
});

test("it refuses when the packages don't work in an empty project, and when npm doesn't answer", (t) => {
  const dir = workspace(t);
  const check = () => {
    throw new Error('loading every entry in Node failed:\nCannot find package');
  };
  refused(publish(dir, registry(), [], { check }), /loading every entry in Node failed:\nCannot find package/);
  refused(publish(dir, { ...registry(), down: true }), /npm didn't say whether it has @tpg-kit\/zed@0\.1\.0:\n[\s\S]*ECONNREFUSED/);
});

test('a built file: relative imports get their extension, and types that use GeoJSON ask for it', (t) => {
  const dir = tempDir(t, 'portable');
  write(dir, 'a.js', '');
  write(dir, 'parts/index.js', '');
  const js = (text) => portable(text, join(dir, 'index.js'));
  assert.equal(js("import { a } from './a';\nexport * from './parts';"), "import { a } from './a.js';\nexport * from './parts/index.js';");
  assert.equal(js('const a = await import("./a");\nimport \'./a.js\';'), 'const a = await import("./a.js");\nimport \'./a.js\';');
  assert.equal(js("import { b } from '@tpg-kit/base';"), "import { b } from '@tpg-kit/base';");
  assert.throws(() => js("import { b } from './b';"), /no built file for from '\.\/b'/);
  const types = 'export declare const point: GeoJSON.Point;\n';
  assert.equal(portable(types, join(dir, 'a.d.ts')), `/// <reference types="geojson" />\n${types}`);
  assert.equal(js('// a GeoJSON.Point\n'), '// a GeoJSON.Point\n');
});

test("this repo's public packages come after the ones they depend on", () => {
  const names = publicPackages().map((p) => p.json.name);
  for (const { json } of publicPackages()) {
    for (const name of Object.keys(json.dependencies ?? {}).filter((n) => n.startsWith('@tpg-kit/'))) {
      assert.ok(names.includes(name) && names.indexOf(name) < names.indexOf(json.name), `${name} before ${json.name}`);
    }
  }
});
