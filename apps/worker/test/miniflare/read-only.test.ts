// The preview's read-only gate (D69, src/lib/read-only.ts; its parts on their own: ../read-only.test.ts): the Worker
// on Miniflare with READ_ONLY set, every route with every method, against a bucket seeded with the
// mock's world: every write is a 403 {"code":"read_only"} before routing, and the bucket's listing
// (keys, etags, sizes, upload times) is what it was. As the handlers land, the reads run real code,
// and the same test holds them to it.
import { createMockApi, mockR2Objects, type MockState } from '@tpg-kit/client/mock';
import { SITE } from '@tpg-kit/client/contract';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { readWorkerConfig } from '../config.test-utils';
import { buildWorker } from './build.test-utils';
import { TEST_SECRETS, worldBindings } from './contract-subject.test-utils';
import { listAll, type RunningWorker, startWorker } from './miniflare.test-utils';
import { METHODS, ROUTE_PATHS } from './routes.test-utils';

const BASE = 'https://api.example.invalid';
const WRITES = new Set(['POST', 'PUT', 'PATCH', 'DELETE']);
/** The one write the gate lets through: it stores nothing (routes/auth-refresh.ts). */
const isRefresh = (method: string, path: string) => method === 'POST' && path === '/auth/refresh';

describe('the Worker with READ_ONLY set, every route and method (Miniflare)', () => {
  let worker: RunningWorker;
  let open: RunningWorker;
  let token: string;
  let before: Awaited<ReturnType<typeof listAll>>;

  beforeAll(async () => {
    const script = await buildWorker();
    const config = readWorkerConfig('preview');
    const start = async (readOnly: string) => {
      const { control } = createMockApi({ origin: SITE, signedInAs: 'owner' });
      token = control.session()!.token;
      let state: MockState | undefined;
      control.edit((s) => {
        state = s;
      });
      return startWorker({
        script,
        compatibilityDate: config.compatibility_date!,
        compatibilityFlags: config.compatibility_flags,
        bindings: worldBindings(control, { READ_ONLY: readOnly }),
        objects: await mockR2Objects(state!, { liveKeySecret: TEST_SECRETS.LIVE_KEY_SECRET }),
        outbound: (request) => control.outbound(request),
      });
    };
    [worker, open] = await Promise.all([start(config.vars.READ_ONLY as string), start('')]);
    before = await listAll(await worker.bucket());
  });
  afterAll(async () => {
    await Promise.all([worker?.dispose(), open?.dispose()]);
  });

  const request = (method: string, path: string) =>
    new Request(`${BASE}${path}`, {
      method,
      headers: { Origin: SITE, Authorization: `Bearer ${token}`, 'Content-Type': 'application/json' },
      ...(WRITES.has(method) ? { body: JSON.stringify({ csv: 'lat,lng\n1,2\n', title: 'x', url: `${SITE}/x`, refresh_token: 'r' }) } : {}),
    });

  it('is the preview: wrangler.toml sets READ_ONLY there and nowhere else', () => {
    expect(readWorkerConfig('preview').vars.READ_ONLY).toBe('1');
    expect(readWorkerConfig('production').vars.READ_ONLY).toBeUndefined();
    expect(readWorkerConfig('local').vars.READ_ONLY).toBeUndefined();
  });

  it('refuses every write before routing, with the CORS headers, and lets the reads through', async () => {
    expect(before.length).toBeGreaterThan(40);
    const seen: string[] = [];
    for (const [route, path] of ROUTE_PATHS) {
      for (const method of METHODS) {
        const res = await worker.fetch(request(method, path));
        const body = method === 'HEAD' ? '' : await res.text();
        const refused = res.status === 403 && body === '{"code":"read_only"}';
        const what = `${method} ${path} (${route})`;
        if (WRITES.has(method) && !isRefresh(method, path)) {
          expect(refused, what).toBe(true);
          expect(res.headers.get('Access-Control-Allow-Origin'), what).toBe(SITE);
          expect(res.headers.get('Cache-Control'), what).toBe('no-store');
        } else {
          expect(refused, what).toBe(false);
        }
        seen.push(what);
      }
    }
    expect(seen).toHaveLength(ROUTE_PATHS.length * METHODS.length);
  });

  it('leaves the bucket as it was: the same keys, etags, sizes and upload times', async () => {
    expect(await listAll(await worker.bucket())).toEqual(before);
  });

  it('is what refuses them: with READ_ONLY empty, the same writes reach the router', async () => {
    for (const [method, path] of [
      ['PUT', '/csvs/me'],
      ['POST', '/s'],
      ['DELETE', '/leaderboards/spring-cup'],
      ['PATCH', '/no-such-route'],
    ] as const) {
      const res = await open.fetch(request(method, path));
      expect(`${method} ${path} ${res.status} ${await res.text()}`).not.toMatch(/ 403 \{"code":"read_only"\}$/);
    }
  });
});
