// node --test: the one-command deploy (tooling/scripts/deploy.mjs). Every process, request, file
// and clock is a stand-in (`deps`): nothing runs, nothing is built, nothing reaches Cloudflare. Covers
// the refusals (not main, a dirty tree, a stray config, no maps key, each failing check), the order
// (the checks, the build, the backend, the site, the smoke checks), a failure part-way (it stops, and
// says how to roll back what went out), the maps key and Cloudflare's credentials (where they go, and
// never in what's printed), the rollback, the workflow (.github/workflows/deploy.yml) and the root scripts.
// And the docs site's deploy (deploy:docs): its refusals, its order, its smoke checks and its dry run.

import assert from 'node:assert/strict';
import { existsSync, readFileSync, realpathSync } from 'node:fs';
import { createRequire } from 'node:module';
import { dirname, join, parse as parsePath } from 'node:path';
import { test } from 'node:test';
import { parse } from 'yaml';
import { CONFIG_PATH, REPO_ROOT } from '../../apps/worker/scripts/wrangler.mjs';
import { DEPLOY_TARGETS, DOCS_TARGET } from '../deploy.config.mjs';
import {
  CELLERY_DIR,
  CHECKS,
  childEnv,
  DOCS_DEPLOY_CHECKS,
  DOCS_DIR,
  DOCS_GENERATED,
  DOCS_UPLOADED_AS_IS,
  docsStrays,
  defaultKeyFile,
  docsAssets,
  docsSmokeChecks,
  entryScript,
  execStep,
  liveSiteDeployment,
  liveVersion,
  MAPS_KEY_FILE_VAR,
  MAPS_KEY_VAR,
  main,
  parseArgs,
  resolveMapsKey,
  scrub,
  siteStrays,
  smokeChecks,
  UPLOADED_AS_IS,
} from './deploy.mjs';
import { repoRoot } from './test-helpers.mjs';

/** A made-up maps key: shaped as Google's are, never a real one. */
const KEY = ['AIzaSy', 'Fake0000', 'NotAReal', 'Key_test-1234'].join('');
const HOME = join(REPO_ROOT, '..', 'a-home-outside-the-repo');
const OLD = '11111111-1111-4111-8111-111111111111';
const NEW = '22222222-2222-4222-8222-222222222222';
const SITE_OLD = '33333333-3333-4333-8333-333333333333';
const ENTRY = '/assets/index-Ab12Cd34.js';
const DOCS_ASSET = '/_astro/index.Ef56Gh78.css';
const DOCS_SCRIPT = '/_astro/page.Ij90Kl12.js';

/** A clean checkout on main: the made-up repo the git stand-in answers for. */
const CLEAN = { branch: 'main', changes: [], untracked: [], ignored: [] };

/**
 * git, as far as the deploy asks it, on a made-up repo: `branch` (null: a detached HEAD), `changes`
 * (porcelain lines for tracked changes, staged or not), `untracked` and `ignored` (paths from the root).
 * It reads its arguments as git does, so a changed flag changes the answer, and throws on any command or
 * flag it doesn't model, so a changed command fails loudly.
 */
function fakeGit(repo, args) {
  const [command, ...rest] = args;
  const unmodelled = () => {
    throw new Error(`the git stand-in doesn't model: git ${args.join(' ')}`);
  };
  if (command === 'symbolic-ref') {
    const flags = rest.filter((a) => a.startsWith('-'));
    if (rest.filter((a) => !a.startsWith('-')).join(' ') !== 'HEAD' || flags.some((f) => !['--quiet', '-q', '--short'].includes(f))) unmodelled();
    const quiet = flags.includes('--quiet') || flags.includes('-q');
    if (repo.branch === null) return { status: quiet ? 1 : 128, stdout: '', stderr: quiet ? '' : 'fatal: ref HEAD is not a symbolic ref\n' };
    return { status: 0, stdout: `${flags.includes('--short') ? repo.branch : `refs/heads/${repo.branch}`}\n`, stderr: '' };
  }
  if (command === 'status') {
    let porcelain = false;
    let untracked = 'normal';
    let ignored = false;
    for (const a of rest) {
      if (a === '--porcelain' || a === '--porcelain=v1') porcelain = true;
      else if (/^--untracked-files=(no|normal|all)$/.test(a)) untracked = a.slice('--untracked-files='.length);
      else if (/^-u(no|normal|all)$/.test(a)) untracked = a.slice(2);
      else if (a === '--untracked-files' || a === '-u') untracked = 'all';
      else if (a === '--ignored') ignored = true;
      else unmodelled();
    }
    if (!porcelain) unmodelled();
    const lines = [
      ...repo.changes,
      ...(untracked === 'no' ? [] : repo.untracked.map((p) => `?? ${p}`)),
      ...(ignored ? repo.ignored.map((p) => `!! ${p}`) : []),
    ];
    return { status: 0, stdout: lines.map((l) => `${l}\n`).join(''), stderr: '' };
  }
  if (command === 'ls-files') {
    const cut = rest.indexOf('--');
    const flags = cut < 0 ? rest : rest.slice(0, cut);
    const paths = cut < 0 ? [] : rest.slice(cut + 1);
    let others = false;
    let ignored = false;
    let standard = false;
    for (const f of flags) {
      if (f === '--others' || f === '-o') others = true;
      else if (f === '--ignored' || f === '-i') ignored = true;
      else if (f === '--exclude-standard') standard = true;
      else unmodelled();
    }
    if (!others) unmodelled();
    // git: -i needs an exclude source; without one it's an error
    if (ignored && !standard) return { status: 128, stdout: '', stderr: 'fatal: ls-files -i must be used with either -o or -c, and --exclude*\n' };
    const pool = ignored ? repo.ignored : standard ? repo.untracked : [...repo.untracked, ...repo.ignored];
    // a pathspec ':(exclude)<folder>' takes that folder back out, as git's own does
    const within = (p, d) => p === d || p.startsWith(`${d}/`);
    const excluded = paths.filter((d) => d.startsWith(':(exclude)')).map((d) => d.slice(':(exclude)'.length));
    const included = paths.filter((d) => !d.startsWith(':(exclude)'));
    const under = (p) => (included.length === 0 || included.some((d) => within(p, d))) && !excluded.some((d) => within(p, d));
    return {
      status: 0,
      stdout: pool
        .filter(under)
        .map((p) => `${p}\n`)
        .join(''),
      stderr: '',
    };
  }
  return unmodelled();
}

/** What a step is, from its tool and arguments. */
function stepOf(tool, args) {
  const a = args.join(' ');
  if (tool === 'git') return { 'symbolic-ref': 'git:branch', status: 'git:status', 'ls-files': 'git:ls-files' }[args[0]] ?? `git:${args[0]}`;
  if (tool === 'pnpm' && args[0] === '--filter' && args[1] === 'cellery') return 'build';
  if (tool === 'pnpm' && args[0] === '--filter' && args[1] === 'worker') return 'backend';
  if (tool === 'pnpm' && a === '--filter docs build') return 'docs:build';
  if (tool === 'wrangler' && a.startsWith('deployments list')) return 'worker:versions';
  if (tool === 'wrangler' && a.startsWith('pages deployment list')) return 'site:versions';
  if (tool === 'wrangler' && a.startsWith('pages deploy')) return 'site';
  if (tool === 'wrangler' && args[0] === 'rollback') return 'rollback';
  const check = CHECKS.find((c) => c.tool === tool && c.args.join(' ') === a);
  if (check) return check.name;
  throw new Error(`an unexpected step: ${tool} ${a}`);
}

/**
 * The stand-ins. `fail`: steps that exit 1 (`smoke`: a check's URL that answers 500); `echo`: every step
 * prints its environment's maps key and Cloudflare token, as a careless child might.
 */
