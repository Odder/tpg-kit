// The deploy guard (D70, scripts/deploy.mjs) and the environments it guards (wrangler.toml, read as
// wrangler reads it). The values themselves (names, the bucket, the routes) are compared, never
// shown: a failure here says which check, not what the file holds.
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { URL } from 'node:url';
import { tmpdir } from 'node:os';
import { dirname, join, resolve } from 'node:path';
import { describe, expect, it } from 'vitest';
import { checkDeployArgs, ENVIRONMENTS, main, PREVIEW_VARS, previewProblem, routeHosts } from '../scripts/deploy.mjs';
import { CONFIG_PATH, cli, PACKAGE_DIR, REPO_ROOT, strayConfigs, wranglerEnv } from '../scripts/wrangler.mjs';
import { siteOrigin } from '../src/lib/cors';
import { DEPLOY_TARGETS } from '../../../tooling/deploy.config.mjs';
import { readWorkerConfig, WRANGLER_TOML } from './config.test-utils';

/** What every wrangler command the scripts start ends with: this package's wrangler.toml, by path. */
const CONFIG = ['--config', WRANGLER_TOML];

/** A Discord app id's shape: a synthetic fixture id, written in groups of six, never a real one. */
const AN_APP_ID = ['100000', '000000', '000001'].join('');
const withClientId = () => ({ DISCORD_CLIENT_ID: AN_APP_ID });
/** A preview config the guard takes: READ_ONLY, its origin, the site's app id, the one bucket. */
const previewOf = (over: Record<string, unknown> = {}) => ({
  vars: { ALLOWED_ORIGINS: 'https://preview.example.invalid', READ_ONLY: '1', DISCORD_CLIENT_ID: AN_APP_ID },
  r2_buckets: [{ binding: 'CSV_BUCKET', bucket_name: 'the-bucket' }],
  ...over,
});
const previewOk = { previewConfig: () => previewOf() };

