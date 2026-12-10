#!/usr/bin/env node
// Deploys in one command, from the checkout's root:
//   pnpm deploy:preview [--dry-run]
//   pnpm deploy:production [--dry-run]
//   pnpm deploy:docs [--dry-run]
//   pnpm deploy:rollback -- --env preview|production [--version <id>] [--dry-run]
// The targets (Pages projects, addresses, Workers) are tooling/deploy.config.mjs's. The Worker goes out
// through its own guard (apps/worker/scripts/deploy.mjs), which checks wrangler.toml's environment.
//
// A deploy, in order:
//   1. refuses production unless the tree is clean and on main; refuses either one while a stray
//      wrangler config is there, or without the maps key;
//   2. the checks, cheapest first: check:format, check:lint, the deploy's own tests (this script's,
//      tooling/scripts/deploy.test.mjs, and the guard's, apps/worker/test/deploy.test.ts: seconds each),
//      and typecheck. The other tests are ci:local's, which runs before a commit (and before a CI deploy);
//   3. builds the site (build:preview / build:worker) with the maps key, before anything goes out, so a
//      build that fails deploys nothing;
//   4. notes the live versions to roll back to: the Worker's (stops here if it can't) and the site's;
//   5. deploys the backend through the guard, quietly (`--quiet`: no binding table);
//   6. deploys the site to its Pages project, on main;
//   7. the smoke checks: the site's home page (this build's), a route and /sw.js; the Worker's /csvs;
//      on the preview, a write answers 403 read_only;
//   8. a summary: what went out, the versions to roll back to, and the rollback commands.
// A step that fails stops the rest, and prints the rollback for whatever had gone out.
// `--dry-run` runs 1, 2 and 3, the guard's own dry run for 5 (a build: nothing deployed), and says what
// 4, 6 and 7 would do: nothing reaches Cloudflare.
//
// The docs site (apps/docs, D82: DOCS_TARGET) deploys on its own, with no Worker and no maps key:
//   1. refuses unless the tree is clean and on main; refuses while a stray wrangler config is there, or git ignores a
//      file in apps/docs/public (Astro copies it whole into the upload);
//   2. the checks: check:format, check:lint, this script's tests and typecheck;
//   3. builds it (pnpm --filter docs build);
//   4. notes its live deployment, to roll back to;
//   5. deploys it to its Pages project, on main;
//   6. the smoke checks: the home page (this build's), a reference page, and the 404 page;
//   7. a summary: what went out, and Pages' rollback.
// Its `--dry-run` runs 1, 2 and 3, and says what 4, 5 and 6 would do.
//
// The maps key comes from VITE_GOOGLE_MAPS_KEY, or else from a key file outside the repo
// (TPG_MAPS_KEY_FILE, by default ~/tpg-kit-parity/maps-key.txt). Only the site's build gets it, and
// Cloudflare's credentials (CLOUDFLARE_API_TOKEN, CLOUDFLARE_ACCOUNT_ID: CI's) go to wrangler only.
// Every line this script prints, its children's output included, has the key, Cloudflare's token, the
// account's name (as wrangler's cache has it, or beside its id), any workers.dev address, account id,
// email address and long digit run taken out first (scrub). A child's environment drops the secrets'
// names in any case (Windows reads them so).

