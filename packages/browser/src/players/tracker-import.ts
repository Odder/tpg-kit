// Orchestrates a full import entirely in the browser: read the trackers sheet,
// fetch every map's KML in parallel (with retry/backoff), parse each into rows,
// then build the player index. Reports progress as each map completes so the UI
// can show a live counter. Abortable via an AbortSignal.

import { buildIndex, createTrackerParseClient, directKmlUrl, extractMid, ImportAbortedError } from '@tpg-kit/tracker';
import type { ImportMeta, ImportProgress, ImportRow, PlayerIndex, TrackerParseWorker, TrackerRow } from '@tpg-kit/tracker';
import { fetchTrackers, globalFetch, type TrackerFetch } from './fetch-trackers';

const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

const kmlUrl = (mid: string) => `https://www.google.com/maps/d/kml?mid=${mid}&forcekml=1`;

function throwIfAborted(signal?: AbortSignal) {
  if (signal?.aborted) throw new ImportAbortedError();
}

// Runs `worker` over `items` with at most `limit` in flight.
async function runPool<T>(items: T[], limit: number, worker: (item: T, index: number) => Promise<void>, signal?: AbortSignal): Promise<void> {
  let next = 0;
  async function runner() {
    while (next < items.length) {
      throwIfAborted(signal);
      const i = next++;
      await worker(items[i], i);
    }
  }
  await Promise.all(Array.from({ length: Math.min(limit, items.length) }, runner));
}

// Fetch a KML document from any URL, with retry/backoff. My Maps maps resolve
// through `kmlUrl(mid)`; a direct `.kml` link (e.g. a published leaderboard) is
// fetched as-is. Both feed the same parser.
async function fetchKmlFrom(url: string, signal?: AbortSignal, headers?: HeadersInit, fetch: TrackerFetch = globalFetch): Promise<string> {
  let lastErr: unknown;
  for (let attempt = 1; attempt <= 3; attempt++) {
    throwIfAborted(signal);
    let res: Response;
    try {
      res = await fetch(url, { signal, headers });
    } catch (err) {
      if (signal?.aborted) throw new ImportAbortedError();
      lastErr = err; // network error — retry
      await sleep(100 * attempt);
      continue;
    }
    if (res.ok) return res.text();
    // 429 / 5xx are transient; back off and retry. Other 4xx are permanent.
    if (res.status === 429 || res.status >= 500) {
      lastErr = new Error(`HTTP ${res.status}`);
      await sleep(800 * attempt);
      continue;
    }
    throw new Error(`HTTP ${res.status} for ${url}`);
  }
  throw lastErr instanceof Error ? lastErr : new Error('KML fetch failed');
}

const fetchKml = (mid: string, signal?: AbortSignal, fetch?: TrackerFetch) => fetchKmlFrom(kmlUrl(mid), signal, undefined, fetch);

export interface ImportOptions {
  sheetUrl: string;
  /** Pre-fetched (and pre-filtered) tracker rows. If omitted, the sheet at
   *  `sheetUrl` is fetched and every row is imported. */
  trackers?: TrackerRow[];
  concurrency?: number;
  /** Optional cap on the number of tracker rows (for quick test runs). */
  limit?: number;
  /**
   * Extra rows to fold into the index alongside the tracker maps — e.g. official
   * TPG API submissions. They go through the same `buildIndex`, so a player
   * present in both worlds merges into one entry. May be a promise: it's awaited
   * only right before building, so a caller can start it in parallel with the
   * tracker-map fetch below.
   */
  extraRows?: ImportRow[] | Promise<ImportRow[]>;
  /**
   * Headers for a direct `.kml` link, e.g. the sign-in a published board in a
   * Discord server needs. Called per link, so the caller decides which hosts
   * get credentials (only its own API: links come from a shared sheet).
   */
  headersFor?: (url: string) => HeadersInit | undefined;
  signal?: AbortSignal;
  /**
   * The fetch the sheet and the maps are read with, called as the global one was: the site's (on a
   * mock site, the mock's network). Default: the global fetch, looked up at each call.
   */
  fetch?: TrackerFetch;
}

export interface ImportResult {
  index: PlayerIndex;
  meta: ImportMeta;
}

/** What createTrackerImporter gives. */
export interface TrackerImporter {
  runImport(opts: ImportOptions, onProgress?: (p: ImportProgress) => void): Promise<ImportResult>;
}