describe('checkDeployArgs', () => {
  it('refuses a deploy that names no environment', () => {
    for (const argv of [[], ['--dry-run'], ['--minify', '--outdir', 'dist']]) {
      expect(checkDeployArgs(argv)).toMatchObject({ ok: false, reason: expect.stringMatching(/^name the environment/) });
    }
  });

  it('takes --env preview or production, in each spelling, once', () => {
    for (const argv of [['--env', 'preview'], ['--env=preview'], ['-e', 'preview']]) {
      expect(checkDeployArgs(argv, previewOk)).toEqual({ ok: true, env: 'preview', quiet: false, args: ['deploy', '--env', 'preview', ...CONFIG] });
    }
    expect(checkDeployArgs(['--env', 'production'], { productionVars: withClientId })).toMatchObject({ ok: true, env: 'production' });
    for (const env of ['local', 'staging', '', 'Production']) expect(checkDeployArgs(['--env', env])).toMatchObject({ ok: false });
    expect(checkDeployArgs(['--env'])).toMatchObject({ ok: false });
    expect(checkDeployArgs(['--env', 'preview', '-e', 'production'])).toMatchObject({ ok: false, reason: 'name the environment once' });
    expect(ENVIRONMENTS).toEqual(['preview', 'production']);
  });

  it('passes on the build options, and nothing that could aim the deploy elsewhere or change its vars', () => {
    expect(checkDeployArgs(['--dry-run', '--env', 'preview', '--outdir', 'dist', '--quiet'], previewOk)).toEqual({
      ok: true,
      env: 'preview',
      quiet: true,
      args: ['deploy', '--dry-run', '--outdir', 'dist', '--env', 'preview', ...CONFIG],
    });
    expect(checkDeployArgs(['--env', 'preview', '--message', 'hi', '--tag=t1', '--minify'], previewOk).args).toEqual([
      'deploy',
      '--message',
      'hi',
      '--tag',
      't1',
      '--minify',
      '--env',
      'preview',
      ...CONFIG,
    ]);
    for (const bad of [
      ['--name', 'x'],
      ['--config', 'other.toml'],
      ['-c', 'other.toml'],
      ['--var', 'READ_ONLY:'],
      ['--define', 'X:1'],
      ['--keep-vars'],
      ['--route', 'x/*'],
      ['--routes', 'x/*'],
      ['--domain', 'x'],
      ['--compatibility-date', '2099-01-01'],
      ['src/other.ts'],
      ['--dry-run=false'],
      ['--outdir'],
    ]) {
      expect(checkDeployArgs(['--env', 'preview', ...bad], previewOk), bad.join(' ')).toMatchObject({ ok: false });
    }
  });

  it('drops the one leading `--` pnpm hands on (`pnpm run deploy -- --env preview`), and refuses a `--` anywhere else', () => {
    expect(checkDeployArgs(['--', '--env', 'preview'], previewOk)).toEqual({
      ok: true,
      env: 'preview',
      quiet: false,
      args: ['deploy', '--env', 'preview', ...CONFIG],
    });
    expect(checkDeployArgs(['--', '--dry-run', '--env=production', '--quiet'], { productionVars: () => ({}) })).toMatchObject({
      ok: true,
      quiet: true,
      args: ['deploy', '--dry-run', '--env', 'production', ...CONFIG],
    });
    for (const argv of [
      ['--', '--', '--env', 'preview'],
      ['--env', 'preview', '--'],
      ['--dry-run', '--', '--env', 'preview'],
      ['--', '--env', 'preview', '--', '--name', 'x'],
      ['--env', '--', 'preview'],
      ['--message', '--', '--env', 'preview'],
    ]) {
      expect(checkDeployArgs(argv, previewOk), argv.join(' ')).toMatchObject({ ok: false });
    }
  });

  it("refuses an option's value that is another option: `--message --dry-run` would make a real deploy read as a dry run", () => {
    // the guard skips production's checks on a dry run, and it spots one by `--dry-run` among what it passes on
    for (const extra of [['--message', '--dry-run'], ['--message=--dry-run'], ['--tag', '-c'], ['--outdir', '--config'], ['--message', '-']]) {
      expect(checkDeployArgs(['--env', 'production', ...extra], { productionVars: () => ({}) }), extra.join(' ')).toMatchObject({
        ok: false,
        reason: expect.stringMatching(/needs a value$/),
      });
    }
  });

  it('refuses production without DISCORD_CLIENT_ID among its vars, but builds it (a dry run)', () => {
    expect(checkDeployArgs(['--env', 'production'], { productionVars: () => ({}) })).toMatchObject({
      ok: false,
      reason: expect.stringMatching(/DISCORD_CLIENT_ID/),
    });
    expect(checkDeployArgs(['--env', 'production', '--dry-run'], { productionVars: () => ({}) })).toMatchObject({ ok: true });
    expect(checkDeployArgs(['--env', 'preview'], { productionVars: () => ({}), ...previewOk })).toMatchObject({ ok: true });
  });

  it('refuses production unless its DISCORD_CLIENT_ID is a Discord app id, 17 to 20 digits: blank, spaces or padding are refused', () => {
    // a blank or padded id would reach the Worker, which would then refuse every token (lib/auth.ts)
    const notIds = [
      '',
      ' ',
      '\t',
      '  \n',
      `${AN_APP_ID} `,
      ` ${AN_APP_ID}`,
      `${AN_APP_ID}\n`,
      AN_APP_ID.slice(2),
      `${AN_APP_ID}000`,
      `${AN_APP_ID.slice(1)}x`,
      'an-app',
      '1e17',
      'x'.repeat(18),
    ];
    for (const DISCORD_CLIENT_ID of [...notIds, 1e17, true, null, undefined]) {
      expect(checkDeployArgs(['--env', 'production'], { productionVars: () => ({ DISCORD_CLIENT_ID }) }), JSON.stringify(DISCORD_CLIENT_ID)).toMatchObject({
        ok: false,
        reason: expect.stringMatching(/DISCORD_CLIENT_ID/),
      });
    }
    for (const DISCORD_CLIENT_ID of [AN_APP_ID, AN_APP_ID.slice(1), `${AN_APP_ID}00`]) {
      expect(DISCORD_CLIENT_ID.length >= 17 && DISCORD_CLIENT_ID.length <= 20).toBe(true);
      expect(checkDeployArgs(['--env', 'production'], { productionVars: () => ({ DISCORD_CLIENT_ID }) })).toMatchObject({ ok: true, env: 'production' });
    }
  });

  it('checks production with every option it passes on: --quiet, --minify, --message, --tag and --outdir skip nothing', () => {
    for (const extra of [['--quiet'], ['--minify'], ['--message', 'hi'], ['--tag', 't1'], ['--outdir', 'dist'], ['--quiet', '--minify', '--message=hi']]) {
      expect(checkDeployArgs(['--env', 'production', ...extra], { productionVars: () => ({}) }), extra.join(' ')).toMatchObject({
        ok: false,
        reason: expect.stringMatching(/DISCORD_CLIENT_ID/),
      });
      expect(checkDeployArgs([...extra, '--env=production'], { productionVars: withClientId }), extra.join(' ')).toMatchObject({ ok: true, env: 'production' });
    }
  });

  it('refuses a preview without READ_ONLY, a dry run too: it would write to the production bucket (D69)', () => {
    for (const vars of [{ ALLOWED_ORIGINS: 'https://preview.example.invalid' }, { ALLOWED_ORIGINS: 'https://preview.example.invalid', READ_ONLY: '' }]) {
      for (const dry of [[], ['--dry-run']]) {
        expect(checkDeployArgs(['--env', 'preview', ...dry], { previewConfig: () => previewOf({ vars }) })).toMatchObject({
          ok: false,
          reason: expect.stringMatching(/no READ_ONLY/),
        });
      }
    }
    // a config the guard didn't read is an empty one: refused
    expect(checkDeployArgs(['--env', 'preview', '--dry-run'])).toMatchObject({ ok: false, reason: expect.stringMatching(/no READ_ONLY/) });
    // READ_ONLY fails closed in the Worker (lib/read-only.ts), so any value the guard takes is on there
    for (const READ_ONLY of ['1', 'true', 'false', true, 1]) {
      const config = previewOf({ vars: { ALLOWED_ORIGINS: 'https://p.example.invalid', READ_ONLY, DISCORD_CLIENT_ID: AN_APP_ID } });
      expect(checkDeployArgs(['--env', 'preview'], { previewConfig: () => config })).toMatchObject({ ok: true });
    }
  });

  it("refuses a preview with a secret's name, the bot's address or any var but its three among its vars (D69)", () => {
    expect(PREVIEW_VARS).toEqual(['ALLOWED_ORIGINS', 'DISCORD_CLIENT_ID', 'READ_ONLY']);
    // the site's public app id is one of the three (D73)
    expect(Object.keys(previewOf().vars).sort()).toEqual(PREVIEW_VARS);
    expect(checkDeployArgs(['--env', 'preview'], previewOk)).toMatchObject({ ok: true });
    for (const name of ['ADMIN_DISCORD_IDS', 'DISCORD_CLIENT_SECRET', 'LIVE_KEY_SECRET', 'LISTING_WEBHOOK_URL', 'SERVICE_KEY_TOOL', 'BOT_API', 'ANYTHING']) {
      for (const dry of [[], ['--dry-run']]) {
        const config = previewOf({ vars: { ...previewOf().vars, [name]: 'x' } });
        expect(checkDeployArgs(['--env', 'preview', ...dry], { previewConfig: () => config }), name).toMatchObject({
          ok: false,
          reason: expect.stringContaining(`hold ${name}:`),
        });
      }
    }
  });

  it('refuses a preview with any binding but CSV_BUCKET: a bucket the gate doesn’t wrap, a namespace, a service, a secret store', () => {
    const refused = [
      previewOf({ r2_buckets: [] }),
      previewOf({
        r2_buckets: [
          { binding: 'CSV_BUCKET', bucket_name: 'a' },
          { binding: 'OTHER', bucket_name: 'b' },
        ],
      }),
      previewOf({ r2_buckets: [{ binding: 'BUCKET', bucket_name: 'a' }] }),
      previewOf({ kv_namespaces: [{ binding: 'KV', id: 'x' }] }),
      previewOf({ services: [{ binding: 'S', service: 'x' }] }),
      previewOf({ secrets_store_secrets: [{ binding: 'S', store_id: 'x', secret_name: 'y' }] }),
      previewOf({ durable_objects: { bindings: [{ name: 'D', class_name: 'C' }] } }),
      previewOf({ queues: { producers: [{ binding: 'Q', queue: 'q' }], consumers: [] } }),
      previewOf({ d1_databases: [{ binding: 'DB', database_id: 'x' }] }),
      previewOf({ ai: { binding: 'AI' } }),
    ];
    for (const config of refused) expect(previewProblem(config, { real: false }), JSON.stringify(config)).toMatch(/binding|binds/);
    // what wrangler reads for a config without them: empty lists, empty binding lists
    const empty = previewOf({ durable_objects: { bindings: [] }, queues: { producers: [], consumers: [] }, kv_namespaces: [], logfwdr: { bindings: [] } });
    expect(previewProblem(empty, { real: true })).toBeNull();
  });

  it("deploys the preview only on custom domains that aren't production's hostnames (the owner, 2026-11-27)", () => {
    const productionHosts = routeHosts({
      routes: [
        { pattern: 'tpg-csv.example.org', custom_domain: true },
        { pattern: 'tpg.example.org/s/*', zone_name: 'example.org' },
      ],
    });
    expect(productionHosts).toEqual(['tpg-csv.example.org', 'tpg.example.org']);
    const refused = [
      [{ pattern: 'tpg.example.org/s/*', zone_name: 'example.org' }], // a zone route
      ['preview.example.org'], // a route as a bare string is a zone route
      [{ pattern: 'preview.example.org' }], // no custom_domain
      [{ pattern: '*.example.org', custom_domain: true }],
      [{ pattern: 'preview.example.org/x', custom_domain: true }],
      [{ pattern: 'tpg-csv.example.org', custom_domain: true }], // production's
      [{ pattern: 'TPG.example.org', custom_domain: true }], // production's, in capitals
    ];
    for (const routes of refused) {
      expect(previewProblem(previewOf({ routes }), { real: false, productionHosts }), JSON.stringify(routes)).toMatch(
        /routes are custom domains|production's hostnames/,
      );
    }
    expect(
      previewProblem(previewOf({ routes: [{ pattern: 'tpg-csv-preview.example.org', custom_domain: true }] }), { real: false, productionHosts }),
    ).toBeNull();
    // through the whole check, too
    const config = previewOf({ routes: [{ pattern: 'tpg-csv.example.org', custom_domain: true }] });
    expect(checkDeployArgs(['--env', 'preview', '--dry-run'], { previewConfig: () => config, productionHosts: () => productionHosts })).toMatchObject({
      ok: false,
    });
  });

  it('deploys the preview only with its origin in ALLOWED_ORIGINS, and builds it without', () => {
    for (const ALLOWED_ORIGINS of ['', ' ', undefined]) {
      const config = previewOf({ vars: { READ_ONLY: '1', ...(ALLOWED_ORIGINS === undefined ? {} : { ALLOWED_ORIGINS }) } });
      expect(checkDeployArgs(['--env', 'preview'], { previewConfig: () => config })).toMatchObject({
        ok: false,
        reason: expect.stringMatching(/ALLOWED_ORIGINS is empty/),
      });
      expect(checkDeployArgs(['--env', 'preview', '--dry-run'], { previewConfig: () => config })).toMatchObject({ ok: true });
    }
  });

  it("deploys the preview only with the site's app id, 17 to 20 digits, as production: without it D74's check is off there", () => {
    const vars = { ALLOWED_ORIGINS: 'https://preview.example.invalid', READ_ONLY: '1' };
    const notIds = [
      '',
      ' ',
      '\t',
      `${AN_APP_ID} `,
      ` ${AN_APP_ID}`,
      AN_APP_ID.slice(2),
      `${AN_APP_ID}000`,
      `${AN_APP_ID.slice(1)}x`,
      'an-app',
      1e17,
      true,
      null,
    ];
    for (const config of [previewOf({ vars }), ...notIds.map((DISCORD_CLIENT_ID) => previewOf({ vars: { ...vars, DISCORD_CLIENT_ID } }))]) {
      const label = JSON.stringify(config.vars.DISCORD_CLIENT_ID ?? 'none');
      expect(checkDeployArgs(['--env', 'preview'], { previewConfig: () => config }), label).toMatchObject({
        ok: false,
        reason: expect.stringMatching(/^the preview's vars have no DISCORD_CLIENT_ID that is a Discord app id/),
      });
      // and builds, as production does
      expect(checkDeployArgs(['--env', 'preview', '--dry-run'], { previewConfig: () => config }), label).toMatchObject({ ok: true });
    }
    for (const DISCORD_CLIENT_ID of [AN_APP_ID, AN_APP_ID.slice(1), `${AN_APP_ID}00`]) {
      expect(checkDeployArgs(['--env', 'preview'], { previewConfig: () => previewOf({ vars: { ...vars, DISCORD_CLIENT_ID } }) })).toMatchObject({ ok: true });
    }
  });
});

describe('main', () => {
  it('never starts wrangler for a refused deploy, and starts it once for one it takes', async () => {
    const runs: unknown[] = [];
    const run = (args: string[], o: unknown) => {
      runs.push([args, o]);
      return 0;
    };
    const err = console.error;
    console.error = () => {};
    try {
      expect(await main([], { run })).toBe(1);
      expect(await main(['--env', 'production'], { run, productionVars: {} })).toBe(1);
    } finally {
      console.error = err;
    }
    expect(runs).toEqual([]);
    expect(await main(['--env', 'preview', '--dry-run'], { run })).toBe(0);
    expect(runs).toEqual([[['deploy', '--dry-run', '--env', 'preview', ...CONFIG], { quiet: false }]]);
  });

  it("says production's client id isn't one without showing it", async () => {
    const runs: unknown[] = [];
    const run = (args: string[]) => {
      runs.push(args);
      return 0;
    };
    const errors: string[] = [];
    const err = console.error;
    console.error = (line: string) => errors.push(line);
    try {
      for (const id of [`${AN_APP_ID} `, `${AN_APP_ID}000`, `id-${AN_APP_ID.slice(3)}`]) {
        errors.length = 0;
        expect(await main(['--env', 'production'], { run, productionVars: { DISCORD_CLIENT_ID: id } })).toBe(1);
        expect(errors.length).toBe(1);
        expect(errors[0]).toMatch(/DISCORD_CLIENT_ID/);
        // neither the value nor any long part of it
        expect(errors[0].includes(id.trim()) || /\d{6}/.test(errors[0])).toBe(false);
      }
    } finally {
      console.error = err;
    }
    expect(runs).toEqual([]);
  });

  it("says the preview's client id isn't one without showing it", async () => {
    const runs: unknown[] = [];
    const run = (args: string[]) => {
      runs.push(args);
      return 0;
    };
    for (const id of [`${AN_APP_ID} `, `${AN_APP_ID}000`, `id-${AN_APP_ID.slice(3)}`]) {
      const previewConfig = previewOf({ vars: { ...previewOf().vars, DISCORD_CLIENT_ID: id } });
      const { result, errors } = await printed(() => main(['--env', 'preview'], { run, previewConfig }));
      expect([result, errors.length]).toEqual([1, 1]);
      expect(errors[0]).toMatch(/DISCORD_CLIENT_ID/);
      expect(errors[0].includes(id.trim()) || /\d{6}/.test(errors[0])).toBe(false);
    }
    expect(runs).toEqual([]);
  });

  it("reads production's vars from wrangler.toml: with D73's client id in, a production deploy named as such is taken", async () => {
    // `run` stands in for wrangler: nothing is deployed
    const runs: string[][] = [];
    const run = (args: string[]) => {
      runs.push(args);
      return 0;
    };
    expect(await main(['--env', 'production'], { run })).toBe(0);
    expect(await main(['--env=production', '--message', 'cut-over'], { run })).toBe(0);
    expect(runs).toEqual([
      ['deploy', '--env', 'production', ...CONFIG],
      ['deploy', '--message', 'cut-over', '--env', 'production', ...CONFIG],
    ]);
    // and nothing that doesn't name it: the top level is local only
    const err = console.error;
    console.error = () => {};
    try {
      for (const argv of [[], ['production'], ['--env', 'prod'], ['-e', 'Production']]) expect(await main(argv, { run }), argv.join(' ')).toBe(1);
    } finally {
      console.error = err;
    }
    expect(runs.length).toBe(2);
  });

  it("reads the preview's config from wrangler.toml: it builds, and a deploy waits for its origin", async () => {
    const runs: string[][] = [];
    const run = (args: string[]) => {
      runs.push(args);
      return 0;
    };
    const errors: string[] = [];
    const err = console.error;
    console.error = (line: string) => errors.push(line);
    // While the preview's origin is empty, a deploy is refused; once the runbook puts it in,
    // the same deploy is taken (here `run` stands in for wrangler: nothing is deployed).
    const hasOrigin = String(readWorkerConfig('preview').vars.ALLOWED_ORIGINS ?? '').trim() !== '';
    try {
      expect(await main(['-e', 'preview'], { run })).toBe(hasOrigin ? 0 : 1);
      expect(await main(['--env=preview'], { run })).toBe(hasOrigin ? 0 : 1);
    } finally {
      console.error = err;
    }
    expect(errors.length).toBe(hasOrigin ? 0 : 2);
    expect(errors.every((e) => e.includes('ALLOWED_ORIGINS is empty'))).toBe(true);
    expect(runs).toEqual(
      hasOrigin
        ? [
            ['deploy', '--env', 'preview', ...CONFIG],
            ['deploy', '--env', 'preview', ...CONFIG],
          ]
        : [],
    );
    runs.length = 0;
    expect(await main(['--env', 'preview', '--dry-run', '--quiet'], { run })).toBe(0);
    expect(runs).toEqual([['deploy', '--dry-run', '--env', 'preview', ...CONFIG]]);
  });
});

/** `pnpm [--filter worker] run deploy …` and its arguments, wherever a text gives the command (a line break may split it). */
const DEPLOY_COMMAND = /pnpm (?:--filter worker )?run deploy((?:\s+(?:\[[^\]\n]*\]|<[\w|-]+>|--?[\w-]*|[\w|-]+))*)/g;