import { spawnSync } from 'node:child_process';
import { existsSync, readFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { homedir } from 'node:os';
import { basename, dirname, isAbsolute, join, relative, resolve, sep } from 'node:path';
import { fileURLToPath } from 'node:url';
import { ENVIRONMENTS } from '../../apps/worker/scripts/deploy.mjs';
import { CONFIG_PATH, REPO_ROOT, strayConfigs, PACKAGE_DIR as WORKER_DIR, withoutLeadingDashDash, wranglerEnv } from '../../apps/worker/scripts/wrangler.mjs';
import { DEPLOY_TARGETS, DOCS_CHECKS, DOCS_TARGET, PAGES_BRANCH, SITE_CHECKS, WORKER_CHECK } from '../deploy.config.mjs';

/** Cellery's folder: the site is built and deployed from it (its functions/ go with the build). */
export const CELLERY_DIR = join(REPO_ROOT, 'apps', 'cellery');

/** The docs site's folder: it's built and deployed from it. */
export const DOCS_DIR = join(REPO_ROOT, 'apps', 'docs');

/** Where each step runs. */
const DIRS = { root: REPO_ROOT, worker: WORKER_DIR, cellery: CELLERY_DIR, docs: DOCS_DIR };

/** The maps key's variable: Cellery's build reads it (apps/cellery/src/site.config.ts). */
export const MAPS_KEY_VAR = 'VITE_GOOGLE_MAPS_KEY';

/** The variable that names the key file, when the key isn't in the environment. */
export const MAPS_KEY_FILE_VAR = 'TPG_MAPS_KEY_FILE';

/** The key file on the owner's machine, outside the repo. */
export const defaultKeyFile = (home = homedir()) => join(home, 'tpg-kit-parity', 'maps-key.txt');

/** Cloudflare's credentials, as CI gives them to wrangler (on the owner's machine, wrangler's own login). */
export const CLOUDFLARE_VARS = ['CLOUDFLARE_API_TOKEN', 'CLOUDFLARE_ACCOUNT_ID'];

/** A Worker version's id, as wrangler gives it. */
export const VERSION_ID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;

const USAGE = [
  'pnpm deploy:preview [--dry-run]',
  'pnpm deploy:production [--dry-run]',
  'pnpm deploy:docs [--dry-run]',
  'pnpm deploy:rollback -- --env preview|production [--version <id>] [--dry-run]',
];

/** The checks before a deploy, cheapest first: ci:local's quick ones and the deploy's own tests. */
export const CHECKS = [
  { name: 'check:format', tool: 'pnpm', args: ['check:format'], cwd: 'root' },
  { name: 'check:lint', tool: 'pnpm', args: ['check:lint'], cwd: 'root' },
  { name: "the deploy script's tests", tool: 'node', args: ['--test', 'tooling/scripts/deploy.test.mjs'], cwd: 'root' },
  { name: "the Worker guard's tests", tool: 'node', args: ['node_modules/vitest/vitest.mjs', 'run', 'test/deploy.test.ts'], cwd: 'worker' },
  { name: 'typecheck', tool: 'pnpm', args: ['typecheck'], cwd: 'root' },
];

/** The docs site's checks: the same, but the Worker guard's tests (it has no Worker). */
export const DOCS_DEPLOY_CHECKS = CHECKS.filter((c) => c.cwd !== 'worker');

/** An argument, for a refusal: an option's name, never a value someone typed. */
const named = (a) => (a.startsWith('-') ? JSON.stringify(a.split('=')[0]) : 'an argument');

/**
 * What the command line asks for, or why it's refused. `given`: the arguments after deploy.mjs, the
 * command word first (`preview`, `production`, `rollback`), then what pnpm hands on (its leading `--`
 * dropped, as the guard does).
 */
export function parseArgs(given) {
  const [command, ...rest] = given;
  const argv = withoutLeadingDashDash(rest);
  if (ENVIRONMENTS.includes(command) || command === 'docs') {
    let dryRun = false;
    for (const a of argv) {
      if (a === '--dry-run' && !dryRun) dryRun = true;
      else return { ok: false, reason: `${named(a)} isn't an option of a deploy: --dry-run is its one` };
    }
    return command === 'docs' ? { ok: true, command: 'docs', dryRun } : { ok: true, command: 'deploy', env: command, dryRun };
  }
  if (command === 'rollback') {
    let env;
    let version;
    let dryRun = false;
    for (let i = 0; i < argv.length; i++) {
      const a = argv[i];
      const [name, inline] = a.startsWith('--') && a.includes('=') ? [a.slice(0, a.indexOf('=')), a.slice(a.indexOf('=') + 1)] : [a, undefined];
      if (name === '--env' && env === undefined) {
        const value = inline ?? argv[++i];
        if (!ENVIRONMENTS.includes(value)) return { ok: false, reason: `--env must be ${ENVIRONMENTS.join(' or ')}` };
        env = value;
      } else if (name === '--version' && version === undefined) {
        const value = inline ?? argv[++i];
        if (!VERSION_ID.test(value ?? '')) {
          return { ok: false, reason: "--version takes a Worker version's id (a UUID: a deploy's summary gives the one to go back to)" };
        }
        version = value;
      } else if (a === '--dry-run' && !dryRun) {
        dryRun = true;
      } else {
        return { ok: false, reason: `${named(a)} isn't an option of a rollback (--env, --version, --dry-run, each once)` };
      }
    }
    if (env === undefined) return { ok: false, reason: 'name the environment: --env preview or --env production' };
    return { ok: true, command: 'rollback', env, version, dryRun };
  }
  return { ok: false, reason: `deploy.mjs runs preview, production, docs or rollback, not ${JSON.stringify(command ?? '')}` };
}

/**
 * Text as this script prints it, with the secrets given taken out, each as `<its label>` (the maps key,
 * Cloudflare's token, the account's name: `{ label: value or values }`, the longest first, none under 3
 * characters), then anything that names the account or a person: a workers.dev address, a run of 32 hex
 * digits (an account id, whatever is next to it but another hex digit), an email address, a run of 17 or
 * more digits (a Discord id: the client id is in wrangler.toml's vars), and an account's name where
 * wrangler prints one beside its id (its list of accounts, `name`: `id`, and whoami's table, │ name │ id │).
 */
export function scrub(text, secrets = {}) {
  let t = String(text);
  const known = Object.entries(secrets)
    .flatMap(([label, v]) => (Array.isArray(v) ? v : [v]).filter((s) => typeof s === 'string' && s.trim().length >= 3).map((s) => [label, s]))
    .sort((a, b) => b[1].length - a[1].length);
  for (const [label, s] of known) t = t.split(s).join(`<${label}>`);
  return t
    .replace(/\b(?:[a-z0-9-]+\.)+workers\.dev\b/gi, '<workers.dev address>')
    .replace(/(?<![0-9a-f])[0-9a-f]{32}(?![0-9a-f])/gi, '<account id>')
    .replace(/[\w.+-]+@(?:[\w-]+\.)+[a-z]{2,}\b/gi, '<email>')
    .replace(/(?<!\d)\d{17,}(?!\d)/g, '<id>')
    .replace(/`[^`\n]*`(?=: `<account id>`)/g, '`<account name>`')
    .replace(/│[^│\n]*│(?=\s*<account id>\s*│)/g, '│ <account name> │');
}

/**
 * The account's name as wrangler keeps it (`wrangler-account.json` in its cache: WRANGLER_CACHE_DIR, or
 * each package's node_modules/.cache/wrangler or .wrangler/cache), read from this machine's files, for
 * the scrub. None before wrangler first picks the account.
 */
export function cachedAccountNames({ readText = readOrUndefined, env = process.env } = {}) {
  const dirs = [
    env.WRANGLER_CACHE_DIR,
    ...[WORKER_DIR, CELLERY_DIR, DOCS_DIR].flatMap((d) => [join(d, 'node_modules', '.cache', 'wrangler'), join(d, '.wrangler', 'cache')]),
  ];
  const names = new Set();
  for (const dir of dirs.filter(Boolean)) {
    try {
      const name = JSON.parse(readText(join(dir, 'wrangler-account.json')) ?? 'null')?.account?.name;
      if (typeof name === 'string' && name.trim() !== '') names.add(name.trim());
    } catch {}
  }
  return [...names];
}

/** What a run scrubs besides the patterns: Cloudflare's credentials from the environment, and the account's name. */
const runSecrets = (d) => ({
  'Cloudflare token': d.env.CLOUDFLARE_API_TOKEN,
  'account id': d.env.CLOUDFLARE_ACCOUNT_ID,
  'account name': cachedAccountNames({ readText: d.readText, env: d.env }),
});

/** Where a key file is outside the repo (a key in the repo could be committed). */
const outsideRepo = (file) => {
  const rel = relative(REPO_ROOT, resolve(file));
  return rel.startsWith('..') || isAbsolute(rel);
};

/** A file's text, or undefined if it can't be read. */
const readOrUndefined = (path) => {
  try {
    return readFileSync(path, 'utf8');
  } catch {
    return undefined;
  }
};

/**
 * The maps key: the environment's VITE_GOOGLE_MAPS_KEY, or else the key file's (TPG_MAPS_KEY_FILE, by
 * default ~/tpg-kit-parity/maps-key.txt), trimmed. A refusal says where it looked, never what it found.
 * @param {Record<string, string | undefined>} env
 * @param {{ readText?: (path: string) => string | undefined, home?: string }} [o]
 * @returns {{ ok: true, key: string, source: string } | { ok: false, reason: string }}
 */
export function resolveMapsKey(env, { readText = readOrUndefined, home } = {}) {
  const check = (raw, source) => {
    const key = raw.trim();
    if (key === '') return { ok: false, reason: `the maps key in ${source} is empty` };
    if (!/^[\x21-\x7e]+$/.test(key)) return { ok: false, reason: `the maps key in ${source} isn't one word of plain characters` };
    return { ok: true, key, source };
  };
  if (typeof env[MAPS_KEY_VAR] === 'string' && env[MAPS_KEY_VAR] !== '') return check(env[MAPS_KEY_VAR], MAPS_KEY_VAR);
  const file = env[MAPS_KEY_FILE_VAR] || defaultKeyFile(home);
  if (!outsideRepo(file))
    return { ok: false, reason: `the maps key file is inside the repo (${MAPS_KEY_FILE_VAR}): keep it outside, where it can't be committed` };
  const text = readText(file);
  if (text === undefined) {
    return { ok: false, reason: `no maps key: set ${MAPS_KEY_VAR}, or put the key in ${file} (${MAPS_KEY_FILE_VAR} names another file)` };
  }
  return check(text, `the key file ${file}`);
}

