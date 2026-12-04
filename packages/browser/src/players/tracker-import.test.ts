// createTrackerImporter's own behaviour (D37, D39): the pool comes from the app's spawner, its size
// from navigator.hardwareConcurrency at each import; with no spawner, maps parse on the main
// thread. players.golden.test.ts pins the import itself against the recording.
import { seasonToKML, type SeasonFile } from '@tpg-kit/board';
import { createTrackerParseHandler, type TrackerParseWorker, type TrackerRow } from '@tpg-kit/tracker';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { fetchTrackers } from './fetch-trackers';
import { createTrackerImporter } from './tracker-import';

const KML = seasonToKML({
  title: 'game-1',
  season: 1,
  rounds: [
    {
      n: 1,
      label: 'Place 1',
      target: [10, 20],
      results: [
        { p: 'player-a', rank: 1, ll: [10.5, 20.25], km: 1.5 },
        { p: 'player-b', rank: 2, ll: [-3.75, 44.5], km: 900 },
      ],
    },
  ],
} as unknown as SeasonFile);

const row = (i: number): TrackerRow => ({
  Game: 'game-1',
  Link: `https://www.google.com/maps/d/edit?mid=map-${i}`,
  Season: '1',
  'Range start': '',
  'Range end': '',
  Host: 'host-a',
  'Discord thread/post link': '',
  'Discord server': 'server-a',
});

function inThread(log: string[]): TrackerParseWorker {
  const w: TrackerParseWorker = {
    onmessage: null,
    onerror: null,
    postMessage(message) {
      log.push(`<- ${message.id}`);
      setTimeout(() => createTrackerParseHandler((reply) => setTimeout(() => w.onmessage?.({ data: structuredClone(reply) }), 0))(structuredClone(message)), 0);
    },
    terminate() {
      log.push('terminated');
    },
  };
  return w;
}

const opts = { sheetUrl: 'https://docs.google.com/spreadsheets/d/sheet-a/edit', trackers: [row(1), row(2), row(3)] };

describe('createTrackerImporter', () => {
  afterEach(() => vi.unstubAllGlobals());

  it('without a spawner, parses on the main thread with the same result and no warning', async () => {
    vi.stubGlobal('fetch', async () => new Response(KML));
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => {});
    try {
      const log: string[] = [];
      const pooled = await createTrackerImporter(() => inThread(log)).runImport(opts);
      const plain = await createTrackerImporter().runImport(opts);
      expect(plain.index).toEqual(pooled.index);
      expect({ ...plain.meta, importedAt: 0, durationMs: 0 }).toEqual({ ...pooled.meta, importedAt: 0, durationMs: 0 });
      expect(plain.meta.fetchedCount).toBe(3);
      expect(plain.index.users.map((u) => u.h)).toEqual(['player-a', 'player-b']);
      expect(log.filter((l) => l.startsWith('<-'))).toHaveLength(3);
      expect(warn).not.toHaveBeenCalled();
    } finally {
      warn.mockRestore();
    }
  });

  it('sizes the pool from navigator.hardwareConcurrency at each import, and ends it when the import ends', async () => {
    vi.stubGlobal('fetch', async () => new Response(KML));
    const log: string[] = [];
    let made = 0;
    const importer = createTrackerImporter(() => {
      made++;
      return inThread(log);
    });
    vi.stubGlobal('navigator', { hardwareConcurrency: 3 });
    await importer.runImport(opts);
    expect([made, log.filter((l) => l === 'terminated').length]).toEqual([3, 3]);
    vi.stubGlobal('navigator', { hardwareConcurrency: 12 });
    await importer.runImport(opts);
    expect([made, log.filter((l) => l === 'terminated').length]).toEqual([3 + 8, 3 + 8]);
  });
});

// The sheet and the maps are read with the fetch the import is given (the site's: the mock's
// network on a mock site), called with exactly what the global one was; without one, the global
// fetch, looked up at each call (players.golden.test.ts pins those calls against the recording).
describe('the fetch the import reads with', () => {
  afterEach(() => vi.unstubAllGlobals());

  const SHEET_CSV = 'https://docs.google.com/spreadsheets/d/sheet-a/export?format=csv';
  const BOARD = 'https://api.example.invalid/leaderboards/board-a.kml';
  const SHEET_TEXT = [
    'Game,Season,Discord server,Host,Link,Range start',
    'game-1,1,server-a,host-a,https://www.google.com/maps/d/viewer?mid=map-1,1',
    `game-2,1,server-a,host-a,${BOARD},1`,
  ].join('\n');

  function recording() {
    const calls: [string, RequestInit | undefined][] = [];
    const fetch = vi.fn(async (url: string, init?: RequestInit) => {
      calls.push([url, init]);
      return new Response(url === SHEET_CSV ? SHEET_TEXT : KML);
    });
    return { calls, fetch };
  }

  it("reads the sheet and every map with the given fetch, as the global's calls were, and the global one never", async () => {
    const global = vi.fn(async () => {
      throw new TypeError('Failed to fetch');
    });
    vi.stubGlobal('fetch', global);
    const { calls, fetch } = recording();
    const signal = new AbortController().signal;
    const headersFor = (url: string) => (url === BOARD ? { Authorization: 'Bearer token-a' } : undefined);
    const { meta, index } = await createTrackerImporter().runImport({ sheetUrl: opts.sheetUrl, fetch, headersFor, signal });
    expect(calls).toEqual([
      [SHEET_CSV, { signal }],
      ['https://www.google.com/maps/d/kml?mid=map-1&forcekml=1', { signal, headers: undefined }],
      [BOARD, { signal, headers: { Authorization: 'Bearer token-a' } }],
    ]);
    // the init's own keys
    expect(calls.map(([, init]) => Object.keys(init ?? {}))).toEqual([['signal'], ['signal', 'headers'], ['signal', 'headers']]);
    expect(global).not.toHaveBeenCalled();
    expect(meta).toMatchObject({ trackerCount: 2, fetchedCount: 2, failedCount: 0 });
    expect(index.users.map((u) => u.h)).toEqual(['player-a', 'player-b']);
  });

  it('without one, the global fetch, looked up at each call, with the same arguments', async () => {
    const first = recording();
    vi.stubGlobal('fetch', first.fetch);
    const importer = createTrackerImporter();
    await importer.runImport({ sheetUrl: opts.sheetUrl });
    const second = recording();
    vi.stubGlobal('fetch', second.fetch);
    await importer.runImport({ sheetUrl: opts.sheetUrl });
    for (const { calls } of [first, second]) {
      expect(calls.map(([url, init]) => [url, Object.keys(init ?? {})])).toEqual([
        [SHEET_CSV, ['signal']],
        ['https://www.google.com/maps/d/kml?mid=map-1&forcekml=1', ['signal', 'headers']],
        [BOARD, ['signal', 'headers']],
      ]);
    }
  });

  it('fetchTrackers takes the fetch too, the global one by default', async () => {
    const given = recording();
    vi.stubGlobal(
      'fetch',
      vi.fn(async () => new Response('Game,Link\nnone,none\n')),
    );
    expect(await fetchTrackers(opts.sheetUrl, undefined, given.fetch)).toHaveLength(2);
    expect(given.calls).toEqual([[SHEET_CSV, { signal: undefined }]]);
    expect(await fetchTrackers(opts.sheetUrl)).toEqual([{ Game: 'none', Link: 'none' }]);
  });
});