/**
 * Each deploy command a text gives, as the arguments pnpm hands deploy.mjs (pnpm 10 hands on the `--`),
 * every form it allows filled in: `preview|production` one form each, `[--outdir <dir>]` without and with.
 */
function documentedDeploys(text: string): string[][] {
  const fill = (t: string) => ({ '<dir>': 'dist', '<text>': 'T-095' })[t] ?? t;
  return [...text.matchAll(DEPLOY_COMMAND)].flatMap((m) => {
    let forms: string[][] = [[]];
    for (const token of m[1].match(/\[[^\]]*\]|\S+/g) ?? []) {
      if (token.startsWith('[')) {
        // `[options]` stands for the options below it
        const part = token.slice(1, -1).split(' ').map(fill);
        if (part[0] !== 'options') forms = forms.flatMap((f) => [f, [...f, ...part]]);
      } else {
        const alternatives = token.includes('|') ? token.replace(/^<(.*)>$/, '$1').split('|') : [fill(token)];
        forms = forms.flatMap((f) => alternatives.map((a) => [...f, a]));
      }
    }
    return forms;
  });
}

/** What `f` prints with console.error, and its result. */
async function printed<T>(f: () => T | Promise<T>): Promise<{ result: T; errors: string[] }> {
  const errors: string[] = [];
  const err = console.error;
  console.error = (line: string) => errors.push(line);
  try {
    return { result: await f(), errors };
  } finally {
    console.error = err;
  }
}