/**
 * A child's environment: this one's without the maps key and Cloudflare's credentials, then the key
 * for the site's build only (`maps`) and the credentials for wrangler only (`cloudflare`), with
 * wrangler's metrics, error reports and banner off (apps/worker/scripts/wrangler.mjs).
 */
export function childEnv(base, { maps, cloudflare = false } = {}) {
  const env = { ...base };
  // in any case: on Windows a child reads `vite_google_maps_key` as the key (elsewhere it costs nothing)
  const secret = [MAPS_KEY_VAR, ...CLOUDFLARE_VARS];
  for (const k of Object.keys(env)) if (secret.includes(k.toUpperCase())) delete env[k];
  if (cloudflare) for (const k of CLOUDFLARE_VARS) if (base[k] !== undefined) env[k] = base[k];
  if (maps !== undefined) env[MAPS_KEY_VAR] = maps;
  return wranglerEnv(env);
}

/** pnpm, as the one running this script (npm_execpath), or the one on the PATH. */
function pnpmCommand(env = process.env) {
  const p = env.npm_execpath;
  if (p && /pnpm/i.test(basename(p))) return /\.[cm]?js$/i.test(p) ? { file: process.execPath, pre: [p], shell: false } : { file: p, pre: [], shell: false };
  return { file: 'pnpm', pre: [], shell: process.platform === 'win32' };
}

/** The wrangler CLI a package depends on (the catalog's): Cellery's deploys the site, the Worker's the rest. */
function wranglerBinIn(dir) {
  const require = createRequire(join(dir, 'package.json'));
  return join(dirname(require.resolve('wrangler/package.json')), 'bin', 'wrangler.js');
}

/**
 * Run a step: `tool` is git, pnpm, node or wrangler, `cwd` one of root, worker, cellery and docs. Its output
 * is kept, never streamed, so it's scrubbed before it's shown; stdin is closed, so wrangler never waits
 * on a prompt.
 * @returns {{ status: number, stdout: string, stderr: string }}
 */
export function execStep(tool, args, { cwd = 'root', maps, cloudflare = false } = {}) {
  const env = childEnv(process.env, { maps, cloudflare });
  const where = DIRS[cwd];
  let file = process.execPath;
  let pre = [];
  let shell = false;
  if (tool === 'git') file = 'git';
  else if (tool === 'pnpm') ({ file, pre, shell } = pnpmCommand());
  else if (tool === 'wrangler') pre = [wranglerBinIn(where)];
  else if (tool !== 'node') throw new Error(`no such tool: ${tool}`);
  const r = spawnSync(file, [...pre, ...args], {
    cwd: where,
    env,
    shell,
    stdio: ['ignore', 'pipe', 'pipe'],
    encoding: 'utf8',
    maxBuffer: 512 * 1024 * 1024,
    windowsHide: true,
  });
  return { status: r.status ?? 1, stdout: r.stdout ?? '', stderr: `${r.stderr ?? ''}${r.error ? `\n${r.error.message}` : ''}` };
}

/**
 * The wrangler configs `wrangler pages deploy` would read (Cellery and the docs site have none of their own): from
 * the folder it runs in (`from`: Cellery's, or the docs site's) up to the filesystem's root, as wrangler's own search
 * goes, above the checkout too.
 */
