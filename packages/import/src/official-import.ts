/**
 * Official TPG API importer — https://travelpicsgame.com/api/v1
 *
 * Pulls the official game's data and emits rows in the tracker package's
 * `ImportRow` shape so they fold into the same `buildIndex` pass as the
 * community trackers. A player who exists in both worlds merges into one entry
 * automatically (rows are keyed by display name, the same join the tracker
 * dataset uses) — and any mis-merge is fixable in the existing alias UI.
 *
 * Bulk path (the API has no "all submissions" endpoint):
 *   /games                              → which games exist
 *   /players                            → discord_id → display name
 *   /rounds/{game}                      → every round (answer location + season)
 *   /submissions/game/{game}/round/{r}  → every player's guess that round
 *
 * Everything runs client-side; nothing is uploaded. The produced rows are handed
 * to `runImport({ extraRows })`, which persists the merged index to IndexedDB.
 */

import { ImportAbortedError, type ImportRow } from '@tpg-kit/tracker';
import type { AbortSignalLike as AbortSignal, FetchLike, FetchResponseLike } from './fetch';

/**
 * Where the official API is and how to reach it. It has no CORS headers, so the browser never hits
 * it directly: in dev the app's Vite proxies `/tpg-official/*`, in production the Worker's
 * `/official/*` passthrough adds CORS + CORP. The app passes that base.
 */
export interface OfficialApi {
  baseUrl: string;
  fetch: FetchLike;
}

// Provenance label so official points are distinguishable in the occurrence
// metadata (shows up like a Discord server).
const SERVER_LABEL = 'Official TPG API';

// ─── Raw API shapes ───

interface RawGame {
  id: number;
  name: string;
}

interface RawPlayer {
  discord_id: string;
  name: string;
  username: string | null;
}

interface RawRound {
  number: number;
  latitude: number;
  longitude: number;
  season: number;
}

interface RawSubmission {
  discord_id: string;
  latitude: number;
  longitude: number;
  round: number;
  /** Finishing place this round. 0 while a season is still ongoing/unscored. */
  place?: number;
}

export interface OfficialImportOptions {
  /** Game names to import — must match the `/games` `name` values. */
  gameNames: string[];
  concurrency?: number;
  signal?: AbortSignal;
}

export interface OfficialImportResult {
  rows: ImportRow[];
  games: number;
  rounds: number;
  guesses: number;
  failedRounds: number;
}

/** Coarse progress for the import UI — mirrors the tracker fetch counter. */
export interface OfficialProgress {
  total: number;
  completed: number;
  failed: number;
  rows: number;
}

const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

function throwIfAborted(signal?: AbortSignal) {
  if (signal?.aborted) throw new ImportAbortedError();
}

/** GET JSON with retry/backoff on transient (429/5xx/network) failures. */
async function fetchJson<T>(fetch: FetchLike, url: string, signal?: AbortSignal): Promise<T> {
  let lastErr: unknown;
  for (let attempt = 1; attempt <= 3; attempt++) {
    throwIfAborted(signal);
    let res: FetchResponseLike;
    try {
      res = await fetch(url, { signal });
    } catch (err) {
      if (signal?.aborted) throw new ImportAbortedError();
      lastErr = err;
      await sleep(150 * attempt);
      continue;
    }
    if (res.ok) return res.json() as Promise<T>;
    if (res.status === 429 || res.status >= 500) {
      lastErr = new Error(`HTTP ${res.status}`);
      await sleep(800 * attempt);
      continue;
    }
    throw new Error(`HTTP ${res.status} for ${url}`);
  }
  throw lastErr instanceof Error ? lastErr : new Error(`Request failed: ${url}`);
}

// Runs `worker` over `items` with at most `limit` in flight.
async function runPool<T>(items: T[], limit: number, worker: (item: T) => Promise<void>, signal?: AbortSignal): Promise<void> {
  let next = 0;
  async function runner() {
    while (next < items.length) {
      throwIfAborted(signal);
      await worker(items[next++]);
    }
  }
  await Promise.all(Array.from({ length: Math.min(limit, items.length) }, runner));
}

/** The list of official games (for the import filter UI). */
export async function fetchOfficialGames(api: OfficialApi, signal?: AbortSignal): Promise<{ id: number; name: string }[]> {
  const games = await fetchJson<RawGame[]>(api.fetch, `${api.baseUrl}/games`, signal);
  return games
    .filter((g) => g && typeof g.id === 'number' && g.name)
    .map((g) => ({ id: g.id, name: g.name }))
    .sort((a, b) => a.name.localeCompare(b.name));
}