/**
 * The tracker import (D37, D39). `spawnParser` makes one parse Worker, whose entry routes messages to
 * @tpg-kit/tracker's createTrackerParseHandler; an import runs one per core
 * (navigator.hardwareConcurrency, at least 2 and at most 8) and ends them when it ends. Without
 * `spawnParser`, maps parse on the main thread. The pool is the importer's, so make one importer
 * for the page.
 */
export function createTrackerImporter(spawnParser?: () => TrackerParseWorker): TrackerImporter {
  const { initParserPool, parseKmlAsync, disposeParserPool } = createTrackerParseClient(spawnParser, {
    hardwareConcurrency: () => navigator.hardwareConcurrency,
  });

  async function runImport(opts: ImportOptions, onProgress?: (p: ImportProgress) => void): Promise<ImportResult> {
    const concurrency = opts.concurrency ?? 64;
    const startedAt = performance.now();
    const report = (p: ImportProgress) => onProgress?.(p);

    initParserPool();
    try {
      let trackers = opts.trackers;
      if (!trackers) {
        report({ phase: 'trackers', total: 0, completed: 0, failed: 0, rows: 0, message: 'Reading trackers sheet…' });
        trackers = await fetchTrackers(opts.sheetUrl, opts.signal, opts.fetch);
      }
      if (opts.limit != null) trackers = trackers.slice(0, opts.limit);
      throwIfAborted(opts.signal);

      const total = trackers.length;
      const allRows: ImportRow[] = [];
      let completed = 0;
      let failed = 0;
      let guessCount = 0;
      let answerCount = 0;

      report({ phase: 'fetching', total, completed, failed, rows: 0, message: `Fetching ${total} maps…` });

      await runPool(
        trackers,
        concurrency,
        async (t) => {
          // A tracker Link is either a My Maps map (fetched via its `mid`) or a
          // direct KML endpoint like a published leaderboard's `…/{slug}.kml`. Both
          // yield KML the same parser understands; `source` is a stable id for the
          // origin (the mid, or the URL for direct links).
          const mid = extractMid(t.Link);
          const direct = mid ? null : directKmlUrl(t.Link);
          const source = mid ?? direct;
          if (!source) {
            failed++;
            console.warn('[tracker import] skipping — link is neither a My Maps map nor a .kml URL', {
              game: t.Game,
              season: t.Season,
              link: t.Link,
            });
          } else {
            try {
              const kml = mid ? await fetchKml(mid, opts.signal, opts.fetch) : await fetchKmlFrom(direct!, opts.signal, opts.headersFor?.(direct!), opts.fetch);
              const parsed = await parseKmlAsync(kml);
              for (const row of parsed) {
                if (row.type === 'guess') guessCount++;
                else answerCount++;
                allRows.push({
                  game: t.Game,
                  season: t.Season,
                  round: row.round ?? t['Range start'] ?? '',
                  type: row.type,
                  username: row.username,
                  lat: row.lat,
                  lng: row.lng,
                  distance: row.distance,
                  rank: row.rank,
                  source_mid: source,
                  discord_server: t['Discord server'] ?? '',
                  host: (t.Host ?? '').trim(),
                });
              }
            } catch (err) {
              if (err instanceof ImportAbortedError) throw err;
              failed++;
              console.warn('[tracker import] tracker failed', {
                game: t.Game,
                season: t.Season,
                source,
                error: err instanceof Error ? err.message : String(err),
              });
            }
          }
          completed++;
          report({ phase: 'fetching', total, completed, failed, rows: allRows.length });
        },
        opts.signal,
      );

      // Fold in caller-supplied rows (official API), awaiting them if still in
      // flight — they run in parallel with the tracker fetch above.
      const extra = opts.extraRows ? await opts.extraRows : [];
      for (const row of extra) {
        if (row.type === 'guess') guessCount++;
        else answerCount++;
        allRows.push(row);
      }

      report({ phase: 'building', total, completed, failed, rows: allRows.length, message: 'Building player index…' });
      const index = buildIndex(allRows);

      const meta: ImportMeta = {
        sheetUrl: opts.sheetUrl,
        importedAt: Date.now(),
        durationMs: Math.round(performance.now() - startedAt),
        trackerCount: total,
        fetchedCount: completed - failed,
        failedCount: failed,
        guessCount,
        answerCount,
        userCount: index.users.length,
        gameCount: index.games.length,
      };

      report({ phase: 'done', total, completed, failed, rows: allRows.length });
      return { index, meta };
    } finally {
      disposeParserPool();
    }
  }

  return { runImport };
}