export function siteStrays({ exists = existsSync, from = CELLERY_DIR } = {}) {
  const found = [];
  for (let dir = from; ; dir = dirname(dir)) {
    for (const name of ['wrangler.toml', 'wrangler.json', 'wrangler.jsonc']) if (exists(join(dir, name))) found.push(join(dir, name));
    if (dirname(dir) === dir) break;
  }
  const redirect = join(from, '.wrangler', 'deploy', 'config.json');
  if (exists(redirect)) found.push(redirect);
  return found;
}

/** The stray configs `wrangler pages deploy` would read for the docs site: from its folder up. */
export const docsStrays = ({ exists } = {}) => siteStrays({ exists, from: DOCS_DIR });

/** Every stray config: the Worker's (wrangler.mjs's strayConfigs) and the site's. */
export const allStrays = () => [...strayConfigs(), ...siteStrays()];

/** A path from the checkout's root, with forward slashes. */
const fromRoot = (p) => relative(REPO_ROOT, p).split(sep).join('/');

/**
 * The folders whose files reach the upload as they are, not through the build's modules: Cellery's
 * public/ (Vite copies it whole into dist/, dotfiles too), its functions/ (wrangler bundles them with the
 * site) and @tpg-kit/geodata's data/ (vite/geodata.ts copies it whole into dist/data/). The rest of dist/
 * is Vite's output from the modules the build imports.
 */
export const UPLOADED_AS_IS = ['apps/cellery/public', 'apps/cellery/functions', 'packages/geodata/data'];

/**
 * The same for the docs site: its public/, which Astro copies whole into dist/, and its pages' folder, where every
 * Markdown file becomes a page. Less the API reference in it, which every build writes anew (gitignored, DOCS_GENERATED).
 */
export const DOCS_UPLOADED_AS_IS = ['apps/docs/public', 'apps/docs/src/content/docs'];
export const DOCS_GENERATED = ['apps/docs/src/content/docs/reference'];

/**
 * Why the upload would carry a file git ignores (an .env, a log, notes: .gitignore, .git/info/exclude and
 * the user's excludes file, as `--exclude-standard` reads them), or null. Both environments: whatever is
 * in those folders is served. A file git doesn't ignore is either tracked or, for production, refused by
 * the clean-tree check.
 */
export function ignoredUploadProblem(exec, folders = UPLOADED_AS_IS, generated = []) {
  const pathspecs = [...folders, ...generated.map((g) => `:(exclude)${g}`)];
  const r = exec('git', ['ls-files', '--others', '--ignored', '--exclude-standard', '--', ...pathspecs], { cwd: 'root' });
  if (r.status !== 0) return "git couldn't list the ignored files in the folders the upload carries as they are";
  const files = r.stdout.split('\n').filter((l) => l.trim() !== '');
  if (files.length === 0) return null;
  const shown = files
    .slice(0, 10)
    .map((f) => `\n    ${f}`)
    .join('');
  return `git ignores ${files.length === 1 ? '1 file' : `${files.length} files`} the upload would carry as ${files.length === 1 ? 'it is' : 'they are'} (${folders.join(', ')} go${folders.length === 1 ? 'es' : ''} up whole): delete or move ${files.length === 1 ? 'it' : 'them'} first${shown}${files.length > 10 ? '\n    …' : ''}`;
}
/** Why `what` can't deploy from this tree (not main, or changes), or null. */
export function treeProblem(exec, what = 'production') {
  const branch = exec('git', ['symbolic-ref', '--quiet', '--short', 'HEAD'], { cwd: 'root' });
  if (branch.status !== 0) return `${what} deploys from main, and HEAD is detached`;
  const name = branch.stdout.trim();
  if (name !== 'main') return `${what} deploys from main, and this is ${JSON.stringify(name)}`;
  const status = exec('git', ['status', '--porcelain', '--untracked-files=normal'], { cwd: 'root' });
  if (status.status !== 0) return "git couldn't say whether the tree is clean";
  const lines = status.stdout.split('\n').filter((l) => l.trim() !== '');
  if (lines.length) {
    const shown = lines
      .slice(0, 10)
      .map((l) => `\n    ${l}`)
      .join('');
    return `${what} deploys a clean tree, and ${lines.length} ${lines.length === 1 ? 'path has' : 'paths have'} changes (commit or remove them):${shown}${lines.length > 10 ? '\n    …' : ''}`;
  }
  return null;
}

/** The last lines of a step's output, for a failure. */
const tail = (r, n = 40) =>
  `${r.stdout}\n${r.stderr}`
    .split(/\r?\n/)
    .filter((l) => l.trim() !== '')
    .slice(-n)
    .map((l) => `    | ${l}`)
    .join('\n');

/** The wrangler arguments that list a Worker environment's deployments, as JSON. */
export const deploymentsArgs = (env) => ['deployments', 'list', '--json', '--env', env, '--config', CONFIG_PATH];

/**
 * The Worker's live version from `wrangler deployments list --json` (oldest first; sorted again here):
 * the latest deployment's one version. Never shows the list (it names who deployed).
 * @returns {{ ok: true, version: string } | { ok: false, reason: string }}
 */
export function liveVersion(r) {
  if (r.status !== 0) return { ok: false, reason: `wrangler deployments list failed:\n${tail(r, 8)}` };
  let list;
  try {
    list = JSON.parse(r.stdout.slice(r.stdout.indexOf('[')));
  } catch {
    return { ok: false, reason: "wrangler deployments list didn't give a list" };
  }
  if (!Array.isArray(list) || list.length === 0) return { ok: false, reason: 'the Worker has no deployment' };
  const latest = [...list].sort((a, b) => String(a?.created_on).localeCompare(String(b?.created_on))).at(-1);
  const versions = (latest?.versions ?? []).filter((v) => Number(v?.percentage) > 0);
  if (versions.length !== 1 || !VERSION_ID.test(String(versions[0]?.version_id))) {
    return { ok: false, reason: "the Worker's live deployment isn't one version at 100% (a gradual deploy?): roll it out or back by hand first" };
  }
  return { ok: true, version: versions[0].version_id };
}

