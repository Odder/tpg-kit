// The official importer, with the API's base URL and the fetch passed in as `api`, over a
// synthetic API: three games, two wanted; a round that fails twice with a 5xx and then answers; a
// round that fails for good (410); a round without a usable target; a submission from someone the
// players list doesn't know.
import { afterEach, describe, expect, it, vi } from 'vitest';
import { ImportAbortedError } from '@tpg-kit/tracker';
import type { FetchLike, FetchResponseLike } from './fetch';
import { fetchOfficialGames, fetchOfficialRows, type OfficialProgress } from './official-import';

const BASE = '/tpg-official';

function api(opts: { playersFail?: boolean } = {}) {
  const seen: string[] = [];
  let flaky = 0;
  const json = (body: unknown, status = 200): FetchResponseLike => ({
    ok: status < 400,
    status,
    headers: { get: () => null },
    text: async () => JSON.stringify(body),
    json: async () => body,
  });
  const fetch = vi.fn<FetchLike>(async (url) => {
    const path = url.slice(BASE.length);
    seen.push(path);
    if (path === '/games')
      return json([
        { id: 2, name: 'Game B' },
        { id: 1, name: 'Game A' },
        { id: 3, name: 'Game C' },
      ]);
    if (path === '/players') {
      if (opts.playersFail) return json({}, 403);
      return json([
        { discord_id: 'p1', name: 'player-a | flair', username: 'pa' },
        { discord_id: 'p2', name: '', username: 'player-b' },
      ]);
    }
    if (path === '/rounds/1')
      return json([
        { number: 1, latitude: 10, longitude: 20, season: 1 },
        { number: 2, latitude: NaN, longitude: 0, season: 1 },
      ]);
    if (path === '/rounds/2') return json([{ number: 7, latitude: -5, longitude: 5, season: 3 }]);
    if (path === '/submissions/game/1/round/1') {
      return json([
        { discord_id: 'p1', latitude: 11, longitude: 21, round: 1, place: 1 },
        { discord_id: 'p3', latitude: 12, longitude: 22, round: 1, place: 0 },
      ]);
    }
    if (path === '/submissions/game/1/round/2') {
      return flaky++ < 2 ? json({}, 503) : json([{ discord_id: 'p2', latitude: 1, longitude: 2, round: 2 }]);
    }
    return json({}, 410);
  });
  return { fetch, seen };
}

afterEach(() => {
  vi.useRealTimers();
  vi.restoreAllMocks();
});

/** Runs the import with the retry back-off on fake timers. */
async function run(a: ReturnType<typeof api>, progress: OfficialProgress[] = []) {
  vi.useFakeTimers();
  const pending = fetchOfficialRows({ baseUrl: BASE, fetch: a.fetch }, { gameNames: ['Game A', 'Game B'], concurrency: 1 }, (p) => progress.push(p));
  await vi.runAllTimersAsync();
  return pending;
}

describe('fetchOfficialRows', () => {
  it('reads the wanted games into tracker rows, in request order', async () => {
    vi.spyOn(console, 'warn').mockImplementation(() => {});
    const a = api();
    const progress: OfficialProgress[] = [];
    const res = await run(a, progress);
    const row = (o: object) => ({ distance: '', discord_server: 'Official TPG API', ...o });
    expect(res).toEqual({
      rows: [
        row({ game: 'Game A', season: '1', round: '1', type: 'answer', username: '', lat: 10, lng: 20, rank: '', source_mid: 'official:1' }),
        row({ game: 'Game B', season: '3', round: '7', type: 'answer', username: '', lat: -5, lng: 5, rank: '', source_mid: 'official:2' }),
        row({ game: 'Game A', season: '1', round: '1', type: 'guess', username: 'player-a', lat: 11, lng: 21, rank: '1', source_mid: 'official:1' }),
        row({ game: 'Game A', season: '1', round: '1', type: 'guess', username: 'p3', lat: 12, lng: 22, rank: '', source_mid: 'official:1' }),
        row({ game: 'Game A', season: '1', round: '2', type: 'guess', username: 'player-b', lat: 1, lng: 2, rank: '', source_mid: 'official:1' }),
      ],
      games: 2,
      rounds: 3,
      guesses: 3,
      failedRounds: 1,
    });
    expect(a.seen).toEqual([
      '/games',
      '/players',
      '/rounds/1',
      '/rounds/2',
      '/submissions/game/1/round/1',
      '/submissions/game/1/round/2',
      '/submissions/game/1/round/2',
      '/submissions/game/1/round/2',
      '/submissions/game/2/round/7',
    ]);
    // the signal (none here) goes to every request
    expect(a.fetch.mock.calls.every(([, init]) => init !== undefined && init.signal === undefined)).toBe(true);
    expect(progress).toEqual([
      { total: 3, completed: 0, failed: 0, rows: 2 },
      { total: 3, completed: 1, failed: 0, rows: 4 },
      { total: 3, completed: 2, failed: 0, rows: 5 },
      { total: 3, completed: 3, failed: 1, rows: 5 },
    ]);
  });

  it('falls back to the raw ids as handles when the players list fails', async () => {
    vi.spyOn(console, 'warn').mockImplementation(() => {});
    const res = await run(api({ playersFail: true }));
    expect(res.rows.filter((r) => r.type === 'guess').map((r) => r.username)).toEqual(['p1', 'p3', 'p2']);
  });

  it('wants nothing, asks for nothing more than the games', async () => {
    const a = api();
    const res = await fetchOfficialRows({ baseUrl: BASE, fetch: a.fetch }, { gameNames: ['Game Z'] });
    expect(res).toEqual({ rows: [], games: 0, rounds: 0, guesses: 0, failedRounds: 0 });
    expect(a.seen).toEqual(['/games']);
  });
});

describe('fetchOfficialGames', () => {
  it('lists the games by name', async () => {
    expect(await fetchOfficialGames({ baseUrl: BASE, fetch: api().fetch })).toEqual([
      { id: 1, name: 'Game A' },
      { id: 2, name: 'Game B' },
      { id: 3, name: 'Game C' },
    ]);
  });

  it("stops with the tracker's own ImportAbortedError when the signal is aborted", async () => {
    const a = api();
    const err = await fetchOfficialGames({ baseUrl: BASE, fetch: a.fetch }, { aborted: true }).catch((e: unknown) => e);
    expect(err).toBeInstanceOf(ImportAbortedError);
    expect(a.seen).toEqual([]);
  });
});