/**
 * The display name to key a player's rows by. Prefers the Discord display name
 * with any trailing " | clan/flair" decoration stripped, so it lines up with
 * the clean handles the tracker dataset uses.
 */
function officialDisplayName(p: RawPlayer): string {
  const raw = (p.name ?? '').trim();
  const base = raw.replace(/\s*[|｜].*$/, '').trim();
  return base || raw || p.username || p.discord_id;
}

/**
 * Fetch the selected official games and return tracker-shaped rows (guesses +
 * round answers). Reports progress per round fetched.
 */
export async function fetchOfficialRows(
  api: OfficialApi,
  opts: OfficialImportOptions,
  onProgress?: (p: OfficialProgress) => void,
): Promise<OfficialImportResult> {
  const concurrency = opts.concurrency ?? 96;
  const wanted = new Set(opts.gameNames);

  const allGames = await fetchOfficialGames(api, opts.signal);
  const games = allGames.filter((g) => wanted.has(g.name));
  if (games.length === 0) {
    return { rows: [], games: 0, rounds: 0, guesses: 0, failedRounds: 0 };
  }

  // discord_id → display name. Best-effort: without it we fall back to the raw
  // id as the handle (still usable, just not pretty / won't merge by name).
  const playerName = new Map<string, string>();
  try {
    const players = await fetchJson<RawPlayer[]>(api.fetch, `${api.baseUrl}/players`, opts.signal);
    for (const p of players) playerName.set(p.discord_id, officialDisplayName(p));
  } catch (e) {
    console.warn('[official-import] players list failed; using ids as handles:', e);
  }

  const rows: ImportRow[] = [];

  // Fetch each game's rounds first: gives answer locations, the season per
  // round, and the full list of submission fetches to run.
  interface RoundTask {
    gameName: string;
    gameId: number;
    round: number;
    season: string;
  }
  const tasks: RoundTask[] = [];
  for (const g of games) {
    throwIfAborted(opts.signal);
    let rounds: RawRound[];
    try {
      rounds = await fetchJson<RawRound[]>(api.fetch, `${api.baseUrl}/rounds/${g.id}`, opts.signal);
    } catch (e) {
      console.warn(`[official-import] rounds for ${g.name} failed:`, e);
      continue;
    }
    for (const r of rounds) {
      const season = String(r.season ?? '');
      const round = String(r.number ?? '');
      if (Number.isFinite(r.latitude) && Number.isFinite(r.longitude)) {
        rows.push({
          game: g.name,
          season,
          round,
          type: 'answer',
          username: '',
          lat: r.latitude,
          lng: r.longitude,
          distance: '',
          rank: '',
          source_mid: `official:${g.id}`,
          discord_server: SERVER_LABEL,
        });
      }
      tasks.push({ gameName: g.name, gameId: g.id, round: r.number, season });
    }
  }

  const total = tasks.length;
  let completed = 0;
  let failedRounds = 0;
  let guesses = 0;
  const report = () => onProgress?.({ total, completed, failed: failedRounds, rows: rows.length });
  report();

  await runPool(
    tasks,
    concurrency,
    async (t) => {
      try {
        const subs = await fetchJson<RawSubmission[]>(api.fetch, `${api.baseUrl}/submissions/game/${t.gameId}/round/${t.round}`, opts.signal);
        for (const s of subs) {
          if (!Number.isFinite(s.latitude) || !Number.isFinite(s.longitude)) continue;
          rows.push({
            game: t.gameName,
            season: t.season,
            round: String(t.round),
            type: 'guess',
            username: playerName.get(s.discord_id) || s.discord_id,
            lat: s.latitude,
            lng: s.longitude,
            distance: '',
            // `place` is the official rank; 0 means the season isn't scored yet.
            rank: typeof s.place === 'number' && s.place > 0 ? String(s.place) : '',
            source_mid: `official:${t.gameId}`,
            discord_server: SERVER_LABEL,
          });
          guesses++;
        }
      } catch (err) {
        if (err instanceof ImportAbortedError) throw err;
        failedRounds++;
        console.warn(`[official-import] round ${t.gameName} #${t.round} failed:`, err);
      }
      completed++;
      report();
    },
    opts.signal,
  );

  return { rows, games: games.length, rounds: total, guesses, failedRounds };
}