/** The wrangler arguments that list a Pages project's production deployments, as JSON. */
export const siteDeploymentsArgs = (project) => ['pages', 'deployment', 'list', '--project-name', project, '--environment', 'production', '--json'];

/**
 * The site's live deployment from `wrangler pages deployment list --json` (newest first): its id and
 * its own pages.dev address, or undefined. Only those two fields are read (the list holds dashboard
 * links, which name the account).
 */
export function liveSiteDeployment(r, project) {
  if (r.status !== 0) return undefined;
  try {
    const first = JSON.parse(r.stdout.slice(r.stdout.indexOf('[')))[0];
    const id = String(first?.Id ?? '');
    const url = String(first?.Deployment ?? '');
    if (!VERSION_ID.test(id)) return undefined;
    return { id, url: new RegExp(`^https://[a-z0-9-]+\\.${project}\\.pages\\.dev/?$`).test(url) ? url : undefined };
  } catch {
    return undefined;
  }
}

/** The wrangler arguments that deploy the built site (from Cellery's folder, so its functions/ go too). */
export const siteDeployArgs = (project) => ['pages', 'deploy', 'dist', '--project-name', project, '--branch', PAGES_BRANCH];

/** The entry script a built index.html loads (`/assets/index-….js`), or undefined. */
export function entryScript(html) {
  return /<script\b[^>]*\bsrc="(\/assets\/[^"?#]+\.js)"/.exec(html ?? '')?.[1];
}

/**
 * The smoke checks for a target, each a request and what its answer must be. `entry`: the build's entry
 * script, which the home page must load (so it's this build, not the one before). Only the preview
 * gets a write: a POST /s with no URL, which the read-only gate answers 403 read_only and the handler,
 * were the gate off, 400 without storing anything.
 */
export function smokeChecks(target, entry) {
  const html = (res) =>
    /text\/html/i.test(res.headers.get('content-type') ?? '') ? null : `not HTML (${res.headers.get('content-type') ?? 'no content type'})`;
  const status = (want) => (res) => (res.status === want ? null : `${res.status}, not ${want}`);
  const site = target.site.origin;
  const checks = SITE_CHECKS.map((path) => ({
    label: `the site's ${path === '/' ? 'home page' : path}`,
    method: 'GET',
    url: `${site}${path}`,
    check: (res, body) =>
      status(200)(res) ??
      (path === '/sw.js'
        ? /javascript/i.test(res.headers.get('content-type') ?? '')
          ? null
          : `not JavaScript (${res.headers.get('content-type') ?? 'no content type'})`
        : (html(res) ?? (path === '/' && entry && !body.includes(entry) ? "the page before this build's (its entry script isn't this build's)" : null))),
  }));
  checks.push({ label: `the Worker's ${WORKER_CHECK}`, method: 'GET', url: `${target.worker.origin}${WORKER_CHECK}`, check: (res) => status(200)(res) });
  if (target.readOnly) {
    checks.push({
      label: 'a write to the Worker',
      method: 'POST',
      url: `${target.worker.origin}/s`,
      body: '{}',
      check: (res, body) => {
        if (res.status !== 403) return `${res.status}, not 403 read_only`;
        try {
          return JSON.parse(body)?.code === 'read_only' ? null : 'a 403, but not read_only';
        } catch {
          return 'a 403, but not read_only';
        }
      },
    });
  }
  return checks;
}

/** Run the smoke checks, each tried a few times (a new deployment can take a moment to reach every edge): the failures. */
export async function runSmoke(checks, { fetch, sleep, attempts = 6, delayMs = 5000, say }) {
  const failed = [];
  for (const c of checks) {
    let problem;
    for (let i = 1; i <= attempts; i++) {
      try {
        const res = await fetch(c.url, {
          method: c.method,
          redirect: 'manual',
          headers: { 'cache-control': 'no-cache', ...(c.body ? { 'content-type': 'application/json' } : {}) },
          ...(c.body ? { body: c.body } : {}),
          signal: AbortSignal.timeout(20_000),
        });
        problem = c.check(res, await res.text());
      } catch (e) {
        problem = `no answer (${e?.name ?? 'error'})`;
      }
      if (problem === null) break;
      if (i < attempts) await sleep(delayMs);
    }
    say(`  ${problem === null ? '✓' : '✗'} ${c.label}: ${c.method} ${c.url}${problem === null ? '' : `: ${problem}`}`);
    if (problem !== null) failed.push(c.label);
  }
  return failed;
}

/** How to put the site (or the docs: `label`) back: Pages' own rollback, in the dashboard. */
const siteRollback = (target, before, label = 'the site') =>
  `${label}: Cloudflare's dashboard, Workers & Pages, ${target.site.project}, Deployments: on ${
    before ? `the one that was live before (${before.id}${before.url ? `, ${before.url}` : ''})` : 'the production deployment before this one'
  }, the ⋯ menu, "Rollback to this deployment"`;

/** How to put the Worker back. */
const workerRollback = (env, version) => `the backend: pnpm deploy:rollback -- --env ${env} --version ${version ?? '<the version before>'}`;

/** The defaults for a real run: this machine's processes, network, clock and files. */
function realDeps() {
  return {
    exec: execStep,
    fetch: globalThis.fetch,
    sleep: (ms) => new Promise((r) => setTimeout(r, ms)),
    out: (line) => console.log(line),
    env: process.env,
    readText: readOrUndefined,
    home: homedir(),
    strays: allStrays,
    docsStrays,
    now: () => Date.now(),
  };
}

/**
 * Deploy an environment: the exit code. `deps` stands in for the processes, the network, the clock and
 * the files (a test passes its own; nothing then runs or reaches Cloudflare).
 */