function harness({ fail = [], repo = {}, env, files, strays = [], docsStrays = [], echo = false, smokeFail = [] } = {}) {
  const git = { ...CLEAN, ...repo };
  const calls = [];
  const fetches = [];
  const lines = [];
  let versionReads = 0;
  const exec = (tool, args, o = {}) => {
    const step = stepOf(tool, args);
    calls.push({ step, tool, args, cwd: o.cwd, maps: o.maps, cloudflare: o.cloudflare === true });
    const said = echo ? `${o.maps ?? ''} ${o.cloudflare ? 'token-in-the-env' : ''}` : '';
    if (fail.includes(step)) return { status: 1, stdout: `${said}\n${step} went wrong`, stderr: 'error: see above' };
    if (tool === 'git') return fakeGit(git, args);
    if (step === 'worker:versions') {
      versionReads++;
      const live = versionReads === 1 ? OLD : NEW;
      const list = [
        { id: 'd-new', created_on: '2026-11-27T10:00:00Z', author_email: 'someone@example.invalid', versions: [{ version_id: live, percentage: 100 }] },
        {
          id: 'd-old',
          created_on: '2026-11-01T10:00:00Z',
          author_email: 'someone@example.invalid',
          versions: [{ version_id: '44444444-4444-4444-8444-444444444444', percentage: 100 }],
        },
      ];
      return { status: 0, stdout: JSON.stringify(list, null, 2), stderr: '' };
    }
    if (step === 'site:versions') {
      const project = args[args.indexOf('--project-name') + 1];
      return {
        status: 0,
        stdout: JSON.stringify([
          { Id: SITE_OLD, Deployment: `https://abcd1234.${project}.pages.dev`, Build: `https://dash.cloudflare.com/${'f'.repeat(32)}/pages` },
        ]),
        stderr: '',
      };
    }
    if (step === 'site')
      return {
        status: 0,
        stdout: `${said}\n✨ Deployment complete! Take a peek over at https://beef5678.${args[args.indexOf('--project-name') + 1]}.pages.dev`,
        stderr: '',
      };
    if (step === 'rollback') return { status: 0, stdout: `${said}\nWorker Version ${args[1]} has been deployed to 100% of traffic.`, stderr: '' };
    return { status: 0, stdout: said, stderr: '' };
  };
  const fetch = async (url, init) => {
    fetches.push({ url, method: init.method, body: init.body });
    if (smokeFail.includes(url)) return new Response('no', { status: 500 });
    if (init.method === 'POST') return new Response(JSON.stringify({ code: 'read_only' }), { status: 403, headers: { 'content-type': 'application/json' } });
    if (url.endsWith('/sw.js')) return new Response('self.x=1', { status: 200, headers: { 'content-type': 'application/javascript' } });
    if (url.endsWith('/csvs')) return new Response('[]', { status: 200, headers: { 'content-type': 'application/json' } });
    if (url.endsWith('/no-such-page/')) return new Response('<!doctype html><h1>404</h1>', { status: 404, headers: { 'content-type': 'text/html' } });
    return new Response(
      `<!doctype html><link rel="stylesheet" href="${DOCS_ASSET}"><script type="module" src="${DOCS_SCRIPT}"></script><script type="module" src="${ENTRY}"></script>`,
      {
        status: 200,
        headers: { 'content-type': 'text/html; charset=utf-8' },
      },
    );
  };
  const deps = {
    exec,
    fetch,
    sleep: async () => {},
    out: (line) => lines.push(line),
    env: env ?? { [MAPS_KEY_VAR]: KEY },
    readText: (p) =>
      (files ?? {})[p] ??
      (p === join(CELLERY_DIR, 'dist', 'index.html')
        ? `<html><script type="module" crossorigin src="${ENTRY}"></script></html>`
        : p === join(DOCS_DIR, 'dist', 'index.html')
          ? `<html><link rel="stylesheet" href="${DOCS_ASSET}"><script type="module" src="${DOCS_SCRIPT}"></script></html>`
          : undefined),
    home: HOME,
    strays: () => strays,
    docsStrays: () => docsStrays,
    now: () => 0,
  };
  return { deps, calls, fetches, lines, steps: () => calls.map((c) => c.step), text: () => lines.join('\n') };
}

const CHECK_NAMES = CHECKS.map((c) => c.name);

test('parseArgs: a deploy takes --dry-run and nothing else; a rollback --env, --version and --dry-run, each once', () => {
  assert.deepEqual(parseArgs(['preview']), { ok: true, command: 'deploy', env: 'preview', dryRun: false });
  assert.deepEqual(parseArgs(['production', '--dry-run']), { ok: true, command: 'deploy', env: 'production', dryRun: true });
  // pnpm 10 hands on the `--` of `pnpm deploy:preview -- --dry-run`
  assert.deepEqual(parseArgs(['preview', '--', '--dry-run']), { ok: true, command: 'deploy', env: 'preview', dryRun: true });
  for (const bad of [
    ['preview', '--env', 'production'],
    ['preview', '--dry-run', '--dry-run'],
    ['preview', '--dry-run', '--'],
    ['preview', '--', '--', '--dry-run'],
    ['preview', '--dry-run=false'],
    ['preview', 'production'],
    ['staging'],
    [],
    ['rollback'],
    ['rollback', '--env', 'staging'],
    ['rollback', '--env'],
    ['rollback', '--env', 'preview', '--env', 'production'],
    ['rollback', '--env', 'preview', '--version', 'latest'],
    ['rollback', '--env', 'preview', '--version', '--dry-run'],
    ['rollback', '--env', 'preview', '--name', 'another-worker'],
    ['rollback', '--env', 'preview', '--config', 'other.toml'],
  ]) {
    assert.equal(parseArgs(bad).ok, false, bad.join(' '));
  }
  assert.deepEqual(parseArgs(['rollback', '--', '--env', 'production']), {
    ok: true,
    command: 'rollback',
    env: 'production',
    version: undefined,
    dryRun: false,
  });
  assert.deepEqual(parseArgs(['rollback', '--env=preview', `--version=${OLD}`, '--dry-run']), {
    ok: true,
    command: 'rollback',
    env: 'preview',
    version: OLD,
    dryRun: true,
  });
});

test('a refused command line prints the usage, and never a value it was given', async () => {
  const h = harness();
  assert.equal(await main(['preview', KEY], h.deps), 1);
  assert.equal(await main(['rollback', '--env', 'preview', '--version', KEY], h.deps), 1);
  assert.equal(h.calls.length, 0);
  assert.match(h.text(), /pnpm deploy:preview \[--dry-run\]/);
  assert.equal(h.text().includes(KEY), false);
});

test('refuses production unless on main with a clean tree, a dry run too, before running anything else', async () => {
  for (const [label, repo, why] of [
    ['another branch', { branch: 'task/T-097' }, /from main, and this is "task\/T-097"/],
    ['a branch whose name starts with main', { branch: 'main-x' }, /from main, and this is "main-x"/],
    ['a branch whose name ends with main', { branch: 'feature/main' }, /from main, and this is "feature\/main"/],
    ['a detached HEAD', { branch: null }, /from main, and HEAD is detached/],
    ['a changed file', { changes: [' M package.json'] }, /a clean tree, and 1 path has changes \(commit or remove them\):\n {4} M package\.json/],
    ['a staged change', { changes: ['M  package.json'] }, /a clean tree, and 1 path has changes/],
    ['an untracked file', { untracked: ['stray.txt'] }, /a clean tree, and 1 path has changes \(commit or remove them\):\n {4}\?\? stray\.txt/],
  ]) {
    const o = { repo, why };
    for (const dry of [[], ['--dry-run']]) {
      const h = harness(o);
      assert.equal(await main(['production', ...dry], h.deps), 1, label);
      assert.deepEqual(
        h.steps().filter((s) => !s.startsWith('git:')),
        [],
        label,
      );
      assert.equal(h.fetches.length, 0, label);
      assert.match(h.text(), /deploy:production refused: production deploys/, label);
      assert.match(h.text(), o.why, label);
      assert.match(h.text(), /Nothing was deployed\./, label);
    }
  }
  // the preview deploys from any branch, and a tree that isn't clean
  const h = harness({ repo: { branch: 'task/T-097', changes: [' M package.json'], untracked: ['stray.txt'] } });
  assert.equal(await main(['preview'], h.deps), 0);
  assert.equal(h.steps().includes('git:branch'), false);
  // and production goes from main with a clean tree
  const clean = harness();
  assert.equal(await main(['production'], clean.deps), 0, clean.text());
  assert.deepEqual(
    clean.calls.filter((c) => c.tool === 'git').map((c) => c.args.slice(0, 1)),
    [['symbolic-ref'], ['status'], ['ls-files']],
  );
});

test('refuses either one while git ignores a file in a folder the upload carries as it is (public/, functions/, the map data), a dry run too', async () => {
  for (const env of ['preview', 'production']) {
    for (const file of [
      'apps/cellery/public/.env.local',
      'apps/cellery/public/notes/todo.log',
      'apps/cellery/functions/.env',
      'packages/geodata/data/.DS_Store',
    ]) {
      for (const dry of [[], ['--dry-run']]) {
        const h = harness({ repo: { ignored: [file, 'apps/cellery/node_modules/x.js'] } });
        assert.equal(await main([env, ...dry], h.deps), 1, `${env} ${file}`);
        assert.deepEqual(
          h.steps().filter((s) => !s.startsWith('git:')),
          [],
          file,
        );
        assert.match(h.text(), /git ignores 1 file the upload would carry as it is/, file);
        assert.ok(h.text().includes(`\n    ${file}`), file);
        assert.equal(h.text().includes('node_modules/x.js'), false, 'only the uploaded folders are asked about');
      }
    }
  }
  // ignored files elsewhere (the build's own output, node_modules, a log at the root) go nowhere: no refusal
  const h = harness({ repo: { ignored: ['apps/cellery/dist/index.html', 'apps/cellery/node_modules/x.js', 'ci.log'] } });
  assert.equal(await main(['preview'], h.deps), 0, h.text());
  const asked = h.calls.find((c) => c.step === 'git:ls-files');
  assert.deepEqual(asked.args, ['ls-files', '--others', '--ignored', '--exclude-standard', '--', ...UPLOADED_AS_IS]);
});

