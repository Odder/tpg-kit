#!/usr/bin/env node
// This package's wrangler, with Cloudflare's usage metrics and error reports off: wrangler.toml's
// `send_metrics = false` covers the metrics, the environment covers both (and the prompt that asks).
// `node scripts/wrangler.mjs dev …` (the `dev` script) is all its command line runs, on this
// machine only (no `--remote`) and on wrangler.toml: a deploy, a version or anything else that
// reaches Cloudflare goes through scripts/deploy.mjs's checks, which call runWrangler; through the root's
// one-command deploy (tooling/scripts/deploy.mjs: the Worker's deployments list and rollback on
// wrangler.toml by path, and the site's Pages deploy, with this file's environment); or is the owner's
// own `pnpm exec wrangler` (the runbook, README.md).

import { spawnSync } from 'node:child_process';
import { existsSync } from 'node:fs';
import { createRequire } from 'node:module';
import { dirname, join, relative, resolve, sep } from 'node:path';
import { fileURLToPath } from 'node:url';

/** The package's folder: wrangler runs in it. */
export const PACKAGE_DIR = resolve(dirname(fileURLToPath(import.meta.url)), '..');

/**
 * The config every wrangler command these scripts start is given, by path: the file the
 * guard reads. Without `--config`, wrangler takes the first wrangler.json, then wrangler.jsonc, it finds
 * walking up from its folder, before wrangler.toml, and follows a `.wrangler/deploy/config.json`
 * redirect; with it, it reads that file and nothing else.
 */
export const CONFIG_PATH = join(PACKAGE_DIR, 'wrangler.toml');

/** The checkout's root (the workspace's): stray configs are looked for up to it. */
export const REPO_ROOT = resolve(PACKAGE_DIR, '..', '..');

/** What wrangler would read instead of wrangler.toml, or be redirected by, were it not given it by path. */
const STRAY_CONFIGS = ['wrangler.json', 'wrangler.jsonc', join('.wrangler', 'deploy', 'config.json')];

/**
 * The stray configs from `from` up to `root`, both included: a wrangler.json or wrangler.jsonc, or a
 * deploy redirect. Wrangler is given wrangler.toml by path, so it reads none of them; the scripts still
 * refuse to start while one is there, as it means someone expects wrangler to read it.
 */
export function strayConfigs({ from = PACKAGE_DIR, root = REPO_ROOT } = {}) {
  const found = [];
  const top = resolve(root);
  for (let dir = resolve(from); ; dir = dirname(dir)) {
    for (const name of STRAY_CONFIGS) if (existsSync(join(dir, name))) found.push(join(dir, name));
    if (dir === top || dirname(dir) === dir) return found;
  }
}

/** Why a stray config stops the scripts: its path from the checkout's root. */
export function strayProblem(found) {
  const paths = found.map((p) => relative(REPO_ROOT, p).split(sep).join('/'));
  return `${paths.join(', ')} ${paths.length === 1 ? 'is a wrangler config' : 'are wrangler configs'} beside wrangler.toml (wrangler would read it, or follow it, were it not given wrangler.toml by path): move it away first`;
}

/**
 * The option names an argument sets, as wrangler's parser (yargs) reads it: `--remote=true` and
 * `--remote.x` set remote, `-lc` sets l and c, `--c` sets c. A value sets none.
 */
export function optionNames(arg) {
  // Two or more dashes: yargs reads `---remote` (key `-remote`) as an alias of remote, so every leading dash
  // goes.
  if (/^-{2,}[^-]/.test(arg)) return [arg.replace(/^-+/, '').split(/[=.]/)[0]];
  if (/^-[^-]/.test(arg)) return [...arg.slice(1).split('=')[0]];
  return [];
}

/**
 * The environment wrangler runs in: the caller's, with metrics and error reports off, and no banner, so
 * no update check asks npm's registry either (a build or the dev server asks nothing outside).
 * `quiet`: warnings and errors only, so a build doesn't list the bindings (the bucket's name, the vars)
 * in a log.
 */
