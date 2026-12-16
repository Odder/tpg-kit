// The service worker against its golden (sw-goldens.json): its start-up, its routing table on a URL
// list, what activate clears and where a navigation's answer comes from, and the VitePWA options. A
// production Worker build is the recorded worker exactly: the Worker's address is the site's config
// (D71), which holds the recording's address. A preview build caches its own Worker's answers instead,
// and a build without a Worker (the mock) none. Then: it never caches an answer it shouldn't.
import { readFileSync } from 'node:fs';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { goldenRecorder, recording } from '../../../../tooling/vitest/goldens.test-utils';
import { PRODUCTION_BOT_URL } from '../../src/backend';
import { SITE_META } from '../../src/site.meta';
import { pwa } from '../../vite/pwa';
import { resetVitePwa, vitePwaCalls } from './pwa-plugin.test-utils';
import { readWorker, URL_CASES, urlCaseId } from './sw-cases.test-utils';

vi.mock('workbox-precaching', () => import('./workbox.test-utils'));
vi.mock('workbox-routing', () => import('./workbox.test-utils'));
vi.mock('workbox-strategies', () => import('./workbox.test-utils'));
vi.mock('workbox-core', () => import('./workbox.test-utils'));
vi.mock('workbox-expiration', () => import('./workbox.test-utils'));
vi.mock('workbox-cacheable-response', () => import('./workbox.test-utils'));
vi.mock('vite-plugin-pwa', () => import('./pwa-plugin.test-utils'));

type Reading = Awaited<ReturnType<typeof readWorker>>;
type Row = { route: number | null; rule?: Record<string, unknown> };
const GOLDEN = JSON.parse(readFileSync(new URL('../__fixtures__/sw-goldens.json', import.meta.url), 'utf8')) as {
  worker: Reading & { routes: Record<string, Row> };
  pwa: unknown;
};

/** The production Worker build's reading and VitePWA's options, the two parts of the golden. */
const recorder = goldenRecorder(import.meta.url, '../__fixtures__/sw-goldens.json', { ids: ['worker', 'pwa'] });

/** A synthetic preview Worker, for the build that has one. */
const PREVIEW = 'https://preview-worker.example.invalid';

/** The site's worker as a build of `mode` loads it, with `workers` as the site's Worker addresses. */
async function readPort(
  mode: string,
  workers: { production: string; preview: string } = SITE_META.workers,
): Promise<Reading & { routes: Record<string, Row> }> {
  vi.resetModules();
  vi.stubEnv('MODE', mode);
  vi.doMock('../../src/site.meta', () => ({ SITE_META: { ...SITE_META, workers } }));
  try {
    return (await readWorker(() => import('../../src/sw'))) as Reading & { routes: Record<string, Row> };
  } finally {
    vi.doUnmock('../../src/site.meta');
    vi.unstubAllEnvs();
  }
}

const hostOf = (id: string) => new URL(id.split(' ')[1]).hostname;
const PRODUCTION_HOST = new URL(SITE_META.workers.production).hostname;
const WORKER_ROW = GOLDEN.worker.routes[`GET ${SITE_META.workers.production}/csvs`];

/** The recorded table with the Worker's rule on another host (or on none). */
function withWorkerOn(host: string | null): Record<string, Row> {
  return Object.fromEntries(
    Object.entries(GOLDEN.worker.routes).map(([id, row]) => {
      const h = hostOf(id);
      if (row.route === WORKER_ROW.route) return [id, h === host ? row : { route: null }];
      if (h === host && id.startsWith('GET ') && !id.endsWith('(signed in)')) return [id, WORKER_ROW];
      return [id, row];
    }),
  );
}

afterEach(() => {
  vi.unstubAllEnvs();
});