export async function deploy({ env, dryRun = false }, deps = {}) {
  const d = { ...realDeps(), ...deps };
  const target = DEPLOY_TARGETS[env];
  const secrets = runSecrets(d);
  const say = (text = '') => d.out(scrub(text, secrets));
  const since = (t0) => `${Math.round((d.now() - t0) / 1000)} s`;
  const refuse = (reason) => {
    say(`deploy:${env} refused: ${reason}.\nNothing was deployed.`);
    return 1;
  };
  const wentOut = { backend: false, site: false };
  const before = { worker: undefined, site: undefined };
  const stopped = (why) => {
    say(`\ndeploy:${env} stopped: ${why}. Nothing after it ran.`);
    if (!wentOut.backend && !wentOut.site) {
      say('Nothing had gone out.');
      return 1;
    }
    say('To roll back what had gone out:');
    if (wentOut.backend) say(`  ${workerRollback(env, before.worker)}${wentOut.backend === 'maybe' ? ' (if it changed: wrangler deployments list says)' : ''}`);
    if (wentOut.site) say(`  ${siteRollback(target, before.site)}`);
    return 1;
  };

  say(`deploy:${env}${dryRun ? ' --dry-run (builds; deploys nothing, asks Cloudflare nothing)' : ''}`);
  say(`  the site to Pages ${target.site.project} (${target.site.origin}), the backend to the Worker ${target.worker.name} (${target.worker.origin})`);

  // 1. the refusals
  say('\n1. before anything');
  if (env === 'production') {
    const problem = treeProblem(d.exec);
    if (problem) return refuse(problem);
    say('  ✓ on main, the tree clean');
  }
  const strays = d.strays();
  if (strays.length) {
    return refuse(
      `${strays.map(fromRoot).join(', ')} ${strays.length === 1 ? 'is a wrangler config' : 'are wrangler configs'} wrangler could read instead of this checkout's own: move it away first`,
    );
  }
  const key = resolveMapsKey(d.env, { readText: d.readText, home: d.home });
  if (!key.ok) return refuse(key.reason);
  secrets['maps key'] = key.key;
  say(`  ✓ the maps key, from ${key.source} (never shown)`);
  const ignored = ignoredUploadProblem(d.exec);
  if (ignored) return refuse(ignored);
  say('  ✓ nothing git ignores in what the upload carries as it is');

  // 2. the checks
  say('\n2. the checks');
  for (const c of CHECKS) {
    const t0 = d.now();
    const r = d.exec(c.tool, c.args, { cwd: c.cwd });
    if (r.status !== 0) {
      say(tail(r));
      return refuse(`${c.name} failed (its last lines are above)`);
    }
    say(`  ✓ ${c.name} (${since(t0)})`);
  }

  // 3. the site's build
  say(`\n3. the site's build: pnpm --filter cellery ${target.site.build}`);
  const t3 = d.now();
  const built = d.exec('pnpm', ['--filter', 'cellery', target.site.build], { cwd: 'root', maps: key.key });
  if (built.status !== 0) {
    say(tail(built));
    return refuse("the site's build failed (its last lines are above)");
  }
  const entry = entryScript(d.readText(join(CELLERY_DIR, 'dist', 'index.html')));
  say(`  ✓ built apps/cellery/dist (${since(t3)})${entry ? `, entry ${entry}` : ''}`);

  // 4. the live versions, to roll back to
  say('\n4. the live versions, to roll back to');
  if (dryRun) {
    say(
      `  (dry run) would note the Worker's (wrangler deployments list --env ${env}) and the site's (wrangler pages deployment list --project-name ${target.site.project})`,
    );
  } else {
    const live = liveVersion(d.exec('wrangler', deploymentsArgs(env), { cwd: 'worker', cloudflare: true }));
    if (!live.ok) return refuse(`I couldn't read the Worker's live version, to roll back to: ${live.reason}`);
    before.worker = live.version;
    before.site = liveSiteDeployment(d.exec('wrangler', siteDeploymentsArgs(target.site.project), { cwd: 'cellery', cloudflare: true }), target.site.project);
    say(`  the Worker: version ${before.worker}`);
    say(
      `  the site: ${before.site ? `deployment ${before.site.id}${before.site.url ? ` (${before.site.url})` : ''}` : "unknown (wrangler couldn't say): its dashboard lists them"}`,
    );
  }

  // 5. the backend, through the guard
  say(`\n5. the backend: pnpm --filter worker run deploy -- --env ${env} --quiet${dryRun ? ' --dry-run' : ''}`);
  const t5 = d.now();
  const backend = d.exec('pnpm', ['--filter', 'worker', 'run', 'deploy', '--', '--env', env, '--quiet', ...(dryRun ? ['--dry-run'] : [])], {
    cwd: 'root',
    cloudflare: !dryRun,
  });
  if (backend.status !== 0) {
    say(tail(backend));
    if (!dryRun) wentOut.backend = 'maybe';
    return stopped("the backend's deploy failed (its last lines are above)");
  }
  let after;
  if (dryRun) {
    say(`  ✓ built, deployed nothing (${since(t5)})`);
  } else {
    wentOut.backend = true;
    const live = liveVersion(d.exec('wrangler', deploymentsArgs(env), { cwd: 'worker', cloudflare: true }));
    after = live.ok ? live.version : undefined;
    say(`  ✓ deployed (${since(t5)}): ${after ? `version ${after}` : "the new version unknown (wrangler couldn't say)"}`);
    if (after && after === before.worker) say("  ! the live version didn't change: wrangler deployed nothing new?");
  }

  // 6. the site
  const pagesCommand = `wrangler pages deploy dist --project-name ${target.site.project} --branch ${PAGES_BRANCH}`;
  say(`\n6. the site: ${pagesCommand} (in apps/cellery)`);
  let siteUrl;
  if (dryRun) {
    say('  (dry run) would deploy it');
  } else {
    const t6 = d.now();
    const site = d.exec('wrangler', siteDeployArgs(target.site.project), { cwd: 'cellery', cloudflare: true });
    if (site.status !== 0) {
      say(tail(site));
      wentOut.site = 'maybe';
      return stopped("the site's deploy failed (its last lines are above)");
    }
    wentOut.site = true;
    siteUrl = /Take a peek over at (https:\/\/\S+)/.exec(site.stdout)?.[1];
    say(`  ✓ deployed (${since(t6)})${siteUrl ? `: ${siteUrl}` : ''}`);
  }

  // 7. the smoke checks
  say('\n7. the smoke checks');
  const checks = smokeChecks(target, entry);
  if (dryRun) {
    for (const c of checks) say(`  (dry run) would ask ${c.method} ${c.url}`);
  } else {
    const failed = await runSmoke(checks, { fetch: d.fetch, sleep: d.sleep, say });
    if (failed.length) return stopped(`${failed.length} of ${checks.length} smoke checks failed (${failed.join(', ')})`);
  }

  // 8. the summary
  if (dryRun) {
    say(`\ndeploy:${env} --dry-run: every step walked, nothing deployed. The real one: pnpm deploy:${env}`);
    return 0;
  }
  say(`\ndeploy:${env} done:`);
  say(`  the backend: the Worker ${target.worker.name}, version ${after ?? 'unknown'} (was ${before.worker}), at ${target.worker.origin}`);
  say(`  the site: Pages ${target.site.project}${siteUrl ? `, ${siteUrl}` : ''}, at ${target.site.origin}`);
  say(`  the checks: ${checks.length} of ${checks.length} passed`);
  say('To roll back:');
  say(`  ${workerRollback(env, before.worker)}`);
  say(`  ${siteRollback(target, before.site)}`);
  return 0;
}