test('the folders the upload carries as they are: what Vite and the geodata plugin copy whole, and the Functions', () => {
  assert.deepEqual(UPLOADED_AS_IS, ['apps/cellery/public', 'apps/cellery/functions', 'packages/geodata/data']);
  const vite = readFileSync(join(CELLERY_DIR, 'vite.config.ts'), 'utf8');
  // no publicDir of its own: Vite's default, public/, copied whole into dist/
  assert.equal(/publicDir/.test(vite), false);
  // vite/geodata.ts copies the geodata package's data/ folder whole into dist/data/
  assert.match(readFileSync(join(CELLERY_DIR, 'vite', 'geodata.ts'), 'utf8'), /cpSync\(root, join\(outDir, 'data'\), \{ recursive: true \}\)/);
  const require = createRequire(join(CELLERY_DIR, 'package.json'));
  assert.equal(
    realpathSync(dirname(require.resolve('@tpg-kit/geodata/data/countries-10m.geojson'))),
    realpathSync(join(REPO_ROOT, 'packages', 'geodata', 'data')),
  );
  for (const dir of UPLOADED_AS_IS) assert.ok(existsSync(join(REPO_ROOT, dir)), dir);
});

test('the git stand-in answers as git does: --short, --quiet, each untracked mode, and nothing it does not model', () => {
  const repo = { ...CLEAN, changes: [' M a.txt'], untracked: ['b.txt'], ignored: ['apps/cellery/public/.env.local'] };
  assert.equal(fakeGit(repo, ['symbolic-ref', '--quiet', '--short', 'HEAD']).stdout, 'main\n');
  assert.equal(fakeGit(repo, ['symbolic-ref', 'HEAD']).stdout, 'refs/heads/main\n');
  assert.deepEqual(fakeGit({ ...repo, branch: null }, ['symbolic-ref', '--quiet', '--short', 'HEAD']).status, 1);
  assert.equal(fakeGit(repo, ['status', '--porcelain', '--untracked-files=normal']).stdout, ' M a.txt\n?? b.txt\n');
  assert.equal(fakeGit(repo, ['status', '--porcelain', '--untracked-files=no']).stdout, ' M a.txt\n');
  assert.equal(fakeGit(repo, ['status', '--porcelain', '-uno']).stdout, ' M a.txt\n');
  assert.equal(
    fakeGit(repo, ['ls-files', '--others', '--ignored', '--exclude-standard', '--', 'apps/cellery/public']).stdout,
    'apps/cellery/public/.env.local\n',
  );
  assert.equal(fakeGit(repo, ['ls-files', '--others', '--ignored', '--exclude-standard', '--', 'apps/cellery/functions']).stdout, '');
  assert.equal(fakeGit(repo, ['ls-files', '--others', '--ignored', '--', 'apps']).status, 128);
  assert.throws(() => fakeGit(repo, ['status']), /doesn't model/);
  assert.throws(() => fakeGit(repo, ['status', '--porcelain', '--ignore-submodules']), /doesn't model/);
  assert.throws(() => fakeGit(repo, ['rev-parse', 'HEAD']), /doesn't model/);
});

test('refuses either one while a stray wrangler config is there, and finds the ones `wrangler pages deploy` would read', async () => {
  for (const env of ['preview', 'production']) {
    const h = harness({ strays: [join(REPO_ROOT, 'apps', 'cellery', 'wrangler.toml')] });
    assert.equal(await main([env], h.deps), 1);
    assert.deepEqual(
      h.steps().filter((s) => !s.startsWith('git:')),
      [],
    );
    assert.match(h.text(), /apps\/cellery\/wrangler\.toml is a wrangler config/);
  }
  const looked = [];
  assert.deepEqual(
    siteStrays({
      exists: (p) => {
        looked.push(p);
        return p === join(REPO_ROOT, 'wrangler.jsonc');
      },
    }),
    [join(REPO_ROOT, 'wrangler.jsonc')],
  );
  // as wrangler's own search, up to the filesystem's root: a config above the checkout is read too
  const ancestors = [];
  for (let dir = CELLERY_DIR; ; dir = dirname(dir)) {
    ancestors.push(dir);
    if (dirname(dir) === dir) break;
  }
  assert.ok(ancestors.length > 3 && ancestors.at(-1) === parsePath(CELLERY_DIR).root);
  for (const dir of ancestors) for (const n of ['wrangler.toml', 'wrangler.json', 'wrangler.jsonc']) assert.ok(looked.includes(join(dir, n)), join(dir, n));
  const above = join(dirname(REPO_ROOT), 'wrangler.toml');
  assert.deepEqual(siteStrays({ exists: (p) => p === above }), [above], 'one above the checkout');
  const top = join(parsePath(REPO_ROOT).root, 'wrangler.json');
  assert.deepEqual(siteStrays({ exists: (p) => p === top }), [top], "one at the drive's root");
  assert.deepEqual(siteStrays(), [], 'none here, up to the root');
});

test('refuses either one without the maps key, saying where it looked and never what it found', async () => {
  const file = defaultKeyFile(HOME);
  for (const [label, o, reason] of [
    ['none anywhere', { env: {} }, /no maps key: set VITE_GOOGLE_MAPS_KEY, or put the key in/],
    ['an empty file', { env: {}, files: { [file]: '  \r\n' } }, /is empty/],
    ['a key with a space', { env: { [MAPS_KEY_VAR]: `${KEY} ${KEY}` } }, /isn't one word/],
    [
      'a file inside the repo',
      { env: { [MAPS_KEY_FILE_VAR]: join(REPO_ROOT, 'maps-key.txt') }, files: { [join(REPO_ROOT, 'maps-key.txt')]: KEY } },
      /inside the repo/,
    ],
  ]) {
    const h = harness(o);
    assert.equal(await main(['preview'], h.deps), 1, label);
    assert.deepEqual(h.calls, [], label);
    assert.match(h.text(), reason, label);
    assert.equal(h.text().includes(KEY), false, label);
  }
  // the environment first, then the file named by TPG_MAPS_KEY_FILE, then the default file; trimmed
  const other = join(HOME, 'elsewhere.txt');
  assert.deepEqual(resolveMapsKey({ [MAPS_KEY_VAR]: ` ${KEY}\n` }, { readText: () => 'not-this', home: HOME }), { ok: true, key: KEY, source: MAPS_KEY_VAR });
  assert.equal(resolveMapsKey({ [MAPS_KEY_FILE_VAR]: other }, { readText: (p) => (p === other ? `${KEY}\r\n` : undefined), home: HOME }).key, KEY);
  assert.equal(resolveMapsKey({}, { readText: (p) => (p === file ? KEY : undefined), home: HOME }).key, KEY);
  assert.equal(file, join(HOME, 'tpg-kit-parity', 'maps-key.txt'));
});

test('refuses either one when a check fails, a dry run too, and runs nothing after it: no build, no wrangler, no request', async () => {
  for (const failing of CHECK_NAMES) {
    for (const env of ['preview', 'production']) {
      for (const dry of [[], ['--dry-run']]) {
        const label = `${env} ${dry.join(' ')}: ${failing}`;
        const h = harness({ fail: [failing] });
        assert.equal(await main([env, ...dry], h.deps), 1, label);
        const steps = h.steps().filter((s) => !s.startsWith('git:'));
        assert.deepEqual(steps, CHECK_NAMES.slice(0, CHECK_NAMES.indexOf(failing) + 1), label);
        assert.equal(h.fetches.length, 0, label);
        assert.match(h.text(), new RegExp(`refused: ${failing.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')} failed`), label);
        assert.match(h.text(), /Nothing was deployed\./, label);
        assert.equal(h.text().includes('every step walked'), false, label);
      }
    }
  }
  // and the checks are ci:local's quick ones, and the deploy's own tests
  assert.deepEqual(CHECK_NAMES, ['check:format', 'check:lint', "the deploy script's tests", "the Worker guard's tests", 'typecheck']);
});

test('a deploy goes in order: the checks, the build, the live versions, the backend, the site, then the smoke checks', async () => {
  for (const env of ['preview', 'production']) {
    const h = harness();
    assert.equal(await main([env], h.deps), 0, h.text());
    const steps = h.steps().filter((s) => !s.startsWith('git:'));
    assert.deepEqual(steps, [...CHECK_NAMES, 'build', 'worker:versions', 'site:versions', 'backend', 'worker:versions', 'site']);
    const target = DEPLOY_TARGETS[env];
    // the build is the environment's, the backend goes through the guard, the site to its project on main
    assert.deepEqual(h.calls.find((c) => c.step === 'build').args, ['--filter', 'cellery', target.site.build]);
    assert.deepEqual(h.calls.find((c) => c.step === 'backend').args, ['--filter', 'worker', 'run', 'deploy', '--', '--env', env, '--quiet']);
    const site = h.calls.find((c) => c.step === 'site');
    assert.deepEqual([site.args, site.cwd], [['pages', 'deploy', 'dist', '--project-name', target.site.project, '--branch', 'main'], 'cellery']);
    for (const c of h.calls.filter((x) => x.step === 'worker:versions'))
      assert.deepEqual(c.args, ['deployments', 'list', '--json', '--env', env, '--config', CONFIG_PATH]);
    // the smoke checks, after the site went out: the site's three pages, the Worker's list, the preview's write
    const want = [
      ...['/', '/analysis/proximity', '/sw.js'].map((p) => `GET ${target.site.origin}${p}`),
      `GET ${target.worker.origin}/csvs`,
      ...(env === 'preview' ? [`POST ${target.worker.origin}/s`] : []),
    ];
    assert.deepEqual(
      h.fetches.map((f) => `${f.method} ${f.url}`),
      want,
    );
    // the summary: what went out, and the versions and commands to roll back with
    const text = h.text();
    assert.match(text, new RegExp(`deploy:${env} done:`));
    assert.ok(text.includes(`version ${NEW} (was ${OLD})`));
    assert.ok(text.includes(`pnpm deploy:rollback -- --env ${env} --version ${OLD}`));
    assert.ok(text.includes(`Rollback to this deployment`) && text.includes(SITE_OLD));
    assert.ok(text.includes(`https://beef5678.${target.site.project}.pages.dev`));
  }
});

test("production's smoke checks only read: no write ever reaches production's Worker", () => {
  const prod = smokeChecks(DEPLOY_TARGETS.production, ENTRY);
  assert.deepEqual(
    prod.map((c) => c.method),
    ['GET', 'GET', 'GET', 'GET'],
  );
  const preview = smokeChecks(DEPLOY_TARGETS.preview, ENTRY);
  const write = preview.find((c) => c.method === 'POST');
  // a POST /s with no URL: the gate's 403, or (were the gate off) the handler's 400, storing nothing
  assert.deepEqual([write.url, write.body], [`${DEPLOY_TARGETS.preview.worker.origin}/s`, '{}']);
});

test('the smoke checks: the home page must be this build, the write must be read_only', async () => {
  const res = (body, status = 200, type = 'text/html') => [new Response(body, { status, headers: { 'content-type': type } }), body];
  const [home, , , , write] = smokeChecks(DEPLOY_TARGETS.preview, ENTRY);
  assert.equal(home.check(...res(`<script src="${ENTRY}">`)), null);
  assert.match(home.check(...res('<script src="/assets/index-OLD.js">')), /before this build/);
  assert.match(home.check(...res('x', 404)), /404, not 200/);
  assert.match(home.check(...res('{}', 200, 'application/json')), /not HTML/);
  assert.equal(write.check(...res('{"code":"read_only"}', 403, 'application/json')), null);
  assert.match(write.check(...res('Missing "url"', 400, 'text/plain')), /400, not 403/);
  assert.match(write.check(...res('{"code":"forbidden"}', 403, 'application/json')), /not read_only/);
  assert.equal(entryScript(`<script type="module" crossorigin src="${ENTRY}"></script>`), ENTRY);
});

test('a failure part-way stops the rest, and says how to roll back what had gone out', async () => {
  // the backend's deploy fails: no site, no checks; the Worker's version to go back to, in case it changed
  let h = harness({ fail: ['backend'] });
  assert.equal(await main(['preview'], h.deps), 1);
  assert.equal(h.steps().includes('site'), false);
  assert.equal(h.fetches.length, 0);
  assert.match(h.text(), /stopped: the backend's deploy failed/);
  assert.ok(h.text().includes(`pnpm deploy:rollback -- --env preview --version ${OLD} (if it changed`));
  assert.equal(h.text().includes('Rollback to this deployment'), false);

  // the site's deploy fails: no checks; both rollbacks (the site's in case it went out)
  h = harness({ fail: ['site'] });
  assert.equal(await main(['production'], h.deps), 1);
  assert.equal(h.fetches.length, 0);
  assert.match(h.text(), /stopped: the site's deploy failed/);
  assert.ok(h.text().includes(`pnpm deploy:rollback -- --env production --version ${OLD}`));
  assert.ok(h.text().includes('Rollback to this deployment') && h.text().includes(SITE_OLD));

  // a smoke check fails (after its retries): the rest are still asked, then both rollbacks
  const route = `${DEPLOY_TARGETS.preview.site.origin}/analysis/proximity`;
  h = harness({ smokeFail: [route] });
  assert.equal(await main(['preview'], h.deps), 1);
  assert.equal(h.fetches.filter((f) => f.url === route).length, 6);
  assert.equal(h.fetches.filter((f) => f.method === 'POST').length, 1);
  assert.match(h.text(), /stopped: 1 of 5 smoke checks failed/);
  assert.ok(h.text().includes(`pnpm deploy:rollback -- --env preview --version ${OLD}`));
  assert.ok(h.text().includes('Rollback to this deployment'));

  // the Worker's live version can't be read: nothing goes out
  h = harness({ fail: ['worker:versions'] });
  assert.equal(await main(['preview'], h.deps), 1);
  assert.equal(h.steps().includes('backend'), false);
  assert.match(h.text(), /refused: I couldn't read the Worker's live version/);

  // the site's build fails: nothing goes out
  h = harness({ fail: ['build'] });
  assert.equal(await main(['production'], h.deps), 1);
  assert.deepEqual(h.steps().slice(-1), ['build']);
  assert.match(h.text(), /refused: the site's build failed/);
});

test("a dry run walks every step: the checks, the build and the guard's own dry run, and asks Cloudflare nothing", async () => {
  const h = harness({ env: { [MAPS_KEY_VAR]: KEY, CLOUDFLARE_API_TOKEN: 'a-token' } });
  assert.equal(await main(['preview', '--', '--dry-run'], h.deps), 0, h.text());
  assert.deepEqual(h.steps(), ['git:ls-files', ...CHECK_NAMES, 'build', 'backend']);
  assert.deepEqual(h.calls.find((c) => c.step === 'backend').args, ['--filter', 'worker', 'run', 'deploy', '--', '--env', 'preview', '--quiet', '--dry-run']);
  assert.equal(
    h.calls.some((c) => c.cloudflare),
    false,
  );
  assert.equal(h.fetches.length, 0);
  const text = h.text();
  for (const step of [
    '1. before anything',
    '2. the checks',
    "3. the site's build",
    '4. the live versions',
    '5. the backend',
    '6. the site',
    '7. the smoke checks',
  ]) {
    assert.ok(text.includes(step), step);
  }
  assert.ok(text.includes(`would ask POST ${DEPLOY_TARGETS.preview.worker.origin}/s`));
  assert.match(text, /every step walked, nothing deployed/);
});

test("the maps key goes to the site's build only, the Cloudflare credentials to wrangler only, and neither is ever printed", async () => {
  for (const [label, o] of [
    ['from the environment', { env: { [MAPS_KEY_VAR]: KEY } }],
    ['from the default file', { env: {}, files: { [defaultKeyFile(HOME)]: `${KEY}\n` } }],
  ]) {
    for (const fail of [[], ['build'], ['site']]) {
      const h = harness({ ...o, echo: true, fail });
      await main(['preview'], h.deps);
      assert.equal(h.text().includes(KEY), false, `${label}, ${fail}`);
      // a failed build's last lines are shown: the key it printed is scrubbed out of them
      if (fail.includes('build')) assert.match(h.text(), /\| <maps key>/, 'a child that prints it is scrubbed');
      for (const c of h.calls) assert.equal(c.maps, c.step === 'build' ? KEY : undefined, c.step);
      for (const c of h.calls) assert.equal(c.cloudflare, ['worker:versions', 'site:versions', 'backend', 'site'].includes(c.step), c.step);
    }
  }
  // what a child's environment holds: neither unless asked, and wrangler's metrics off
  const base = { PATH: 'p', [MAPS_KEY_VAR]: KEY, CLOUDFLARE_API_TOKEN: 't', CLOUDFLARE_ACCOUNT_ID: 'a' };
  const plain = childEnv(base);
  assert.deepEqual(
    [plain[MAPS_KEY_VAR], plain.CLOUDFLARE_API_TOKEN, plain.CLOUDFLARE_ACCOUNT_ID, plain.PATH, plain.WRANGLER_SEND_METRICS],
    [undefined, undefined, undefined, 'p', 'false'],
  );
  const build = childEnv(base, { maps: KEY });
  assert.deepEqual([build[MAPS_KEY_VAR], build.CLOUDFLARE_API_TOKEN], [KEY, undefined]);
  const wrangler = childEnv(base, { cloudflare: true });
  assert.deepEqual([wrangler[MAPS_KEY_VAR], wrangler.CLOUDFLARE_API_TOKEN, wrangler.CLOUDFLARE_ACCOUNT_ID], [undefined, 't', 'a']);
  // the names in any case: Windows reads an environment variable whatever its case, so a child would see
  // a `vite_google_maps_key` as the key (and costs nothing elsewhere)
  const cased = { PATH: 'p', vite_google_maps_key: KEY, Cloudflare_Api_Token: 't', cloudflare_account_id: 'a' };
  for (const o of [{}, { maps: undefined }, { cloudflare: true }]) {
    const env = childEnv(cased, o);
    assert.deepEqual(
      Object.keys(env).filter((k) => [MAPS_KEY_VAR, 'CLOUDFLARE_API_TOKEN', 'CLOUDFLARE_ACCOUNT_ID'].includes(k.toUpperCase())),
      [],
      JSON.stringify(o),
    );
  }
});

test('execStep runs a real child: its output kept (never streamed, so it can be scrubbed), stdin closed, and the key and credentials only where asked', () => {
  const NAMES = [MAPS_KEY_VAR, 'CLOUDFLARE_API_TOKEN', 'CLOUDFLARE_ACCOUNT_ID'];
  const saved = Object.fromEntries(NAMES.map((k) => [k, process.env[k]]));
  Object.assign(process.env, { [MAPS_KEY_VAR]: KEY, CLOUDFLARE_API_TOKEN: 'token-fake', CLOUDFLARE_ACCOUNT_ID: 'account-fake' });
  // a node one-liner that says what it was given, on both streams
  const probe = [
    '-e',
    "const e = process.env; process.stdout.write(JSON.stringify({ key: e.VITE_GOOGLE_MAPS_KEY ?? null, token: e.CLOUDFLARE_API_TOKEN ?? null, account: e.CLOUDFLARE_ACCOUNT_ID ?? null, metrics: e.WRANGLER_SEND_METRICS ?? null, cwd: process.cwd() })); process.stderr.write('on stderr');",
  ];
  const run = (o) => {
    const r = execStep('node', probe, o);
    assert.deepEqual([r.status, r.stderr], [0, 'on stderr']);
    const seen = JSON.parse(r.stdout);
    return { ...seen, cwd: realpathSync(seen.cwd) };
  };
  try {
    assert.deepEqual(run({ cwd: 'root' }), { key: null, token: null, account: null, metrics: 'false', cwd: realpathSync(REPO_ROOT) });
    assert.deepEqual(run({ cwd: 'cellery', maps: KEY }), { key: KEY, token: null, account: null, metrics: 'false', cwd: realpathSync(CELLERY_DIR) });
    assert.deepEqual(run({ cwd: 'docs' }), { key: null, token: null, account: null, metrics: 'false', cwd: realpathSync(DOCS_DIR) });
    assert.deepEqual(run({ cwd: 'worker', cloudflare: true }), {
      key: null,
      token: 'token-fake',
      account: 'account-fake',
      metrics: 'false',
      cwd: realpathSync(join(REPO_ROOT, 'apps', 'worker')),
    });
    // the exit code comes back; stdin is closed, so a child that reads it (a prompt) ends at once
    assert.equal(execStep('node', ['-e', 'process.exit(3)']).status, 3);
    assert.equal(execStep('node', ['-e', "process.stdin.on('data', () => {}).on('end', () => process.stdout.write('stdin ended'))"]).stdout, 'stdin ended');
    assert.match(execStep('git', ['--version']).stdout, /^git version/);
    assert.throws(() => execStep('sh', ['-c', 'true']), /no such tool/);
  } finally {
    for (const k of NAMES) {
      if (saved[k] === undefined) delete process.env[k];
      else process.env[k] = saved[k];
    }
  }
});

test('scrub takes out the key, workers.dev addresses, account ids, email addresses and long digit runs', () => {
  const id = ['100000', '000000', '000001'].join('');
  const text = `key ${KEY}; https://tpg-csv-preview.someone.workers.dev/csvs; /accounts/${'0a'.repeat(16)}/pages; by someone@example.invalid; id ${id}; worker@0.0.0; ${OLD}`;
  const out = scrub(text, { 'maps key': KEY });
  assert.equal(out, `key <maps key>; https://<workers.dev address>/csvs; /accounts/<account id>/pages; by <email>; id <id>; worker@0.0.0; ${OLD}`);
  // an account id against a word character, and runs of more than 20 digits
  const hex = 'cd'.repeat(16);
  assert.equal(scrub(`acct_${hex}; x${hex}_y; id=${hex}.`), 'acct_<account id>; x<account id>_y; id=<account id>.');
  assert.equal(scrub(`${'1'.repeat(21)} and ${'2'.repeat(30)}, not ${'3'.repeat(16)}`), `<id> and <id>, not ${'3'.repeat(16)}`);
  // a git commit's 40 hex digits and a SHA-256's 64 are no account id
  assert.equal(scrub(`${'e'.repeat(40)} ${'f'.repeat(64)}`), `${'e'.repeat(40)} ${'f'.repeat(64)}`);
  // the secrets it's given, each by its label, the longest first
  const TOKEN = ['tok', 'Fake'.repeat(9), 'x1'].join('');
  assert.equal(scrub(`a ${TOKEN} b ${KEY}`, { 'Cloudflare token': TOKEN, 'maps key': KEY }), 'a <Cloudflare token> b <maps key>');
  // the account's name where wrangler prints it beside the id: its list of accounts, whoami's table
  assert.equal(scrub(`  \`A Made-up Account\`: \`${hex}\``), '  `<account name>`: `<account id>`');
  assert.equal(scrub(`│ A Made-up Account │ ${hex} │`), '│ <account name> │ <account id> │');
});

test("Cloudflare's token and the account's name (wrangler's own cache of it) are scrubbed from what a deploy prints", async () => {
  const TOKEN = ['tok', 'Fake'.repeat(9), 'x1'].join('');
  const NAME = 'A Made-up Account Name';
  const cache = join(REPO_ROOT, 'apps', 'worker', 'node_modules', '.cache', 'wrangler', 'wrangler-account.json');
  for (const rollback of [false, true]) {
    const h = harness({
      env: { [MAPS_KEY_VAR]: KEY, CLOUDFLARE_API_TOKEN: TOKEN },
      files: { [cache]: JSON.stringify({ account: { id: 'ab'.repeat(16), name: NAME } }) },
      fail: ['site', 'rollback'],
    });
    const exec = h.deps.exec;
    h.deps.exec = (tool, args, o) => {
      const r = exec(tool, args, o);
      return r.status === 0 ? r : { ...r, stdout: `token ${TOKEN}; on ${NAME}`, stderr: '' };
    };
    assert.equal(await main(rollback ? ['rollback', '--env', 'preview', '--version', OLD] : ['preview'], h.deps), 1);
    const text = h.text();
    assert.equal(text.includes(TOKEN) || text.includes(NAME), false, `rollback ${rollback}`);
    assert.ok(text.includes('token <Cloudflare token>; on <account name>'), `rollback ${rollback}`);
  }
});

test("the live versions: the Worker's latest deployment's one version, the site's newest deployment, never anything else of theirs", () => {
  const list = (versions, extra = []) => ({
    status: 0,
    stdout: `warning first\n${JSON.stringify([...extra, { created_on: '2026-11-27T00:00:00Z', versions }])}`,
    stderr: '',
  });
  const older = { created_on: '2026-11-01T00:00:00Z', versions: [{ version_id: OLD, percentage: 100 }] };
  assert.deepEqual(liveVersion(list([{ version_id: NEW, percentage: 100 }], [older])), { ok: true, version: NEW });
  assert.equal(
    liveVersion(
      list([
        { version_id: NEW, percentage: 50 },
        { version_id: OLD, percentage: 50 },
      ]),
    ).ok,
    false,
  );
  assert.equal(liveVersion({ status: 0, stdout: '[]', stderr: '' }).ok, false);
  assert.equal(liveVersion({ status: 1, stdout: '', stderr: 'not signed in' }).ok, false);
  const site = (rows) => ({ status: 0, stdout: JSON.stringify(rows), stderr: '' });
  assert.deepEqual(liveSiteDeployment(site([{ Id: SITE_OLD, Deployment: 'https://ab12.tpg-kit.pages.dev' }]), 'tpg-kit'), {
    id: SITE_OLD,
    url: 'https://ab12.tpg-kit.pages.dev',
  });
  assert.deepEqual(liveSiteDeployment(site([{ Id: SITE_OLD, Deployment: 'https://elsewhere.example.invalid' }]), 'tpg-kit'), { id: SITE_OLD, url: undefined });
  assert.equal(liveSiteDeployment(site([{ Id: 'not-an-id' }]), 'tpg-kit'), undefined);
  assert.equal(liveSiteDeployment({ status: 1, stdout: '', stderr: '' }, 'tpg-kit'), undefined);
});

test("a rollback: the Worker, by wrangler.toml, to the version given (or wrangler's pick); the site is the dashboard's", async () => {
  let h = harness();
  assert.equal(await main(['rollback', '--', '--env', 'production', '--version', OLD], h.deps), 0, h.text());
  assert.deepEqual(
    h.calls.map((c) => [c.step, c.cwd, c.cloudflare]),
    [['rollback', 'worker', true]],
  );
  assert.deepEqual(h.calls[0].args, ['rollback', OLD, '--env', 'production', '--config', CONFIG_PATH, '--message', 'pnpm deploy:rollback', '--yes']);
  assert.match(h.text(), new RegExp(`is on version ${OLD}`));
  assert.match(h.text(), /Rollback to this deployment/);

  h = harness();
  assert.equal(await main(['rollback', '--', '--env', 'preview', '--dry-run'], h.deps), 0);
  assert.deepEqual(h.calls, []);
  assert.match(h.text(), /would roll the Worker tpg-csv-preview back to the latest stable version before the live one/);

  // wrangler exits 0 but didn't roll back (it cancelled at a prompt): a failure
  h = harness();
  h.deps.exec = (tool, args, o) => {
    h.calls.push({ step: stepOf(tool, args), args, cwd: o.cwd });
    return { status: 0, stdout: 'Aborting rollback...', stderr: '' };
  };
  assert.equal(await main(['rollback', '--env', 'preview', '--version', OLD], h.deps), 1);
  assert.match(h.text(), /was not rolled back/);

  h = harness({ strays: [join(REPO_ROOT, 'wrangler.json')] });
  assert.equal(await main(['rollback', '--env', 'preview'], h.deps), 1);
  assert.deepEqual(h.calls, []);

  // wrangler's output is shown scrubbed, on success and on failure: it names who deployed, and its API
  // errors carry the account's id
  const account = 'ab'.repeat(16);
  const noisy = [
    'Your current deployment has 1 version(s):',
    'Author: someone@example.invalid',
    `A request to the Cloudflare API (/accounts/${account}/workers/scripts/x) failed.`,
    'Route: https://tpg-csv-preview.someone.workers.dev',
  ].join('\n');
  for (const done of [true, false]) {
    h = harness();
    h.deps.exec = () => ({ status: 0, stdout: `${noisy}${done ? `\nWorker Version ${OLD} has been deployed to 100% of traffic.` : ''}`, stderr: noisy });
    assert.equal(await main(['rollback', '--env', 'production', '--version', OLD], h.deps), done ? 0 : 1);
    const text = h.text();
    for (const raw of ['someone@example.invalid', account, 'someone.workers.dev']) assert.equal(text.includes(raw), false, `${done}: ${raw}`);
    for (const shown of ['Author: <email>', '/accounts/<account id>/', 'Route: https://<workers.dev address>'])
      assert.ok(text.includes(shown), `${done}: ${shown}`);
  }
});

test('the workflow parses: by hand only (the preview, or production from main), after the whole gate, with the three secrets on the deploy steps only', () => {
  const text = readFileSync(join(repoRoot, '.github', 'workflows', 'deploy.yml'), 'utf8');
  const wf = parse(text);
  assert.deepEqual(Object.keys(wf.on), ['workflow_dispatch'], 'nothing deploys on a push');
  const target = wf.on.workflow_dispatch.inputs.target;
  assert.equal(target.type, 'choice');
  assert.deepEqual(target.options, ['preview', 'production']);
  assert.equal(target.default, 'preview');
  assert.deepEqual(wf.permissions, { contents: 'read' });
  assert.deepEqual(Object.keys(wf.jobs), ['deploy']);
  const job = wf.jobs.deploy;
  assert.equal(job.env, undefined, 'no secret in the job-wide environment');
  // a time limit of its own (GitHub's default is 6 hours), with room for the gate and the deploy's checks
  assert.equal(typeof job['timeout-minutes'], 'number');
  assert.ok(job['timeout-minutes'] >= 45 && job['timeout-minutes'] <= 120, String(job['timeout-minutes']));
  // and the header says how to protect production once there's a remote: GitHub Environments (not added yet)
  const header = text.split('\n').filter((l) => l.startsWith('#'));
  assert.ok(header.some((l) => /GitHub Environments/.test(l)));
  assert.equal(job.environment, undefined);
  // the secrets it names: these three, and no other
  const SECRETS = ['CLOUDFLARE_ACCOUNT_ID', 'CLOUDFLARE_API_TOKEN', 'VITE_GOOGLE_MAPS_KEY'];
  assert.deepEqual([...new Set([...text.matchAll(/\$\{\{\s*secrets\.(\w+)\s*\}\}/g)].map((m) => m[1]))].sort(), SECRETS);
  for (const s of SECRETS)
    assert.ok(
      text.split('\n').some((l) => l.startsWith('#') && l.includes(s)),
      `the header says what ${s} is`,
    );
  const steps = job.steps;
  const at = (run) => steps.findIndex((s) => s.run === run);
  const gate = at('pnpm ci:local');
  const production = at('pnpm deploy:production');
  const preview = at('pnpm deploy:preview');
  assert.ok(gate > 0 && production > gate && preview > gate);
  // the conditions as written: the secrets' check first (no condition), every later step waits for it,
  // and each deploy also for its own event; `&&`, so neither runs without the secrets or on the other event
  const check = steps.findIndex((s) => s.id === 'secrets');
  assert.equal(check, 0);
  assert.equal(steps[check].if, undefined);
  const READY = "steps.secrets.outputs.ready == 'true'";
  for (const [i, s] of steps.entries()) {
    if (i === check) continue;
    const want =
      i === production
        ? `${READY} && inputs.target == 'production' && github.ref == 'refs/heads/main'`
        : i === preview
          ? `${READY} && inputs.target == 'preview'`
          : READY;
    assert.equal(s.if, want, s.run ?? s.uses);
  }
  // every reference to the secrets context, wherever it is in the file (env, with, run, if, a key named
  // secrets): exactly the three, each as its own variable in the env of the check and the two deploys
  const refs = [];
  const walk = (node, path) => {
    if (typeof node === 'string') {
      if (/(?<![\w.-])secrets\s*[.[]/.test(node)) refs.push(`${path} = ${node}`);
    } else if (node && typeof node === 'object') {
      for (const [k, v] of Object.entries(node)) {
        if (k === 'secrets') refs.push(`${path}.secrets (a key)`);
        walk(v, `${path}.${k}`);
      }
    }
  };
  walk(wf, 'workflow');
  const expected = [check, production, preview].flatMap((i) => SECRETS.map((n) => `workflow.jobs.deploy.steps.${i}.env.${n} = \${{ secrets.${n} }}`));
  assert.deepEqual(refs.sort(), expected.sort());
  const checkout = steps.find((s) => s.uses?.startsWith('actions/checkout@'));
  assert.equal(checkout.with?.['persist-credentials'], false);
});

test('the root scripts: the four deploy commands, pinned', () => {
  const { scripts } = JSON.parse(readFileSync(join(repoRoot, 'package.json'), 'utf8'));
  assert.deepEqual(Object.fromEntries(Object.entries(scripts).filter(([k]) => k.startsWith('deploy'))), {
    'deploy:preview': 'node tooling/scripts/deploy.mjs preview',
    'deploy:production': 'node tooling/scripts/deploy.mjs production',
    'deploy:docs': 'node tooling/scripts/deploy.mjs docs',
    'deploy:rollback': 'node tooling/scripts/deploy.mjs rollback',
  });
});

const DOCS_CHECK_NAMES = DOCS_DEPLOY_CHECKS.map((c) => c.name);

test("deploy:docs: its target, its command line, and its checks (the same as the site's but the Worker guard's tests)", () => {
  assert.deepEqual(DOCS_TARGET, { site: { project: 'tpg-kit-docs', origin: 'https://tpg-kit.odder.dev' } });
  assert.deepEqual(parseArgs(['docs']), { ok: true, command: 'docs', dryRun: false });
  assert.deepEqual(parseArgs(['docs', '--dry-run']), { ok: true, command: 'docs', dryRun: true });
  assert.deepEqual(parseArgs(['docs', '--', '--dry-run']), { ok: true, command: 'docs', dryRun: true });
  for (const bad of [
    ['docs', '--env', 'production'],
    ['docs', '--dry-run', '--dry-run'],
    ['docs', 'preview'],
    ['docs', '--version', OLD],
    ['rollback', '--env', 'docs'],
  ]) {
    assert.equal(parseArgs(bad).ok, false, bad.join(' '));
  }
  assert.deepEqual(DOCS_CHECK_NAMES, ['check:format', 'check:lint', "the deploy script's tests", 'typecheck']);
});

test('deploy:docs refuses unless on main with a clean tree, a dry run too, before running anything else', async () => {
  for (const [label, repo, why] of [
    ['another branch', { branch: 'task/T-112' }, /the docs site deploys from main, and this is "task\/T-112"/],
    ['a detached HEAD', { branch: null }, /the docs site deploys from main, and HEAD is detached/],
    [
      'a changed file',
      { changes: [' M package.json'] },
      /the docs site deploys a clean tree, and 1 path has changes \(commit or remove them\):\n {4} M package\.json/,
    ],
    ['a staged change', { changes: ['M  package.json'] }, /a clean tree, and 1 path has changes/],
    [
      'an untracked file',
      { untracked: ['apps/docs/stray.md'] },
      /a clean tree, and 1 path has changes \(commit or remove them\):\n {4}\?\? apps\/docs\/stray\.md/,
    ],
  ]) {
    for (const dry of [[], ['--dry-run']]) {
      const h = harness({ repo });
      assert.equal(await main(['docs', ...dry], h.deps), 1, label);
      assert.deepEqual(
        h.steps().filter((s) => !s.startsWith('git:')),
        [],
        label,
      );
      assert.equal(h.fetches.length, 0, label);
      assert.match(h.text(), /deploy:docs refused: the docs site deploys/, label);
      assert.match(h.text(), why, label);
      assert.match(h.text(), /Nothing was deployed\./, label);
    }
  }
});

test('deploy:docs refuses a stray wrangler config, or a file git ignores in apps/docs/public, and needs no maps key', async () => {
  const stray = harness({ docsStrays: [join(DOCS_DIR, 'wrangler.toml')] });
  assert.equal(await main(['docs'], stray.deps), 1);
  assert.deepEqual(
    stray.steps().filter((s) => !s.startsWith('git:')),
    [],
  );
  assert.match(stray.text(), /apps\/docs\/wrangler\.toml is a wrangler config/);
  // the site's strays aren't the docs' concern, and the other way round
  assert.equal(await main(['docs'], harness({ strays: [join(CELLERY_DIR, 'wrangler.toml')] }).deps), 0);
  for (const dry of [[], ['--dry-run']]) {
    const h = harness({ repo: { ignored: ['apps/docs/public/.env', 'apps/docs/node_modules/x.js'] } });
    assert.equal(await main(['docs', ...dry], h.deps), 1);
    assert.deepEqual(
      h.steps().filter((s) => !s.startsWith('git:')),
      [],
    );
    assert.match(h.text(), /git ignores 1 file the upload would carry as it is \(apps\/docs\/public, apps\/docs\/src\/content\/docs go up whole\)/);
    assert.ok(h.text().includes('\n    apps/docs/public/.env'));
    assert.equal(h.text().includes('node_modules/x.js'), false);
  }
  // it asks git about apps/docs/public only, and it deploys without the maps key anywhere
  const h = harness({ env: {}, repo: { ignored: ['apps/cellery/public/.env', 'apps/docs/dist/index.html'] } });
  assert.equal(await main(['docs'], h.deps), 0, h.text());
  assert.deepEqual(h.calls.find((c) => c.step === 'git:ls-files').args, [
    'ls-files',
    '--others',
    '--ignored',
    '--exclude-standard',
    '--',
    ...DOCS_UPLOADED_AS_IS,
    ...DOCS_GENERATED.map((g) => `:(exclude)${g}`),
  ]);
  assert.deepEqual(DOCS_UPLOADED_AS_IS, ['apps/docs/public', 'apps/docs/src/content/docs']);
  assert.deepEqual(DOCS_GENERATED, ['apps/docs/src/content/docs/reference']);
  // a page git ignores in the pages' folder would be built and served: refused; the generated reference isn't
  const draft = harness({ repo: { ignored: ['apps/docs/src/content/docs/drafts.md', 'apps/docs/src/content/docs/reference/geo/index.md'] } });
  assert.equal(await main(['docs', '--dry-run'], draft.deps), 1);
  assert.ok(draft.text().includes('\n    apps/docs/src/content/docs/drafts.md'), draft.text());
  assert.equal(draft.text().includes('reference/geo/index.md'), false);
  assert.match(draft.text(), /git ignores 1 file the upload/);
  const generated = harness({ repo: { ignored: ['apps/docs/src/content/docs/reference/geo/index.md'] } });
  assert.equal(await main(['docs', '--dry-run'], generated.deps), 0, generated.text());
  // Astro copies public/ whole into dist/: the docs site doesn't name another publicDir
  assert.equal(/publicDir/.test(readFileSync(join(DOCS_DIR, 'astro.config.mjs'), 'utf8')), false);
  assert.ok(existsSync(join(DOCS_DIR, 'public')));
});

test('deploy:docs refuses when a check or the build fails, a dry run too, and runs nothing after it', async () => {
  for (const failing of [...DOCS_CHECK_NAMES, 'docs:build']) {
    for (const dry of [[], ['--dry-run']]) {
      const label = `${dry.join(' ')}: ${failing}`;
      const h = harness({ fail: [failing] });
      assert.equal(await main(['docs', ...dry], h.deps), 1, label);
      const steps = h.steps().filter((s) => !s.startsWith('git:'));
      const all = [...DOCS_CHECK_NAMES, 'docs:build'];
      assert.deepEqual(steps, all.slice(0, all.indexOf(failing) + 1), label);
      assert.equal(h.fetches.length, 0, label);
      assert.match(h.text(), /deploy:docs refused: .* failed \(its last lines are above\)/, label);
      assert.match(h.text(), /Nothing was deployed\./, label);
    }
  }
});

test('deploy:docs goes in order: the checks, the build, the live deployment, the upload, then the smoke checks and the rollback', async () => {
  const h = harness({ env: { CLOUDFLARE_API_TOKEN: 'a-token' } });
  assert.equal(await main(['docs'], h.deps), 0, h.text());
  assert.deepEqual(h.steps(), ['git:branch', 'git:status', 'git:ls-files', ...DOCS_CHECK_NAMES, 'docs:build', 'site:versions', 'site']);
  // the build is the docs', wrangler runs in apps/docs (its own wrangler, the catalog's) on the docs' project
  assert.deepEqual(h.calls.find((c) => c.step === 'docs:build').args, ['--filter', 'docs', 'build']);
  const versions = h.calls.find((c) => c.step === 'site:versions');
  assert.deepEqual(
    [versions.args, versions.cwd],
    [['pages', 'deployment', 'list', '--project-name', 'tpg-kit-docs', '--environment', 'production', '--json'], 'docs'],
  );
  const site = h.calls.find((c) => c.step === 'site');
  assert.deepEqual([site.args, site.cwd], [['pages', 'deploy', 'dist', '--project-name', 'tpg-kit-docs', '--branch', 'main'], 'docs']);
  // Cloudflare's credentials only to wrangler, the maps key to nothing
  for (const c of h.calls) assert.equal(c.cloudflare, ['site:versions', 'site'].includes(c.step), c.step);
  for (const c of h.calls) assert.equal(c.maps, undefined, c.step);
  // the smoke checks, after the upload: the home page, a reference page, the 404 page; never the Worker
  assert.deepEqual(
    h.fetches.map((f) => `${f.method} ${f.url}`),
    ['GET https://tpg-kit.odder.dev/', 'GET https://tpg-kit.odder.dev/reference/geo/', 'GET https://tpg-kit.odder.dev/no-such-page/'],
  );
  const text = h.text();
  assert.match(text, /deploy:docs done:/);
  assert.ok(text.includes('the docs: Pages tpg-kit-docs, https://beef5678.tpg-kit-docs.pages.dev, at https://tpg-kit.odder.dev'));
  assert.ok(text.includes('the checks: 3 of 3 passed'));
  assert.ok(text.includes('To roll back:\n  the docs: ') && text.includes('Rollback to this deployment') && text.includes(SITE_OLD));
  assert.equal(text.includes('deploy:rollback'), false, 'no Worker to roll back');
});

test("deploy:docs' smoke checks: the home page must be this build's, the reference page a page, the 404 a 404", async () => {
  const res = (body, status = 200, type = 'text/html; charset=utf-8') => [new Response(body, { status, headers: { 'content-type': type } }), body];
  const [home, reference, missing] = docsSmokeChecks([DOCS_ASSET, DOCS_SCRIPT]);
  assert.deepEqual(
    [home.url, reference.url, missing.url],
    ['https://tpg-kit.odder.dev/', 'https://tpg-kit.odder.dev/reference/geo/', 'https://tpg-kit.odder.dev/no-such-page/'],
  );
  assert.equal(home.check(...res(`<link href="${DOCS_ASSET}"><script src="${DOCS_SCRIPT}">`)), null);
  // every one of them: a page with this build's stylesheet but the script before isn't this build
  assert.match(
    home.check(...res(`<link href="${DOCS_ASSET}"><script src="/_astro/page.OLD.js">`)),
    /before this build's \(it doesn't load this build's \/_astro\/page\.Ij90Kl12\.js\)/,
  );
  assert.match(home.check(...res('<link href="/_astro/index.OLD.css">')), /before this build/);
  // the other pages aren't asked for the home page's assets
  assert.equal(reference.check(...res('<h1>geo</h1>')), null);
  assert.match(home.check(...res('x', 404)), /404, not 200/);
  assert.match(home.check(...res('{}', 200, 'application/json')), /not HTML/);
  assert.equal(reference.check(...res('<h1>geo</h1>')), null);
  assert.match(reference.check(...res('x', 404)), /404, not 200/);
  assert.equal(missing.check(...res('<h1>404</h1>', 404)), null);
  // a 200 for a page that isn't there: no 404 page (Pages then serves the home page for every address)
  assert.match(missing.check(...res('<h1>home</h1>', 200)), /200, not 404/);
  assert.match(missing.check(...res('nope', 404, 'text/plain')), /not HTML/);
  // the assets a built home page loads: its stylesheets and scripts under /_astro/, each once
  assert.deepEqual(docsAssets(`<link rel="stylesheet" href="${DOCS_ASSET}"><script src="/_astro/page.A1.js"></script><link href="${DOCS_ASSET}">`), [
    DOCS_ASSET,
    '/_astro/page.A1.js',
  ]);
  assert.deepEqual(docsAssets('<link href="/favicon.svg"><img src="/_astro/x.png">'), []);
  assert.deepEqual(docsAssets(undefined), []);
});

test('deploy:docs: a failure part-way stops the rest, and says how to roll back what had gone out', async () => {
  // the upload fails: no smoke checks; Pages' rollback, in case it went out
  let h = harness({ fail: ['site'] });
  assert.equal(await main(['docs'], h.deps), 1);
  assert.equal(h.fetches.length, 0);
  assert.match(h.text(), /deploy:docs stopped: the docs' deploy failed/);
  assert.ok(h.text().includes('Rollback to this deployment') && h.text().includes(SITE_OLD));
  // a smoke check fails (after its retries): the rest are still asked, then the rollback
  const ref = 'https://tpg-kit.odder.dev/reference/geo/';
  h = harness({ smokeFail: [ref] });
  assert.equal(await main(['docs'], h.deps), 1);
  assert.equal(h.fetches.filter((f) => f.url === ref).length, 6);
  assert.equal(h.fetches.filter((f) => f.url.endsWith('/no-such-page/')).length, 1);
  assert.match(h.text(), /stopped: 1 of 3 smoke checks failed \(the docs' \/reference\/geo\/\)/);
  assert.ok(h.text().includes('Rollback to this deployment'));
  // the live deployment can't be read: it goes out anyway, and the rollback names none
  h = harness({ fail: ['site:versions'] });
  assert.equal(await main(['docs'], h.deps), 0, h.text());
  assert.match(h.text(), /deployment unknown \(wrangler couldn't say\)/);
  assert.match(h.text(), /on the production deployment before this one/);
});

test('deploy:docs --dry-run walks every step, names each one, builds, and asks Cloudflare nothing', async () => {
  const h = harness({ env: { CLOUDFLARE_API_TOKEN: 'a-token' } });
  assert.equal(await main(['docs', '--', '--dry-run'], h.deps), 0, h.text());
  assert.deepEqual(h.steps(), ['git:branch', 'git:status', 'git:ls-files', ...DOCS_CHECK_NAMES, 'docs:build']);
  assert.equal(
    h.calls.some((c) => c.cloudflare),
    false,
  );
  assert.equal(h.fetches.length, 0);
  const text = h.text();
  for (const step of [
    '1. before anything',
    '2. the checks',
    '3. the build: pnpm --filter docs build',
    '4. the live deployment, to roll back to',
    '5. the docs: wrangler pages deploy dist --project-name tpg-kit-docs --branch main (in apps/docs)',
    '6. the smoke checks',
  ]) {
    assert.ok(text.includes(step), step);
  }
  assert.ok(text.includes("its home page loads 2 assets of this build's"));
  for (const url of ['https://tpg-kit.odder.dev/', 'https://tpg-kit.odder.dev/reference/geo/', 'https://tpg-kit.odder.dev/no-such-page/'])
    assert.ok(text.includes(`(dry run) would ask GET ${url}`), url);
  assert.match(text, /deploy:docs --dry-run: every step walked, nothing deployed/);
});

test("deploy:docs scrubs what it prints: Cloudflare's token and the account's name (wrangler's cache in apps/docs too)", async () => {
  const TOKEN = ['tok', 'Fake'.repeat(9), 'x1'].join('');
  const NAME = 'A Made-up Account Name';
  const cache = join(DOCS_DIR, 'node_modules', '.cache', 'wrangler', 'wrangler-account.json');
  const h = harness({ env: { CLOUDFLARE_API_TOKEN: TOKEN }, files: { [cache]: JSON.stringify({ account: { name: NAME } }) }, fail: ['site'] });
  const exec = h.deps.exec;
  h.deps.exec = (tool, args, o) => {
    const r = exec(tool, args, o);
    return r.status === 0 ? r : { ...r, stdout: `token ${TOKEN}; on ${NAME}; by someone@example.invalid`, stderr: '' };
  };
  assert.equal(await main(['docs'], h.deps), 1);
  const text = h.text();
  assert.equal(text.includes(TOKEN) || text.includes(NAME) || text.includes('someone@example.invalid'), false);
  assert.ok(text.includes('token <Cloudflare token>; on <account name>; by <email>'));
});

test("siteStrays from the docs site's folder: its own wrangler configs and redirect, and every folder above it", () => {
  const looked = [];
  assert.deepEqual(
    siteStrays({
      from: DOCS_DIR,
      exists: (p) => {
        looked.push(p);
        return p === join(DOCS_DIR, 'wrangler.json') || p === join(DOCS_DIR, '.wrangler', 'deploy', 'config.json');
      },
    }),
    [join(DOCS_DIR, 'wrangler.json'), join(DOCS_DIR, '.wrangler', 'deploy', 'config.json')],
  );
  for (let dir = DOCS_DIR; ; dir = dirname(dir)) {
    for (const n of ['wrangler.toml', 'wrangler.json', 'wrangler.jsonc']) assert.ok(looked.includes(join(dir, n)), join(dir, n));
    if (dirname(dir) === dir) break;
  }
  assert.equal(looked.includes(join(CELLERY_DIR, 'wrangler.toml')), false, "not Cellery's folder");
  assert.deepEqual(siteStrays({ from: DOCS_DIR }), [], 'none here, up to the root');
  // what a real deploy:docs asks: docsStrays, from the docs site's folder, not Cellery's
  const asked = [];
  assert.deepEqual(docsStrays({ exists: (p) => asked.push(p) && p === join(DOCS_DIR, 'wrangler.toml') }), [join(DOCS_DIR, 'wrangler.toml')]);
  assert.equal(asked[0], join(DOCS_DIR, 'wrangler.toml'));
  assert.equal(asked.includes(join(CELLERY_DIR, 'wrangler.toml')), false);
});
