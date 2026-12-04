#!/usr/bin/env node
// The only way this package deploys (D70): `pnpm run deploy -- --env <preview|production> [options]`.
// wrangler.toml's top level is local only, so a deploy has to name its environment, and this script
// refuses one that doesn't, or that names any other. It passes on only the options below, none of
// which can aim the deploy somewhere else or change what it deploys with (a --var could switch the
// preview's READ_ONLY off, a --name or --config could aim it at production): anything else is
// refused. Then it reads the environment's config as wrangler does and refuses:
//   - production without DISCORD_CLIENT_ID among its vars, or with one that isn't a Discord app id (17 to
//     20 digits: D73 put it there; without it the Worker would stop checking that a sign-in token is this
//     app's, D74's lib/auth.ts, and with a blank one it would refuse every token). Never shown. A dry run
//     builds it anyway;
//   - the preview (D69) without READ_ONLY, with any var but ALLOWED_ORIGINS, READ_ONLY and
//     DISCORD_CLIENT_ID (a secret's name, the bot's address), with any binding but CSV_BUCKET (an R2 bucket the read-only
//     gate doesn't wrap, a KV namespace, a service, a secret store...), and, for a real deploy, with an
//     empty ALLOWED_ORIGINS (the runbook puts the preview's origin there) or without a DISCORD_CLIENT_ID that is a
//     Discord app id, as production's (without it D74's check is off on the preview; never shown). A dry
//     run builds it without those two.
// Wrangler is given wrangler.toml by path (`--config`), so it deploys with the config just checked, and
// nothing starts while a stray config is there (a wrangler.json or wrangler.jsonc up to the checkout's
// root, or a .wrangler/deploy/config.json redirect: wrangler.mjs's strayConfigs).
// `--dry-run` builds without deploying (the `build` script: `--dry-run --env preview --outdir dist --quiet`);
// `--quiet` is this script's own: wrangler prints warnings and errors only, so a build's log doesn't
// list the bindings (the bucket's name, the vars).

import { resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { CONFIG_PATH, runWrangler, strayConfigs, strayProblem, withoutLeadingDashDash } from './wrangler.mjs';

export const ENVIRONMENTS = ['preview', 'production'];

/** The options passed on: those with a value, and the flags. */
const WITH_VALUE = new Set(['--outdir', '--message', '--tag']);
const FLAGS = new Set(['--dry-run', '--minify']);

/**
 * The preview's vars (D69): what it may have, all of it. A secret or the bot's address is none of these;
 * the client id is the site's public app id (D73), so its sign-in works and its tokens are checked (D74).
 */
export const PREVIEW_VARS = ['ALLOWED_ORIGINS', 'DISCORD_CLIENT_ID', 'READ_ONLY'];

/**
 * Config keys that bind something to the Worker (wrangler's names), besides `r2_buckets` and `vars`: the
 * preview has none of them. A list under `durable_objects` and `queues` is the bindings themselves.
 */
const BINDINGS = [
  'kv_namespaces',
  'd1_databases',
  'durable_objects.bindings',
  'services',
  'queues.producers',
  'queues.consumers',
  'secrets_store_secrets',
  'hyperdrive',
  'vectorize',
  'ai',
  'browser',
  'images',
  'analytics_engine_datasets',
  'dispatch_namespaces',
  'send_email',
  'workflows',
  'mtls_certificates',
  'pipelines',
  'unsafe.bindings',
  'tail_consumers',
  'logfwdr.bindings',
];

/** A config key's value, by a dotted path. */
const at = (config, path) => path.split('.').reduce((o, k) => (o == null ? undefined : o[k]), config);
/** Is a binding key bound: a non-empty list or object, or any other value set. */
const bound = (value) =>
  Array.isArray(value) ? value.length > 0 : value !== undefined && value !== null && (typeof value !== 'object' || Object.keys(value).length > 0);

/**
 * Is this a Discord app id: 17 to 20 digits, no blank, no padding? A blank or padded id
 * would reach the Worker, which compares it with the app Discord names for a token and so would refuse
 * every one.
 */
const isAppId = (value) => typeof value === 'string' && /^\d{17,20}$/.test(value);

/** The hostnames an environment's routes answer for, lower case (`tpg.example.org/s/*` → `tpg.example.org`). */
export function routeHosts(config) {
  const routes = config?.routes ?? (config?.route ? [config.route] : []);
  return routes
    .map((r) => (typeof r === 'string' ? r : r?.pattern))
    .filter((p) => typeof p === 'string')
    .map((p) =>
      p
        .replace(/^\*\.?/, '')
        .split('/')[0]
        .toLowerCase(),
    );
}

/**
 * Why the preview's config can't be deployed (D69), or null. `real`: a deploy, not a dry run;
 * `productionHosts`: the hostnames production's routes answer for.
 */
export function previewProblem(config, { real, productionHosts = [] }) {
  // Its routes: custom domains only, never one of production's hostnames (the preview must never answer for production)
  for (const r of config?.routes ?? (config?.route ? [config.route] : [])) {
    const pattern = typeof r === 'string' ? r : r?.pattern;
    if (typeof r !== 'object' || r?.custom_domain !== true || typeof pattern !== 'string' || /[/*\s]/.test(pattern) || pattern === '') {
      return "the preview's routes are custom domains only, each a bare hostname with custom_domain = true: a zone route could catch production's paths";
    }
    if (productionHosts.includes(pattern.toLowerCase()))
      return "a preview route is one of production's hostnames: the preview must never answer for production";
  }
  const vars = config?.vars ?? {};
  if (vars.READ_ONLY === undefined || vars.READ_ONLY === '')
    return "the preview's vars have no READ_ONLY (wrangler.toml [env.preview.vars]): it would write to the production bucket";
  const extra = Object.keys(vars).filter((k) => !PREVIEW_VARS.includes(k));
  if (extra.length) return `the preview's vars hold ${extra.join(', ')}: the preview has no secrets and no bot (D69), only ${PREVIEW_VARS.join(', ')}`;
  const buckets = (config?.r2_buckets ?? []).map((b) => b?.binding);
  if (buckets.length !== 1 || buckets[0] !== 'CSV_BUCKET') return "the preview's one binding is CSV_BUCKET, the bucket the read-only gate wraps";
  const others = BINDINGS.filter((k) => bound(at(config, k)));
  if (others.length) return `the preview binds ${others.join(', ')}: its one binding is CSV_BUCKET`;
  if (real && (typeof vars.ALLOWED_ORIGINS !== 'string' || vars.ALLOWED_ORIGINS.trim() === '')) {
    return "the preview's ALLOWED_ORIGINS is empty: put the preview site's origin there first";
  }
  // as production's (D73, D74): without the site's app id the preview would take another app's tokens;
  // compared, never shown. A dry run builds it without, as production's does
  if (real && !isAppId(vars.DISCORD_CLIENT_ID)) {
    return "the preview's vars have no DISCORD_CLIENT_ID that is a Discord app id, 17 to 20 digits and nothing else (wrangler.toml [env.preview.vars]): without it D74's check is off there";
  }
  return null;
}

/**
 * What a deploy's arguments come to: the environment and wrangler's arguments, or why it's refused.
 * @param {string[]} argv the arguments after `deploy.mjs`
 * @param {{ productionVars?: () => Record<string, unknown>, previewConfig?: () => Record<string, unknown>, productionHosts?: () => string[] }} [o]
 *   the production vars, the preview's config and production's hostnames, read when needed
 */
export function checkDeployArgs(given, o = {}) {
  // pnpm 10 hands the script the `--` of `pnpm run deploy -- --env …`: the one in front goes, any other is refused
  const argv = withoutLeadingDashDash(given);
  let env;
  let quiet = false;
  const pass = [];
  for (let i = 0; i < argv.length; i++) {
    const a = argv[i];
    const [name, inline] = a.startsWith('--') && a.includes('=') ? [a.slice(0, a.indexOf('=')), a.slice(a.indexOf('=') + 1)] : [a, undefined];
    if (name === '--env' || name === '-e') {
      const value = inline ?? argv[++i];
      if (env !== undefined) return { ok: false, reason: 'name the environment once' };
      if (!ENVIRONMENTS.includes(value)) return { ok: false, reason: `--env must be ${ENVIRONMENTS.join(' or ')}, not ${JSON.stringify(value ?? '')}` };
      env = value;
    } else if (WITH_VALUE.has(name)) {
      const value = inline ?? argv[++i];
      if (value === undefined || value.startsWith('-')) return { ok: false, reason: `${name} needs a value` };
      pass.push(name, value);
    } else if (name === '--quiet' && inline === undefined) {
      quiet = true;
    } else if (FLAGS.has(name) && inline === undefined) {
      pass.push(name);
    } else if (a === '--') {
      return { ok: false, reason: 'a -- goes only in front of the options (pnpm run deploy -- --env …)' };
    } else {
      return { ok: false, reason: `${a} isn't an option this script passes on (${[...FLAGS, ...WITH_VALUE, '--quiet'].join(', ')})` };
    }
  }
  if (env === undefined) return { ok: false, reason: 'name the environment: --env preview or --env production (the top level is local only)' };
  const real = !pass.includes('--dry-run');
  if (env === 'production' && real) {
    const vars = o.productionVars?.() ?? {};
    // the id is compared, never shown: the reason says only that it isn't one
    if (!isAppId(vars.DISCORD_CLIENT_ID)) {
      return {
        ok: false,
        reason: "production's vars have no DISCORD_CLIENT_ID that is a Discord app id, 17 to 20 digits and nothing else (wrangler.toml [env.production.vars])",
      };
    }
  }
  if (env === 'preview') {
    const problem = previewProblem(o.previewConfig?.() ?? {}, { real, productionHosts: o.productionHosts?.() ?? [] });
    if (problem) return { ok: false, reason: problem };
  }
  // wrangler.toml by path: the config just checked is the one wrangler deploys with
  return { ok: true, env, quiet, args: ['deploy', ...pass, '--env', env, '--config', CONFIG_PATH] };
}

/** An environment's config, as wrangler reads wrangler.toml. */
export async function readConfig(env) {
  const { unstable_readConfig } = await import('wrangler');
  return unstable_readConfig({ config: CONFIG_PATH, env });
}

/** The production environment's vars, as wrangler reads wrangler.toml. */
export async function readProductionVars() {
  return (await readConfig('production')).vars ?? {};
}

/** Does an argument name this environment (`production`, `--env=production`)? */
const names = (argv, env) => argv.some((a) => a === env || a.endsWith(`=${env}`));

/**
 * Check, then deploy: the exit code. `run` runs wrangler; `productionVars` and `previewConfig` stand
 * in for wrangler.toml's (a test passes its own). An environment named in a way this doesn't spot
 * reads as an empty config, which is refused. Nothing starts while a stray config is there
 * (`strays`, wrangler.mjs's strayConfigs: a test passes its own).
 * @param {string[]} argv
 * @param {{ run?: (args: string[], o: { quiet: boolean }) => number, productionVars?: Record<string, unknown>, previewConfig?: Record<string, unknown>, productionHosts?: string[], strays?: () => string[] }} [o]
 */
export async function main(argv, { run = runWrangler, productionVars, previewConfig, productionHosts, strays = strayConfigs } = {}) {
  const found = strays();
  if (found.length) {
    console.error(`deploy refused: ${strayProblem(found)}.`);
    return 1;
  }
  const vars = productionVars ?? (names(argv, 'production') ? await readProductionVars() : {});
  const preview = previewConfig ?? (names(argv, 'preview') ? await readConfig('preview') : {});
  const hosts = productionHosts ?? (names(argv, 'preview') ? routeHosts(await readConfig('production')) : []);
  const checked = checkDeployArgs(argv, { productionVars: () => vars, previewConfig: () => preview, productionHosts: () => hosts });
  if (!checked.ok) {
    console.error(
      `deploy refused: ${checked.reason}.\n  pnpm run deploy -- --env preview|production [${[...FLAGS].join('] [')}] [--outdir <dir>] [--message <text>] [--tag <text>]`,
    );
    return 1;
  }
  return run(checked.args, { quiet: checked.quiet });
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  process.exit(await main(process.argv.slice(2)));
}
