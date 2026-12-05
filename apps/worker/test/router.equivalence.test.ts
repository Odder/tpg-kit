// The Worker's entry and router against the recorded dispatch table (router-goldens.json): every
// handler a stand-in (router-markers), every case the same answer, which handler with which arguments, and
// the router's own answers (404, 405, the preflight, CORS, the 500 guard).
import { readFileSync } from 'node:fs';
import { URL } from 'node:url';
import { goldenRecorder, recording, withoutMeta } from '../../../tooling/vitest/goldens.test-utils';
import { describe, expect, it, vi } from 'vitest';
import worker from '../src/index';
import { answerOf, CASES, type WorkerEntry } from './router-cases.test-utils';
import { HANDLERS } from './router-markers.test-utils';

// Each handler module is the stand-ins (vi.mock is hoisted: the factory imports them itself).
vi.mock('../src/routes/list', () => import('./router-markers.test-utils'));
vi.mock('../src/routes/get', () => import('./router-markers.test-utils'));
vi.mock('../src/routes/upload', () => import('./router-markers.test-utils'));
vi.mock('../src/routes/patch-meta', () => import('./router-markers.test-utils'));
vi.mock('../src/routes/delete', () => import('./router-markers.test-utils'));
vi.mock('../src/routes/me', () => import('./router-markers.test-utils'));
vi.mock('../src/routes/auth-refresh', () => import('./router-markers.test-utils'));
vi.mock('../src/routes/aliases', () => import('./router-markers.test-utils'));
vi.mock('../src/routes/official', () => import('./router-markers.test-utils'));
vi.mock('../src/routes/sheets', () => import('./router-markers.test-utils'));
vi.mock('../src/leaderboard/publish', () => import('./router-markers.test-utils'));
vi.mock('../src/leaderboard/listing', () => import('./router-markers.test-utils'));
vi.mock('../src/leaderboard/get', () => import('./router-markers.test-utils'));
vi.mock('../src/leaderboard/delete', () => import('./router-markers.test-utils'));
vi.mock('../src/leaderboard/live', () => import('./router-markers.test-utils'));
vi.mock('../src/leaderboard/rename', () => import('./router-markers.test-utils'));
vi.mock('../src/seasons/get', () => import('./router-markers.test-utils'));
vi.mock('../src/short/create', () => import('./router-markers.test-utils'));
vi.mock('../src/short/resolve', () => import('./router-markers.test-utils'));
vi.mock('../src/fairdraw/create', () => import('./router-markers.test-utils'));
vi.mock('../src/fairdraw/get', () => import('./router-markers.test-utils'));
vi.mock('../src/backup/list', () => import('./router-markers.test-utils'));
vi.mock('../src/backup/get-manifest', () => import('./router-markers.test-utils'));
vi.mock('../src/backup/put-manifest', () => import('./router-markers.test-utils'));
vi.mock('../src/backup/delete', () => import('./router-markers.test-utils'));
vi.mock('../src/backup/blob', () => import('./router-markers.test-utils'));
vi.mock('../src/data/tournaments', () => import('./router-markers.test-utils'));
vi.mock('../src/data/worldcup', () => import('./router-markers.test-utils'));
vi.mock('../src/data/seasons', () => import('./router-markers.test-utils'));

type Row = Awaited<ReturnType<typeof answerOf>>;
const GOLDEN = JSON.parse(readFileSync(new URL('./__fixtures__/router-goldens.json', import.meta.url), 'utf8')) as Record<string, Row>;
const recorder = goldenRecorder(import.meta.url, './__fixtures__/router-goldens.json', { ids: CASES.map((c) => c.id) });
/** The Worker on its own: no READ_ONLY, an allow-list the cases' origins aren't on (they're localhost, or on neither). */
const ENV = { CSV_BUCKET: {}, ALLOWED_ORIGINS: 'https://site.example.invalid' };

describe('the router against the recorded dispatch table', () => {
  it.skipIf(recording())('has a row for every case, and the cases reach every handler the router calls', () => {
    expect(Object.keys(withoutMeta(GOLDEN))).toEqual(CASES.map((c) => c.id));
    const reached = new Set(
      Object.values(withoutMeta(GOLDEN))
        .map((r) => (r.body as { handler?: string })?.handler ?? r.headers['x-handler'])
        .filter(Boolean),
    );
    expect([...reached].sort()).toEqual([...HANDLERS].sort());
  });

  for (const c of CASES) {
    it(c.id, async () => {
      const got = await answerOf(worker as unknown as WorkerEntry, c, ENV);
      if (recorder.record(c.id, got)) return;
      expect(got).toEqual(GOLDEN[c.id]);
    });
  }
});