describe('src/sw.ts against the golden', () => {
  it.skipIf(recording())('has a row for every URL', () => {
    expect(Object.keys(GOLDEN.worker.routes)).toEqual(URL_CASES.map(urlCaseId));
  });

  it('a production Worker build is the recorded worker', async () => {
    const got = await readPort('production-worker');
    if (!recorder.record('worker', got)) expect(got).toEqual(GOLDEN.worker);
  });

  it.skipIf(recording())("a preview build caches its own Worker's answers, not production's (D71)", async () => {
    const preview = await readPort('preview', { production: SITE_META.workers.production, preview: PREVIEW });
    expect(preview.routes).toEqual(withWorkerOn(new URL(PREVIEW).hostname));
    expect(preview.routes[`GET ${PREVIEW}/csvs`]).toEqual(WORKER_ROW);
    expect({ ...preview, routes: null }).toEqual({ ...GOLDEN.worker, routes: null });
  });

  it.skipIf(recording())("a preview build whose Worker isn't known yet caches no Worker's answers", async () => {
    expect((await readPort('preview', { production: SITE_META.workers.production, preview: '' })).routes).toEqual(withWorkerOn(null));
  });

  it.skipIf(recording())("a build without a Worker (the mock's: the dev server, the tests, a plain build) caches no Worker's answers", async () => {
    for (const mode of ['production', 'development', 'test']) {
      const mock = await readPort(mode);
      expect(mock.routes, mode).toEqual(withWorkerOn(null));
      expect({ ...mock, routes: null }, mode).toEqual({ ...GOLDEN.worker, routes: null });
    }
  });

  it('imports Workbox, the backend modes and the site meta, and nothing else', () => {
    const text = readFileSync(new URL('../../src/sw.ts', import.meta.url), 'utf8');
    const specifiers = [...text.matchAll(/^import [^'"]*['"]([^'"]+)['"]/gm)].map((m) => m[1]);
    expect(specifiers.sort()).toEqual(
      [
        './backend',
        './site.meta',
        'workbox-cacheable-response',
        'workbox-core',
        'workbox-expiration',
        'workbox-precaching',
        'workbox-routing',
        'workbox-strategies',
      ].sort(),
    );
    expect(text).not.toMatch(/\bimport\s*\(/);
  });
});

describe('the service worker never caches an answer it should not', () => {
  it("caches the Worker's answers only for anonymous GETs to that Worker, and only 200s", async () => {
    const port = await readPort('production-worker');
    const rule = port.routes[`GET ${SITE_META.workers.production}/csvs`].rule;
    // Only what came back whole: a 404 must not shadow a CSV published again, an opaque answer can't be read.
    expect(rule).toEqual({
      strategy: 'NetworkFirst',
      cacheName: 'tpg-community-api',
      plugins: [
        { plugin: 'ExpirationPlugin', maxEntries: 100, maxAgeSeconds: 7 * 24 * 60 * 60 },
        { plugin: 'CacheableResponsePlugin', statuses: [200] },
      ],
    });
    for (const c of URL_CASES) {
      const row = port.routes[urlCaseId(c)];
      const onWorker = new URL(c.url).hostname === PRODUCTION_HOST;
      const where = urlCaseId(c);
      // Signed-in requests and writes go straight to the network, on every host.
      if (c.signedIn || (c.method ?? 'GET') !== 'GET') expect(row, where).toEqual({ route: null });
      // The Worker's URLs meet no other rule (none of them CacheFirst).
      else if (onWorker) expect(row, where).toEqual(port.routes[`GET ${SITE_META.workers.production}/csvs`]);
      // And no other host's answer meets the Worker's rule (lookalikes, subdomains, the other Worker).
      else expect(row.rule?.cacheName, where).not.toBe('tpg-community-api');
    }
  });

  it('keeps the font stylesheet only in a form it can give back, and index.html asks for it in that form', async () => {
    const port = await readPort('production-worker');
    // Chrome throws when a cross-origin isolated page's worker reads an opaque answer back: the page lost its fonts.
    expect(port.routes['GET https://fonts.googleapis.com/css2?family=Inter:wght@400;500&display=swap'].rule).toEqual({
      strategy: 'StaleWhileRevalidate',
      cacheName: 'tpg-font-css',
      plugins: [{ plugin: 'CacheableResponsePlugin', statuses: [200] }],
    });
    const html = readFileSync(new URL('../../index.html', import.meta.url), 'utf8');
    const sheets = [...html.matchAll(/<link\b[^>]*>/g)].map((m) => m[0]).filter((tag) => /rel="stylesheet"/.test(tag));
    expect(sheets.length).toBeGreaterThan(0);
    for (const tag of sheets) expect(tag).toMatch(/\scrossorigin\s/);
  });

  it("never caches the bot's or Discord's answers", async () => {
    const port = await readPort('production-worker');
    expect(port.routes[`GET ${PRODUCTION_BOT_URL}/games`]).toEqual({ route: null });
    expect(port.routes['GET https://discord.com/api/users/@me (signed in)']).toEqual({ route: null });
  });

  it('serves a navigation the precached shell, never a cached page of another URL', async () => {
    const port = await readPort('production-worker');
    // The only page it keeps is the shell, under its own name; the network answer isn't stored.
    for (const [id, nav] of Object.entries(port.navigation)) {
      const caches = (nav as { caches?: unknown[][] }).caches ?? [];
      expect(
        caches.every(([op, url]) => op === 'match' && url === '/index.html'),
        id,
      ).toBe(true);
    }
  });
});

describe('vite/pwa.ts against the recorded VitePWA options', () => {
  it('gives VitePWA the recorded options, the manifest from the site config', () => {
    resetVitePwa();
    expect(pwa()).toEqual([{ name: 'vite-plugin-pwa (stand-in)' }]);
    const calls = vitePwaCalls();
    if (calls.length === 1 && recorder.record('pwa', calls[0])) return;
    expect(calls).toEqual([GOLDEN.pwa]);
  });
});