describe('the deploy commands the README and the scripts give', () => {
  it('are each taken by the guard as written and as a dry run: the `--` pnpm hands on is no refusal (wrangler stands in: nothing is deployed)', async () => {
    const runs: string[][] = [];
    const run = (args: string[]) => {
      runs.push(args);
      return 0;
    };
    const readme = documentedDeploys(readFileSync(new URL('../README.md', import.meta.url), 'utf8'));
    // the four commands: the list at the top (both environments), production's dry run, steps 5 and 10
    expect(readme.length).toBeGreaterThanOrEqual(5);
    expect(readme.every((argv) => argv[0] === '--')).toBe(true);
    expect(readme.some((argv) => argv.includes('--outdir'))).toBe(true);
    const header = readFileSync(new URL('../scripts/deploy.mjs', import.meta.url), 'utf8')
      .split('\n')
      .filter((line) => line.startsWith('//'))
      .join('\n');
    const usage = (await printed(() => main([], { run }))).errors.join('\n');
    const advice = (await printed(() => cli(['deploy'], run))).errors.join('\n');
    const scripts = [header, usage, advice].map(documentedDeploys);
    for (const forms of scripts) expect(forms.length).toBeGreaterThanOrEqual(2);
    const forms = [...readme, ...scripts.flat()];
    for (const env of ENVIRONMENTS) expect(forms.some((argv) => argv[argv.indexOf('--env') + 1] === env)).toBe(true);

    const hasOrigin = String(readWorkerConfig('preview').vars.ALLOWED_ORIGINS ?? '').trim() !== '';
    for (const argv of forms) {
      const env = argv[argv.indexOf('--env') + 1];
      const label = argv.join(' ');
      // as written: taken, or, the preview's deploy before its origin is in, refused for its origin alone
      runs.length = 0;
      const written = await printed(() => main(argv, { run }));
      if (env === 'preview' && !hasOrigin && !argv.includes('--dry-run')) {
        expect([label, written.result, runs.length, written.errors.length], label).toEqual([label, 1, 0, 1]);
        expect(written.errors[0], label).toMatch(/^deploy refused: the preview's ALLOWED_ORIGINS is empty/);
      } else {
        expect([label, written.result, runs.length, written.errors], label).toEqual([label, 0, 1, []]);
      }
      // and as a dry run
      runs.length = 0;
      const dry = await printed(() => main(argv.includes('--dry-run') ? argv : [...argv, '--dry-run'], { run }));
      expect([label, dry.result, dry.errors], label).toEqual([label, 0, []]);
      expect(runs.length).toBe(1);
      expect(runs[0][0]).toBe('deploy');
      expect(runs[0].includes('--dry-run') && !runs[0].includes('--')).toBe(true);
      expect(runs[0].slice(runs[0].indexOf('--env'), runs[0].indexOf('--env') + 2)).toEqual(['--env', env]);
      expect(runs[0].slice(-2)).toEqual(CONFIG);
    }
  });
});

describe('the config wrangler reads: the one the guard checked', () => {
  /** A checkout in the temp folder: its root, apps/worker with a wrangler.toml, and a folder above the root. */
  function tree() {
    const above = mkdtempSync(join(tmpdir(), 't095-strays-'));
    const root = join(above, 'checkout');
    const pkg = join(root, 'apps', 'worker');
    mkdirSync(pkg, { recursive: true });
    writeFileSync(join(pkg, 'wrangler.toml'), 'name = "x"\n');
    const put = (path: string) => {
      mkdirSync(dirname(path), { recursive: true });
      writeFileSync(path, '{}');
      return path;
    };
    return { above, root, pkg, put, strays: () => strayConfigs({ from: pkg, root }) };
  }

  it("names wrangler.toml by path to every wrangler command it starts: deploy.mjs's are read from it", () => {
    expect(resolve(CONFIG_PATH)).toBe(resolve(WRANGLER_TOML));
    expect(checkDeployArgs(['--env', 'preview', '--dry-run'], previewOk)).toMatchObject({
      ok: true,
      args: ['deploy', '--dry-run', '--env', 'preview', ...CONFIG],
    });
    expect(checkDeployArgs(['--env', 'production'], { productionVars: withClientId }).args?.slice(-2)).toEqual(CONFIG);
  });

  it('finds a wrangler.json or wrangler.jsonc from apps/worker up to the root, and a .wrangler/deploy/config.json redirect: what wrangler would read instead', () => {
    const t = tree();
    try {
      expect(t.strays()).toEqual([]);
      // above the checkout's root: not looked at (wrangler is given wrangler.toml by path)
      t.put(join(t.above, 'wrangler.json'));
      expect(t.strays()).toEqual([]);
      const found = [
        t.put(join(t.pkg, 'wrangler.json')),
        t.put(join(t.pkg, '.wrangler', 'deploy', 'config.json')),
        t.put(join(t.root, 'apps', 'wrangler.jsonc')),
        t.put(join(t.root, 'wrangler.json')),
        t.put(join(t.root, '.wrangler', 'deploy', 'config.json')),
      ];
      expect(t.strays().sort()).toEqual(found.sort());
      // each one alone
      for (const path of found) {
        for (const other of found) rmSync(other, { force: true });
        t.put(path);
        expect(t.strays()).toEqual([path]);
      }
    } finally {
      rmSync(t.above, { recursive: true, force: true });
    }
  });

  it('finds none in this checkout, whose root is the workspace', () => {
    expect(existsSync(join(REPO_ROOT, 'pnpm-workspace.yaml'))).toBe(true);
    expect(resolve(REPO_ROOT, 'apps', 'worker')).toBe(resolve(PACKAGE_DIR));
    expect(strayConfigs()).toEqual([]);
  });

  it('refuses a deploy, a dry run too, and the dev server while one is there, starting nothing, and says where it is', async () => {
    const runs: string[][] = [];
    const run = (args: string[]) => {
      runs.push(args);
      return 0;
    };
    const stray = [join(REPO_ROOT, 'wrangler.json')];
    for (const argv of [
      ['--env', 'preview', '--dry-run'],
      ['--', '--env', 'production'],
      ['--env', 'production', '--dry-run', '--quiet'],
    ]) {
      const { result, errors } = await printed(() => main(argv, { run, strays: () => stray }));
      expect([argv.join(' '), result, errors.length]).toEqual([argv.join(' '), 1, 1]);
      expect(errors[0]).toMatch(/^deploy refused: wrangler\.json is a wrangler config/);
    }
    const dev = await printed(() => cli(['dev'], run, { strays: () => stray }));
    expect([dev.result, dev.errors.length]).toEqual([1, 1]);
    expect(dev.errors[0]).toMatch(/wrangler\.json is a wrangler config/);
    expect(runs).toEqual([]);
    // and with none, both start
    expect(await main(['--env', 'preview', '--dry-run'], { run, strays: () => [] })).toBe(0);
    expect(cli(['dev'], run, { strays: () => [] })).toBe(0);
    expect(runs).toEqual([
      ['deploy', '--dry-run', '--env', 'preview', ...CONFIG],
      ['dev', ...CONFIG],
    ]);
  });

  it('refuses a config the dev server is given: it runs on wrangler.toml', async () => {
    const runs: string[][] = [];
    const run = (args: string[]) => {
      runs.push(args);
      return 0;
    };
    for (const argv of [
      ['dev', '--config', '../other/wrangler.toml'],
      ['dev', '--config=../other/wrangler.toml'],
      ['dev', '-c', '../other/wrangler.toml'],
      ['dev', '-c=x.toml'],
      ['dev', '--c', 'x.toml'],
      ['dev', '-lc', 'x.toml'],
      ['dev', '--', '-c', 'x.toml'],
      ['dev', '---config', 'x.toml'],
      ['dev', '---config=x.toml'],
    ]) {
      const { result, errors } = await printed(() => cli(argv, run, { strays: () => [] }));
      expect([argv.join(' '), result, errors.length]).toEqual([argv.join(' '), 1, 1]);
    }
    expect(runs).toEqual([]);
  });
});

describe("the package's scripts", () => {
  it('deploy only through the guard: every script is pinned, so one that deploys around it fails here', () => {
    const scripts = (JSON.parse(readFileSync(new URL('../package.json', import.meta.url), 'utf8')) as { scripts: Record<string, string> }).scripts;
    expect(scripts).toEqual({
      dev: 'node scripts/wrangler.mjs dev',
      deploy: 'node scripts/deploy.mjs',
      build: 'node scripts/deploy.mjs --dry-run --env preview --outdir dist --quiet',
      typecheck: 'tsc -p tsconfig.json && tsc -p tsconfig.test.json && tsc -p tsconfig.miniflare.json',
      test: 'vitest run',
      'service-key': 'node scripts/service-key.mjs',
      parity: 'node scripts/parity.mjs',
    });
  });

  it("scripts/wrangler.mjs's command line runs the dev server and nothing else: no deploy past the guard", () => {
    const runs: string[][] = [];
    const run = (args: string[]) => {
      runs.push(args);
      return 0;
    };
    const err = console.error;
    console.error = () => {};
    try {
      for (const argv of [
        ['deploy', '--env', 'production'],
        ['versions', 'upload'],
        ['secret', 'put', 'X'],
        ['r2', 'object', 'put', 'b/k'],
        ['--env', 'production', 'deploy'],
        [],
      ]) {
        expect(cli(argv, run), argv.join(' ')).toBe(1);
      }
    } finally {
      console.error = err;
    }
    expect(runs).toEqual([]);
    expect(cli(['dev', '--port', '4119'], run)).toBe(0);
    expect(runs).toEqual([['dev', '--port', '4119', ...CONFIG]]);
  });

  it("drops the `--` pnpm hands on after the script's own `dev` (`pnpm run dev -- --port 4119`), and refuses one anywhere else", async () => {
    const runs: string[][] = [];
    const run = (args: string[]) => {
      runs.push(args);
      return 0;
    };
    expect(cli(['dev', '--', '--port', '4119'], run)).toBe(0);
    expect(cli(['dev', '--'], run)).toBe(0);
    expect(runs).toEqual([
      ['dev', '--port', '4119', ...CONFIG],
      ['dev', ...CONFIG],
    ]);
    runs.length = 0;
    for (const argv of [
      ['dev', '--', '--', '--port', '4119'],
      ['dev', '--port', '4119', '--', 'src/other.ts'],
      ['--', 'dev'],
    ]) {
      const { result, errors } = await printed(() => cli(argv, run));
      expect([argv.join(' '), result, errors.length]).toEqual([argv.join(' '), 1, 1]);
    }
    expect(runs).toEqual([]);
  });

  it('refuses a remote dev session in every spelling and every environment: it would run on Cloudflare with that environment’s bucket', async () => {
    const runs: string[][] = [];
    const run = (args: string[]) => {
      runs.push(args);
      return 0;
    };
    const remote = [
      ['--remote'],
      ['-r'],
      ['--remote=true'],
      ['--remote=1'],
      ['--remote', 'true'],
      ['--remote=false'],
      ['--r'],
      ['-r=true'],
      ['-lr'],
      ['-rl'],
      ['--remote.x', 'y'],
      // three or more dashes: yargs takes these as remote too
      ['---remote'],
      ['----remote'],
      ['---remote=true'],
    ];
    // no environment (the top level), the one that names none, and every other: refused alike
    const envs = [[], ['--env', 'production'], ['--env=preview'], ['-e', 'production'], ['--env', 'local']];
    for (const env of envs) {
      for (const flag of remote) {
        for (const argv of [
          ['dev', ...env, ...flag],
          ['dev', ...flag, ...env],
          ['dev', '--', ...env, ...flag],
        ]) {
          const { result, errors } = await printed(() => cli(argv, run, { strays: () => [] }));
          expect([argv.join(' '), result, errors.length], argv.join(' ')).toEqual([argv.join(' '), 1, 1]);
          expect(errors[0]).toMatch(/runs on this machine only/);
        }
      }
    }
    expect(runs).toEqual([]);
    // the local session's own options still go through
    for (const options of [[], ['--port', '4119'], ['--local'], ['--no-remote'], ['--ip', '127.0.0.1', '--persist-to', '.wrangler/state']]) {
      expect(cli(['dev', ...options], run, { strays: () => [] })).toBe(0);
    }
    expect(runs.map((args) => args.slice(1, -2))).toEqual([
      [],
      ['--port', '4119'],
      ['--local'],
      ['--no-remote'],
      ['--ip', '127.0.0.1', '--persist-to', '.wrangler/state'],
    ]);
  });

  it('runs wrangler with no metrics, no error reports and no banner (so no update check), quiet when asked', () => {
    expect(wranglerEnv({ PATH: 'p' })).toEqual({
      PATH: 'p',
      WRANGLER_SEND_METRICS: 'false',
      WRANGLER_SEND_ERROR_REPORTS: 'false',
      WRANGLER_HIDE_BANNER: 'true',
    });
    expect(wranglerEnv({ WRANGLER_SEND_METRICS: 'true' }, { quiet: true })).toEqual({
      WRANGLER_SEND_METRICS: 'false',
      WRANGLER_SEND_ERROR_REPORTS: 'false',
      WRANGLER_HIDE_BANNER: 'true',
      WRANGLER_LOG: 'warn',
    });
  });
});

describe('wrangler.toml (D69, D70)', () => {
  const local = readWorkerConfig('local');
  const preview = readWorkerConfig('preview');
  const production = readWorkerConfig('production');
  type Bucket = { binding: string; bucket_name?: string };
  const bucket = (c: typeof local) => c.r2_buckets.map((b: Bucket) => `${b.binding}=${b.bucket_name}`);
  const routes = (c: typeof local) => (c.routes ?? []).length;

  it("has a local top level: its own name and bucket, no routes, nobody's secrets", () => {
    expect(local.name === production.name).toBe(false);
    expect(local.name === preview.name).toBe(false);
    expect(bucket(local)).toEqual(['CSV_BUCKET=tpg-kit-local']);
    expect(routes(local)).toBe(0);
    expect(local.send_metrics).toBe(false);
  });

  it('asks for no remote resource in any environment: the local dev server never connects a binding to Cloudflare', () => {
    /** Where a config sets `remote` (wrangler's remote bindings), by key path: the values are never shown. */
    const remotes = (o: unknown, path: string): string[] =>
      o === null || typeof o !== 'object'
        ? []
        : Object.entries(o).flatMap(([k, v]) => (k === 'remote' && v !== undefined && v !== false ? [`${path}.${k}`] : remotes(v, `${path}.${k}`)));
    expect([...remotes(local, 'local'), ...remotes(preview, 'preview'), ...remotes(production, 'production')]).toEqual([]);
  });

  it("serves production at the custom domain Cellery's production build calls (site.meta.ts workers.production)", () => {
    const meta = readFileSync(new URL('../../cellery/src/site.meta.ts', import.meta.url), 'utf8');
    const called = /workers: \{ production: '(https:\/\/[^']+)'/.exec(meta)?.[1];
    const domains = (production.routes ?? []).flatMap((r: unknown) =>
      typeof r === 'object' && r !== null && (r as { custom_domain?: boolean }).custom_domain ? [(r as { pattern: string }).pattern] : [],
    );
    expect(domains.length).toBe(1);
    expect(called === `https://${domains[0]}`).toBe(true);
  });

  it("has a production with the routes and the bucket, and a preview on production's bucket, read only, at its own custom domain", () => {
    expect(routes(production)).toBe(2);
    // as production is today (its workers.dev address answers 404): explicit, so wrangler 4 decides neither
    expect([production.workers_dev, production.preview_urls]).toEqual([false, false]);
    expect(production.r2_buckets.map((b: Bucket) => b.binding)).toEqual(['CSV_BUCKET']);
    expect(JSON.stringify(bucket(preview)) === JSON.stringify(bucket(production))).toBe(true);
    // one custom domain, the one Cellery's preview build calls, and none of production's hostnames
    expect(preview.routes).toEqual([{ pattern: 'tpg-csv-preview.odder.dev', custom_domain: true }]);
    expect(routeHosts(production).includes('tpg-csv-preview.odder.dev')).toBe(false);
    const meta = readFileSync(new URL('../../cellery/src/site.meta.ts', import.meta.url), 'utf8');
    expect(/preview: '(https:\/\/[^']+)'/.exec(meta)?.[1]).toBe('https://tpg-csv-preview.odder.dev');
    expect(preview.workers_dev).toBe(true);
    expect(preview.vars.READ_ONLY).toBe('1');
    expect(preview.name === `${production.name}-preview`).toBe(true);
  });

  it("links the listing webhook to the site production serves: its ALLOWED_ORIGINS's first origin is site.meta.ts's origin", () => {
    const meta = readFileSync(new URL('../../cellery/src/site.meta.ts', import.meta.url), 'utf8');
    const origin = /\n {2}origin: '(https:\/\/[^']+)'/.exec(meta)?.[1];
    expect(origin === undefined).toBe(false);
    expect(siteOrigin(production.vars) === origin).toBe(true);
  });

  it("passes the guard as it stands: the preview builds, and deploys once its origin is in (the runbook's step)", () => {
    expect(previewProblem(preview, { real: false })).toBeNull();
    const previewOrigin = siteOrigin(preview.vars);
    if (previewOrigin === null) {
      expect(previewProblem(preview, { real: true })).toMatch(/ALLOWED_ORIGINS is empty/);
    } else {
      // one origin, the Pages project's: https, and not production's
      expect([...String(preview.vars.ALLOWED_ORIGINS).split(',')].length).toBe(1);
      expect(previewOrigin.startsWith('https://') && previewOrigin !== siteOrigin(production.vars)).toBe(true);
      expect(previewProblem(preview, { real: true })).toBeNull();
    }
  });

  it("holds one client id, the site's (D73): production's, the preview's and Cellery's config the same, the local top level none", () => {
    const config = readFileSync(new URL('../../cellery/src/site.config.ts', import.meta.url), 'utf8');
    const site = /\nconst DISCORD_CLIENT_ID = '(\d*)';/.exec(config)?.[1];
    // compared, never shown: a failure says which check
    expect(typeof production.vars.DISCORD_CLIENT_ID === 'string' && /^\d{17,20}$/.test(production.vars.DISCORD_CLIENT_ID)).toBe(true);
    expect(preview.vars.DISCORD_CLIENT_ID === production.vars.DISCORD_CLIENT_ID).toBe(true);
    expect(site === production.vars.DISCORD_CLIENT_ID).toBe(true);
    expect('DISCORD_CLIENT_ID' in local.vars).toBe(false);
  });

  // DISCORD_CLIENT_ID is the site's app id, not a secret (D18), on the preview as on production (D73).
  it('gives the preview no secrets and no bot (D69), and every environment the same code and compatibility', () => {
    const NOT_ON_PREVIEW = ['ADMIN_DISCORD_IDS', 'DISCORD_CLIENT_SECRET', 'LIVE_KEY_SECRET', 'LISTING_WEBHOOK_URL', 'BOT_API'];
    expect(Object.keys(preview.vars).filter((k) => NOT_ON_PREVIEW.includes(k) || k.startsWith('SERVICE_KEY_'))).toEqual([]);
    expect(Object.keys(preview.vars).sort()).toEqual(['ALLOWED_ORIGINS', 'DISCORD_CLIENT_ID', 'READ_ONLY']);
    expect(Object.keys(production.vars).sort()).toEqual(['ALLOWED_ORIGINS', 'BOT_API', 'DISCORD_CLIENT_ID']);
    for (const c of [preview, production]) {
      expect(c.main === local.main && c.compatibility_date === local.compatibility_date).toBe(true);
      expect(c.compatibility_flags).toEqual(local.compatibility_flags);
    }
  });
});