/** The wrangler arguments that roll the Worker back (to `version`, or wrangler's pick, the latest stable one before). */
export const rollbackArgs = (env, version) => [
  'rollback',
  ...(version ? [version] : []),
  '--env',
  env,
  '--config',
  CONFIG_PATH,
  '--message',
  'pnpm deploy:rollback',
  '--yes',
];

/** Roll the Worker back: the exit code. The site's rollback is Pages' own, in the dashboard: printed. */
export async function rollback({ env, version, dryRun = false }, deps = {}) {
  const d = { ...realDeps(), ...deps };
  const target = DEPLOY_TARGETS[env];
  const secrets = runSecrets(d);
  const say = (text = '') => d.out(scrub(text, secrets));
  const strays = d.strays();
  if (strays.length) {
    say(
      `deploy:rollback refused: ${strays.map(fromRoot).join(', ')} ${strays.length === 1 ? 'is a wrangler config' : 'are wrangler configs'} wrangler could read instead: move it away first.`,
    );
    return 1;
  }
  const to = version ? `version ${version}` : 'the latest stable version before the live one (wrangler picks it)';
  const command = `wrangler rollback ${version ? `${version} ` : ''}--env ${env} --config apps/worker/wrangler.toml --message "pnpm deploy:rollback" --yes`;
  if (dryRun) {
    say(`deploy:rollback --dry-run: would roll the Worker ${target.worker.name} back to ${to}:\n  ${command}`);
    say(`And by hand, if it needs to go back too: ${siteRollback(target)}.`);
    return 0;
  }
  say(`deploy:rollback: the Worker ${target.worker.name} back to ${to}`);
  const r = d.exec('wrangler', rollbackArgs(env, version), { cwd: 'worker', cloudflare: true });
  const output = `${r.stdout}\n${r.stderr}`;
  for (const line of output.split(/\r?\n/).filter((l) => l.trim() !== '')) say(`    | ${line}`);
  const back = /Worker Version ([0-9a-f-]{36}) has been deployed to 100% of traffic/.exec(output)?.[1];
  if (r.status !== 0 || !back) {
    say(
      `deploy:rollback: the Worker was not rolled back (wrangler's output is above). Its versions: pnpm exec wrangler deployments list --env ${env} --config wrangler.toml, in apps/worker.`,
    );
    return 1;
  }
  say(`deploy:rollback done: the Worker ${target.worker.name} is on version ${back}.`);
  say(`If the site needs to go back too: ${siteRollback(target)}.`);
  return 0;
}

