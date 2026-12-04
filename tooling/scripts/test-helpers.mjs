// Shared by the tooling/scripts/*.test.mjs suites (`pnpm test:tooling`, Node's own test runner).
// Every suite works in folders under the OS temp folder, never in this repo. None needs a list of
// names: the privacy sweep's fixtures are synthetic long numbers (D77).

import { execFileSync, spawnSync } from 'node:child_process';
import { copyFileSync, mkdirSync, mkdtempSync, realpathSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join, relative, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

export const repoRoot = resolve(dirname(fileURLToPath(import.meta.url)), '..', '..');

/** process.env without GIT_*: run from a git hook, GIT_DIR would point a temp repo's git at this repo. */
export function cleanEnv(extra = {}) {
  const env = {};
  for (const [k, v] of Object.entries(process.env)) if (!/^GIT_/i.test(k)) env[k] = v;
  for (const [k, v] of Object.entries(extra)) {
    if (v === undefined) delete env[k];
    else env[k] = v;
  }
  return env;
}

/** A new, empty folder under the OS temp folder, removed when the test ends. */
export function tempDir(t, label = 'tmp') {
  const dir = realpathSync.native(mkdtempSync(join(tmpdir(), `tpg-kit-${label}-`)));
  if (!relative(repoRoot, dir).startsWith('..')) throw new Error(`a temp folder inside the repo: ${dir}`);
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  return dir;
}

/** Writes a file under `root`, making its folders. `content` is a string (UTF-8) or a Buffer. */
export function write(root, rel, content) {
  const path = join(root, rel);
  mkdirSync(dirname(path), { recursive: true });
  writeFileSync(path, content);
}

/** Copies files of this repo to the same repo-relative paths under `root`. */
export function copyFromRepo(root, ...paths) {
  for (const p of paths) {
    mkdirSync(dirname(join(root, p)), { recursive: true });
    copyFileSync(join(repoRoot, p), join(root, p));
  }
}

/** git in a temp repo: its own identity, no line-ending conversion, no signing. `input` goes to stdin. */
export function git(dir, args, input) {
  return execFileSync(
    'git',
    [
      '-C',
      dir,
      '-c',
      'core.autocrlf=false',
      '-c',
      'core.safecrlf=false',
      '-c',
      'commit.gpgsign=false',
      '-c',
      'tag.gpgsign=false',
      '-c',
      'user.name=fx',
      '-c',
      'user.email=fx@fx',
      ...args,
    ],
    input === undefined ? { env: cleanEnv(), encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'] } : { env: cleanEnv(), encoding: 'utf8', input },
  );
}

/** Runs a Node script. Returns { code, stdout, stderr, out } (out: both streams). */
export function runNode(script, args = [], { cwd, env = {} } = {}) {
  const r = spawnSync(process.execPath, [script, ...args], { cwd, env: cleanEnv(env), encoding: 'utf8' });
  if (r.error) throw r.error;
  return { code: r.status, stdout: r.stdout, stderr: r.stderr, out: `${r.stdout}${r.stderr}` };
}

/** Did a script die on an exception (a stack trace) rather than print its own message? */
export const hasStackTrace = (out) => /^\s+at \S/m.test(out) || /^node:internal/m.test(out);

/** Fails if `text` holds any planted secret, without printing it. */
export function assertNoLeak(assert, text, secrets) {
  const low = text.normalize('NFC').toLowerCase();
  for (const s of secrets) {
    assert.ok(!low.includes(s.normalize('NFC').toLowerCase()), 'the output holds a planted value');
  }
}