describe('tooling/deploy.config.mjs: the one-command deploy aims where wrangler.toml and Cellery do', () => {
  const configs = { preview: readWorkerConfig('preview'), production: readWorkerConfig('production') };
  const meta = readFileSync(new URL('../../cellery/src/site.meta.ts', import.meta.url), 'utf8');
  /** A Worker environment's custom domain, as an origin. */
  const customDomain = (c: (typeof configs)['preview']) =>
    (c.routes ?? []).flatMap((r: unknown) =>
      typeof r === 'object' && r !== null && (r as { custom_domain?: boolean }).custom_domain ? [`https://${(r as { pattern: string }).pattern}`] : [],
    );

  it("names each environment's Worker as wrangler.toml does, at its custom domain, the one Cellery's build calls (site.meta.ts)", () => {
    expect(Object.keys(DEPLOY_TARGETS).sort()).toEqual([...ENVIRONMENTS].sort());
    const called = /workers: \{ production: '(https:\/\/[^']+)', preview: '(https:\/\/[^']+)' \}/.exec(meta);
    expect(called).not.toBeNull();
    for (const env of ['preview', 'production'] as const) {
      const { worker } = DEPLOY_TARGETS[env];
      // compared, never shown
      expect([env, worker.name === configs[env].name]).toEqual([env, true]);
      expect([env, JSON.stringify(customDomain(configs[env])) === JSON.stringify([worker.origin])]).toEqual([env, true]);
      expect([env, called?.[env === 'production' ? 1 : 2] === worker.origin]).toEqual([env, true]);
    }
  });

  it("deploys each site to the origin its Worker allows: the preview's its one origin, production's site.meta.ts's, first in production's", () => {
    const { preview, production } = DEPLOY_TARGETS;
    expect(preview.site.origin).toBe(`https://${preview.site.project}.pages.dev`);
    expect(String(configs.preview.vars.ALLOWED_ORIGINS) === preview.site.origin).toBe(true);
    expect(siteOrigin(configs.production.vars) === production.site.origin).toBe(true);
    expect(/\n {2}origin: '(https:\/\/[^']+)'/.exec(meta)?.[1] === production.site.origin).toBe(true);
    // the preview is the read-only one (D69), production isn't
    expect([preview.readOnly, configs.preview.vars.READ_ONLY, production.readOnly, 'READ_ONLY' in configs.production.vars]).toEqual([true, '1', false, false]);
  });

  it("builds each site with Cellery's script for its Worker's mode (src/backend.ts WORKER_MODES)", () => {
    const scripts = (JSON.parse(readFileSync(new URL('../../cellery/package.json', import.meta.url), 'utf8')) as { scripts: Record<string, string> }).scripts;
    const modes = /WORKER_MODES = \{ preview: '([\w-]+)', production: '([\w-]+)' \}/.exec(
      readFileSync(new URL('../../cellery/src/backend.ts', import.meta.url), 'utf8'),
    );
    expect(modes).not.toBeNull();
    expect(scripts[DEPLOY_TARGETS.preview.site.build]).toBe(`vite build --mode ${modes?.[1]}`);
    expect(scripts[DEPLOY_TARGETS.production.site.build]).toBe(`vite build --mode ${modes?.[2]}`);
  });

  it('holds no workers.dev address, nor do the deploy script, its workflow or its docs: it names the account', () => {
    for (const path of ['tooling/deploy.config.mjs', 'tooling/scripts/deploy.mjs', '.github/workflows/deploy.yml', 'CLAUDE.md', 'apps/worker/README.md']) {
      const text = readFileSync(resolve(REPO_ROOT, path), 'utf8');
      expect([path, /[a-z0-9-]\.workers\.dev/i.test(text)]).toEqual([path, false]);
    }
  });
});