export function wranglerEnv(env = process.env, { quiet = false } = {}) {
  return {
    ...env,
    WRANGLER_SEND_METRICS: 'false',
    WRANGLER_SEND_ERROR_REPORTS: 'false',
    WRANGLER_HIDE_BANNER: 'true',
    ...(quiet ? { WRANGLER_LOG: 'warn' } : {}),
  };
}

/** The wrangler CLI this package depends on (the catalog's). */
export function wranglerBin() {
  const require = createRequire(join(PACKAGE_DIR, 'package.json'));
  return join(dirname(require.resolve('wrangler/package.json')), 'bin', 'wrangler.js');
}

/** Run wrangler with `args` in the package's folder; its exit code. */
export function runWrangler(args, { quiet = false } = {}) {
  const r = spawnSync(process.execPath, [wranglerBin(), ...args], { cwd: PACKAGE_DIR, env: wranglerEnv(process.env, { quiet }), stdio: 'inherit' });
  return r.status ?? 1;
}

/**
 * The arguments without the one `--` in front: pnpm 10 hands a script the `--` of
 * `pnpm run deploy -- --env …`, as scripts/parity.mjs reads it. Only that one goes; a `--`
 * anywhere else stays, for the caller to refuse.
 */
export function withoutLeadingDashDash(argv) {
  return argv[0] === '--' ? argv.slice(1) : argv;
}

/** The commands the command line runs: only the local dev server. */
export const CLI_COMMANDS = ['dev'];

/**
 * A remote session runs the Worker on Cloudflare with its environment's bindings: production's bucket
 * with no READ_ONLY under `--env production`, and under the top level a bucket the guard can't show
 * is no real one (its name is all it has). So it's refused in every spelling, whatever the environment:
 * `--remote=false` too, which the dev server has no need of.
 */
const REMOTE = 'it runs on this machine only: a remote session runs the Worker on Cloudflare, with its environment’s bucket';

/** Options the dev server doesn't take: it runs on this package's wrangler.toml, and locally. */
const NOT_FOR_DEV = new Map([
  ['config', 'it runs on wrangler.toml'],
  ['c', 'it runs on wrangler.toml'],
  ['no-config', 'it runs on wrangler.toml'],
  ['remote', REMOTE],
  ['r', REMOTE],
]);

/**
 * The command line: `dev` and its options, or a refusal (exit 1) for anything else. The options are
 * what pnpm hands on after the script's own `dev` (`pnpm run dev -- --port 4119`): its `--` in front
 * goes, a `--` anywhere else is refused (wrangler would read what follows it another way). Wrangler is
 * given wrangler.toml by path, and nothing starts while a stray config is there.
 * @param {string[]} argv
 * @param {(args: string[]) => number} [run]
 * @param {{ strays?: () => string[] }} [o] the stray configs (a test passes its own)
 */
export function cli(argv, run = runWrangler, { strays = strayConfigs } = {}) {
  const [command, ...given] = argv;
  const refuse = (why) => {
    console.error(`scripts/wrangler.mjs ${command}: ${why}.`);
    return 1;
  };
  if (!CLI_COMMANDS.includes(command)) {
    console.error(
      `scripts/wrangler.mjs runs only ${CLI_COMMANDS.join(', ')}, not ${JSON.stringify(command ?? '')}: a deploy goes through \`pnpm run deploy -- --env preview|production\` (scripts/deploy.mjs).`,
    );
    return 1;
  }
  const options = withoutLeadingDashDash(given);
  if (options.includes('--')) return refuse(`a -- goes only in front of the options (pnpm run ${command} -- --port 4119)`);
  for (const arg of options) {
    const name = optionNames(arg).find((n) => NOT_FOR_DEV.has(n));
    if (name !== undefined) return refuse(`${arg.split('=')[0]} isn't for the dev server: ${NOT_FOR_DEV.get(name)}`);
  }
  const found = strays();
  if (found.length) return refuse(strayProblem(found));
  return run([command, ...options, '--config', CONFIG_PATH]);
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  process.exit(cli(process.argv.slice(2)));
}