/** The assets a built docs home page loads (`/_astro/….css` and `.js`, named by their content's hash), each once. */
export function docsAssets(html) {
  return [...new Set([...(html ?? '').matchAll(/\b(?:src|href)="(\/_astro\/[^"?#]+\.(?:css|js))"/g)].map((m) => m[1]))];
}

/**
 * The docs site's smoke checks (DOCS_CHECKS), each a GET and what its answer must be: its status, HTML, and on the home
 * page, every one of this build's `assets`: an older build's page is caught when the assets changed, but a build that
 * only changed pages can keep the same ones.
 */
export function docsSmokeChecks(assets = []) {
  return DOCS_CHECKS.map(({ path, status }) => ({
    label: `the docs' ${path === '/' ? 'home page' : status === 404 ? '404 page' : path}`,
    method: 'GET',
    url: `${DOCS_TARGET.site.origin}${path}`,
    check: (res, body) => {
      if (res.status !== status) return `${res.status}, not ${status}`;
      if (!/text\/html/i.test(res.headers.get('content-type') ?? '')) return `not HTML (${res.headers.get('content-type') ?? 'no content type'})`;
      const missing = path === '/' ? assets.find((a) => !body.includes(a)) : undefined;
      if (missing) return `the page before this build's (it doesn't load this build's ${missing})`;
      return null;
    },
  }));
}

/**
 * Deploy the docs site: the exit code. `deps` as deploy()'s.
 */
export async function deployDocs({ dryRun = false }, deps = {}) {
  const d = { ...realDeps(), ...deps };
  const target = DOCS_TARGET;
  const secrets = runSecrets(d);
  const say = (text = '') => d.out(scrub(text, secrets));
  const since = (t0) => `${Math.round((d.now() - t0) / 1000)} s`;
  const refuse = (reason) => {
    say(`deploy:docs refused: ${reason}.\nNothing was deployed.`);
    return 1;
  };
  let before;
  let wentOut = false;
  const stopped = (why) => {
    say(`\ndeploy:docs stopped: ${why}. Nothing after it ran.`);
    if (!wentOut) {
      say('Nothing had gone out.');
      return 1;
    }
    say(`To roll back what had gone out:\n  ${siteRollback(target, before, 'the docs')}`);
    return 1;
  };

  say(`deploy:docs${dryRun ? ' --dry-run (builds; deploys nothing, asks Cloudflare nothing)' : ''}`);
  say(`  the docs site to Pages ${target.site.project} (${target.site.origin})`);

  // 1. the refusals
  say('\n1. before anything');
  const problem = treeProblem(d.exec, 'the docs site');
  if (problem) return refuse(problem);
  say('  ✓ on main, the tree clean');
  const strays = d.docsStrays();
  if (strays.length) {
    return refuse(
      `${strays.map(fromRoot).join(', ')} ${strays.length === 1 ? 'is a wrangler config' : 'are wrangler configs'} wrangler could read instead of this checkout's own: move it away first`,
    );
  }
  const ignored = ignoredUploadProblem(d.exec, DOCS_UPLOADED_AS_IS, DOCS_GENERATED);
  if (ignored) return refuse(ignored);
  say('  ✓ nothing git ignores in what the upload carries as it is');

  // 2. the checks
  say('\n2. the checks');
  for (const c of DOCS_DEPLOY_CHECKS) {
    const t0 = d.now();
    const r = d.exec(c.tool, c.args, { cwd: c.cwd });
    if (r.status !== 0) {
      say(tail(r));
      return refuse(`${c.name} failed (its last lines are above)`);
    }
    say(`  ✓ ${c.name} (${since(t0)})`);
  }

  // 3. the build
  say('\n3. the build: pnpm --filter docs build');
  const t3 = d.now();
  const built = d.exec('pnpm', ['--filter', 'docs', 'build'], { cwd: 'root' });
  if (built.status !== 0) {
    say(tail(built));
    return refuse('the build failed (its last lines are above)');
  }
  const assets = docsAssets(d.readText(join(DOCS_DIR, 'dist', 'index.html')));
  say(`  ✓ built apps/docs/dist (${since(t3)}), its home page loads ${assets.length} ${assets.length === 1 ? 'asset' : 'assets'} of this build's`);

  // 4. the live deployment, to roll back to
  say('\n4. the live deployment, to roll back to');
  if (dryRun) {
    say(`  (dry run) would note it (wrangler pages deployment list --project-name ${target.site.project})`);
  } else {
    before = liveSiteDeployment(d.exec('wrangler', siteDeploymentsArgs(target.site.project), { cwd: 'docs', cloudflare: true }), target.site.project);
    say(`  deployment ${before ? `${before.id}${before.url ? ` (${before.url})` : ''}` : "unknown (wrangler couldn't say): its dashboard lists them"}`);
  }

  // 5. the docs
  say(`\n5. the docs: wrangler pages deploy dist --project-name ${target.site.project} --branch ${PAGES_BRANCH} (in apps/docs)`);
  let siteUrl;
  if (dryRun) {
    say('  (dry run) would deploy it');
  } else {
    const t5 = d.now();
    const site = d.exec('wrangler', siteDeployArgs(target.site.project), { cwd: 'docs', cloudflare: true });
    if (site.status !== 0) {
      say(tail(site));
      wentOut = 'maybe';
      return stopped("the docs' deploy failed (its last lines are above)");
    }
    wentOut = true;
    siteUrl = /Take a peek over at (https:\/\/\S+)/.exec(site.stdout)?.[1];
    say(`  ✓ deployed (${since(t5)})${siteUrl ? `: ${siteUrl}` : ''}`);
  }

  // 6. the smoke checks
  say('\n6. the smoke checks');
  const checks = docsSmokeChecks(assets);
  if (dryRun) {
    for (const c of checks) say(`  (dry run) would ask ${c.method} ${c.url}`);
  } else {
    const failed = await runSmoke(checks, { fetch: d.fetch, sleep: d.sleep, say });
    if (failed.length) return stopped(`${failed.length} of ${checks.length} smoke checks failed (${failed.join(', ')})`);
  }

  // 7. the summary
  if (dryRun) {
    say('\ndeploy:docs --dry-run: every step walked, nothing deployed. The real one: pnpm deploy:docs');
    return 0;
  }
  say('\ndeploy:docs done:');
  say(`  the docs: Pages ${target.site.project}${siteUrl ? `, ${siteUrl}` : ''}, at ${target.site.origin}`);
  say(`  the checks: ${checks.length} of ${checks.length} passed`);
  say(`To roll back:\n  ${siteRollback(target, before, 'the docs')}`);
  return 0;
}

/** The command line: the exit code. */
export async function main(argv, deps = {}) {
  const parsed = parseArgs(argv);
  if (!parsed.ok) {
    (deps.out ?? console.log)(`deploy refused: ${parsed.reason}.\n  ${USAGE.join('\n  ')}`);
    return 1;
  }
  if (parsed.command === 'docs') return deployDocs(parsed, deps);
  return parsed.command === 'rollback' ? rollback(parsed, deps) : deploy(parsed, deps);
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  process.exit(await main(process.argv.slice(2)));
}
