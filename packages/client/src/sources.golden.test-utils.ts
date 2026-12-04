// The request-equivalence cases for what the client reads beside the community Worker's own API:
// the games (the official API and its sheets, through the Worker's passthroughs, and the community
// boards), the TPG bot, Challonge, the World Cup's CSV, and the R2 data the Worker now serves (the
// tournament snapshots, the World Cup's config, the seasons). client.golden.test.ts has the Worker's
// own calls.
//
// Three kinds of group:
// - **the same** (games.*, bot.*, tournaments.fetchTournament, worldcup.fetchData): every request
//   (URL, method, headers in order, credentials, cache, signal, body, how many arguments fetch
//   got), every Games cache call (key, TTL, hit), every storage read and write, every retry's wait,
//   every warning, the session's token asks, and the result or the error, as the recording has
//   them (sources.golden.test.ts).
// - **r2.*** (tournaments.loadSnapshot, tournaments.load, seasons.load, seasons.downloads): the
//   recording read the data from a bundle and the client reads it from the Worker, so these
//   compare the RESULTS only: for the same payload, the reference loader over a bundle holding it
//   and the client over a Worker answering with it give the same value or error. A season
//   download's `url` is compared as the file it names (the bundle's asset, or the Worker's route).
// - **m5.*** (those, and the World Cup's config): the requests to the Worker's R2 routes, pinned
//   from the client.
//
// How the recording ran: a reference implementation of these sources, in memory, TypeScript
// stripped by esbuild, with
// - `import.meta.env` set per module graph (the case's Worker, its bot, DEV false, or true for the
//   dev cases) and a fresh graph per environment;
// - the global fetch, setTimeout, Date.now, crypto.randomUUID, console.warn and localStorage being
//   this file's recorders while a case runs;
// - the Games cache answered by this file's recording cache, the auth store by the AuthScript, the
//   servers registry's serverLabel by SERVER_LABEL;
// - games' format and scoring, the Challonge registry and the World Cup's types from this
//   workspace's packages;
// - and the data that isn't in git (the World Cup's URLs, the seasons, the tournament snapshots,
//   the season files and manifests) replaced by the case's synthetic config, seasons and bundle.
//
// Everything is synthetic (D24): player-a…, the 100000000000000001 series (only 001-007),
// guild-a, cup-a, made-up URLs on example.invalid. The official sheets' ids come from the code's
// own SEASON_SHEETS, never from here.

import type { ApiClient, ApiClientOptions } from './client';
import { type AuthScript, BASES, canon, createAuthScript, digest, FIXED_NOW } from './golden.test-utils';

// ─── The environments ───

export interface SourcesEnv {
  /** The community Worker (VITE_CSV_API_URL). */
  base: string;
  /** The dev cases: the reference app's dev server, with its Vite proxies for the official API, its sheets and Challonge. */
  dev: boolean;
  /** The TPG bot (VITE_BOT_API). */
  botUrl: string;
  /** The World Cup's page and CSV (URL constants in the reference; the Worker's config here). */
  wc: { pageUrl: string; csvUrl: string };
}

export const BOT_BASES = ['https://bot.example.invalid', 'https://bot.example.invalid/'] as const;
export const WC_SOURCES = [
  { pageUrl: 'https://cup.example.invalid/', csvUrl: 'https://cup.example.invalid/schedule.csv' },
  { pageUrl: 'https://cup.example.invalid/dash/', csvUrl: 'https://cup.example.invalid/dash/Schedule%20and%20Results%20(1).csv' },
] as const;
export const ORGANISER = 'organiser-a';

/** Each Worker with its own bot and cup; then the dev server's, on the first. */
export function environments(): SourcesEnv[] {
  const prod = BASES.map((base, i) => ({ base, dev: false, botUrl: BOT_BASES[i], wc: { ...WC_SOURCES[i] } }));
  return [...prod, { ...prod[0], dev: true }];
}

// ─── Canned answers ───

export type Canned = { status: number; body: string | null; headers?: [string, string][] } | 'network' | 'abort';
const json = (status: number, body: unknown, headers: [string, string][] = []): Canned => ({
  status,
  body: JSON.stringify(body),
  headers: [['Content-Type', 'application/json'], ...headers],
});
const text = (status: number, body: string, headers: [string, string][] = []): Canned => ({ status, body, headers });
const NOT_FOUND = text(404, 'Not found');
const MALFORMED = text(200, 'not json{');

// ─── The synthetic games world ───

/** The synthetic ids (allowlisted, D18), as the official API's discord ids. */
const U = [
  '100000000000000001',
  '100000000000000002',
  '100000000000000003',
  '100000000000000004',
  '100000000000000005',
  '100000000000000006',
  '100000000000000007',
];
const DAY = 86_400_000;
const ts = (offset: number) => String(FIXED_NOW + offset);

const RAW_GAMES = [
  { id: 2, name: 'game-2', server_id: 'guild-b', pings: true },
  {
    id: 1,
    name: 'game-1',
    adm_division_name: 'State',
    leaderboard_link: 'https://sheets.example.invalid/game-1',
    server_id: 'guild-a',
    submissions_channel: 'chan-a',
  },
  { id: 3, name: '' },
  { id: '4', name: 'game-4' },
  null,
  { id: 5, name: 'game-5', leaderboard_link: null, adm_division_name: null },
];
const RAW_PLAYERS = [
  { discord_id: U[0], name: 'player-a | clan-a', username: 'player-a' },
  { discord_id: U[1], name: 'player-b', username: 'player-b' },
  { discord_id: U[2], name: '', username: 'player-c' },
  { discord_id: U[3], name: '  ', username: null },
  { discord_id: U[4], name: 'player-e (flair)', username: 'player-e' },
  { discord_id: U[5], name: 'player-f｜x', username: 'player-f' },
];
const round = (number: number, season: number, game: number, extra: Record<string, unknown>) => ({
  number,
  season,
  game,
  latitude: 48.8584 - number,
  longitude: 2.2945 + number,
  ongoing: false,
  country: null,
  start_timestamp: ts(-number * DAY),
  end_timestamp: ts(-number * DAY + 3_600_000),
  ...extra,
});
const ROUNDS: Record<number, unknown[]> = {
  1: [
    round(3, 2, 1, { country: 'FR' }),
    round(1, 1, 1, { country: 'IT', water: false }),
    round(2, 1, 1, { ongoing: true, end_timestamp: ts(-30 * DAY), water: true }),
    round(4, 2, 1, { ongoing: true, end_timestamp: null, start_timestamp: ts(-3_600_000) }),
    round(5, 5, 1, { start_timestamp: '0', end_timestamp: 'abc', closest_country: 'DE' }),
  ],
  2: [],
  3: [round(2, 1, 3, { ongoing: true, end_timestamp: ts(-DAY) }), round(1, 1, 3, { ongoing: true, end_timestamp: ts(DAY) })],
};
const sub = (id: number, game: number, roundNo: number, who: number, place: number, extra: Record<string, unknown> = {}) => ({
  id,
  game,
  round: roundNo,
  discord_id: U[who],
  place,
  latitude: 48.85 - roundNo + place / 100,
  longitude: 2.29 + roundNo,
  '5k': false,
  antipode_5k: false,
  is_tie: false,
  ...extra,
});
const SUBS: Record<string, unknown[]> = {
  '1/1': [sub(1, 1, 1, 0, 1), sub(2, 1, 1, 1, 2), sub(3, 1, 1, 2, 2, { is_tie: true }), sub(4, 1, 1, 3, 4)],
  '1/2': [sub(5, 1, 2, 0, 1, { '5k': true }), sub(6, 1, 2, 4, 2)],
  '1/3': [sub(7, 1, 3, 1, 1), sub(8, 1, 3, 0, 2), sub(9, 1, 3, 5, 3, { antipode_5k: true })],
  '1/4': [sub(10, 1, 4, 0, 1), sub(11, 1, 4, 1, 2)],
  '1/5': [sub(12, 1, 5, 2, 1)],
  '3/1': [sub(13, 3, 1, 6, 1)],
  '3/2': [sub(14, 3, 2, 5, 1), sub(15, 3, 2, 6, 2)],
};
const PENDING: Record<number, unknown[]> = {
  1: [
    { message_id: 'msg-1', latitude: 1, longitude: 2, player: U[0], approved: null, processed: false, game: 1 },
    { message_id: 'msg-2', latitude: 3, longitude: 4, player: U[1], approved: true, processed: true, game: 1 },
    { message_id: 'msg-3', latitude: 5, longitude: 6, player: U[0], approved: null, processed: false, game: 1, message: 'second go' },
    { message_id: 'msg-4', latitude: 7, longitude: 8, player: U[4], approved: false, processed: false, game: 1, timestamp: ts(-60_000) },
  ],
  3: [],
};
const USER_SUBS: Record<string, unknown[]> = {
  [U[0]]: [{ ...sub(1, 1, 1, 0, 1), season: 1 }, { ...sub(10, 1, 4, 0, 1), season: 2 }, sub(16, 3, 1, 0, 5)],
};

/** A season tab in the official sheets' format: a title row, the header, players, a footer. */
const SHEET_FULL = [
  'Season 2 Points Leaderboard,,,,,,',
  'Place,Player,Country,Total Points,1,2 🌊,3',
  '1,player-a | clan-a,FR,"30,500.5",15000,"14,500.5",1000',
  '2,player-b,DE,20000,10000,,10000',
  '2,player-e (flair),IT,20000,5000,15000,',
  ',Total,,,,,',
  '',
].join('\r\n');
const SHEET_HEADER_ONLY = 'Place,Player,Total Points,1\n';
const SHEET_NO_HEADER = 'Rank,Name,Points\n1,player-a,100\n';

type SheetIds = Record<number, Record<number, { sheetId: string; gid: string }>>;
/** The world as routes (the path after the passthrough), built on the code's own sheet ids. */
function world(sheets: SheetIds): Record<string, Canned> {
  const w: Record<string, Canned> = {
    games: json(200, RAW_GAMES),
    players: json(200, RAW_PLAYERS),
  };
  for (const [g, list] of Object.entries(ROUNDS)) w[`rounds/${g}`] = json(200, list);
  for (const [k, list] of Object.entries(SUBS)) {
    const [g, r] = k.split('/');
    w[`submissions/game/${g}/round/${r}`] = json(200, list);
  }
  for (const [g, list] of Object.entries(PENDING)) w[`pending/${g}`] = json(200, list);
  for (const [id, list] of Object.entries(USER_SUBS)) w[`submissions/user/${id}`] = json(200, list);
  const tab = (season: number, c: Canned) => {
    const s = sheets[1]?.[season];
    if (s) w[`sheet:${s.sheetId}/${s.gid}`] = c;
  };
  tab(2, text(200, SHEET_FULL));
  tab(3, text(500, 'Upstream fetch failed'));
  tab(4, text(200, SHEET_NO_HEADER));
  tab(5, text(200, SHEET_HEADER_ONLY));
  return w;
}

/** A sheet tab's route, from the code's own ids. */
const sheetRoute = (season: number) => `$sheet:${season}`;

/** The official API's answer scripts for one route: 'world' is the world's answer there. */
type Step = Canned | 'world';
const SCRIPTS: Record<string, Step[]> = {
  ok: ['world'],
  rateThenOk: [text(429, 'Too many requests'), 'world'],
  failThrice: [text(500, 'Internal error'), text(502, 'Upstream fetch failed'), text(503, 'Unavailable')],
  networkThrice: ['network', 'network', 'network'],
  networkThenOk: ['network', text(503, 'Unavailable'), 'world'],
  notFound: [NOT_FOUND],
  badRequest: [text(400, 'Bad request')],
  unauthorized: [text(401, 'Unauthorized')],
  forbidden: [text(403, 'Forbidden')],
  malformed: [MALFORMED],
  abortDuring: ['abort'],
};

// ─── The community boards ───

/** The servers registry's labels, synthetic: ALPHA by its label, an alias or a guild id. */
export const SERVER_LABEL = (labelOrId: string | null | undefined): string | undefined => {
  const key = labelOrId?.trim().toLowerCase();
  if (key === 'alpha' || key === 'alpha-cord' || key === 'guild-alpha') return 'ALPHA';
  return labelOrId?.trim() || undefined;
};
const directoryEntry = (slug: string, extra: Record<string, unknown>) => ({
  slug,
  title: slug.replace(/-/g, ' '),
  status: 'live',
  round_count: 3,
  competitor_count: 9,
  last_updated_ms: FIXED_NOW,
  ...extra,
});
const DIRECTORY = [
  directoryEntry('cup-a', { server: 'alpha-cord', accent: '#22c55e', format_label: 'Gauntlet', season: 2, featured: true }),
  directoryEntry('cup-b', { status: 'final', server: '  BETA  ', format_label: '', season: 0 }),
  directoryEntry('scandinavia-tpg', { status: 'final' }),
  directoryEntry('cup-c', { server: 'guild-alpha', season: null, featured: false }),
  directoryEntry('cup-d', { server: '' }),
];
const CACHED_BOARDS = [{ slug: 'cached-a', title: 'Cached A', format: 'Standard', accent: '#000000', server: 'ALPHA' }];
export const DIRECTORY_KEY = 'tpg_games_directory_cache';
const STORAGES: Record<string, StorageState> = {
  empty: { mode: 'ok', items: {} },
  cached: { mode: 'ok', items: { [DIRECTORY_KEY]: JSON.stringify(CACHED_BOARDS) } },
  notJson: { mode: 'ok', items: { [DIRECTORY_KEY]: 'not json{' } },
  notArray: { mode: 'ok', items: { [DIRECTORY_KEY]: '{"slug":"x"}' } },
  throws: { mode: 'throws', items: {} },
};

// ─── The bot ───

const BOT = {
  exchange: json(200, { token: 'bot-tok-1', expiresIn: 3600 }),
  exchange2: json(200, { token: 'bot-tok-2', expiresIn: 120 }),
  me: json(200, { userId: 'user-a', servers: [{ id: 'guild-a', name: 'Server A', admin: true, canHost: true, games: [{ id: 'game-a', title: 'Game A' }] }] }),
  ok: json(200, { ok: true, version: 3 }),
  notHost: json(403, { error: { code: 'not_host', message: "You don't host this game." } }),
  rateSeconds: json(429, { error: { code: 'rate_limited', message: 'Slow down a little.' } }, [['Retry-After', '7']]),
  rateDate: json(429, { error: { code: 'rate_limited', message: 'Slow down a little.' } }, [['Retry-After', new Date(FIXED_NOW + 30_000).toUTCString()]]),
  rateZero: json(429, { error: { code: 'rate_limited', message: 'Slow down a little.' } }, [['Retry-After', '0']]),
  plain500: text(500, 'Internal error', [['Retry-After', '3']]),
  noErrorField: json(400, { message: 'no error field' }),
  unauthorized: json(401, { error: { code: 'unauthorized', message: 'That session ran out.' } }),
  malformed: MALFORMED,
  network: 'network' as const,
};
const SUBMISSION = (n: number) => ({ id: `sub-${n}`, history: 'h', print: `p${n}`, messageId: `msg-${n}`, status: 'seen', entries: [], photos: [] });

// ─── Tournaments, the World Cup, the seasons ───

const TOURNAMENT = {
  slug: 'synthetic-cup-1',
  name: 'Synthetic Cup',
  season: null,
  state: 'underway',
  progress: 33,
  participants: [
    { id: 11, seed: 1, name: 'player-a' },
    { id: 12, seed: 2, name: 'player-b' },
    { id: 13, seed: 3, name: 'player-c' },
    { id: 14, seed: 4, name: 'player-d' },
  ],
  matches: [
    {
      id: 151,
      label: 'A',
      round: 1,
      sides: [
        { kind: 'player', participantId: 11 },
        { kind: 'player', participantId: 14 },
      ],
      winnerId: 11,
      scores: [1, 0],
      state: 'complete',
    },
    {
      id: 152,
      label: 'B',
      round: 1,
      sides: [
        { kind: 'player', participantId: 12 },
        { kind: 'player', participantId: 13 },
      ],
      winnerId: null,
      scores: null,
      state: 'open',
    },
    {
      id: 153,
      label: 'C',
      round: 2,
      sides: [
        { kind: 'winner', matchId: 151 },
        { kind: 'winner', matchId: 152 },
      ],
      winnerId: null,
      scores: null,
      state: 'pending',
    },
  ],
  roundTitles: { 1: 'Semifinals', 2: 'Final' },
  fetchedAt: FIXED_NOW - DAY,
};
type Side = { kind: string; participantId?: number; matchId?: number };
/** The embed page Challonge would serve for TOURNAMENT: its store as JSON in a script tag. */
function modulePage(quote: "'" | '"'): string {
  const player = (side: Side) => {
    const p = TOURNAMENT.participants.find((x) => side.kind === 'player' && x.id === side.participantId);
    return p ? { id: p.id, seed: p.seed, display_name: p.name } : null;
  };
  const byRound: Record<string, unknown[]> = {};
  for (const m of TOURNAMENT.matches as {
    id: number;
    label: string;
    round: number;
    state: string;
    sides: Side[];
    scores: number[] | null;
    winnerId: number | null;
  }[]) {
    (byRound[m.round] ??= []).push({
      identifier: m.id,
      raw_identifier: m.label,
      round: m.round,
      state: m.state,
      player1: player(m.sides[0]),
      player2: player(m.sides[1]),
      player1_prereq_identifier: m.sides[0].kind === 'winner' ? m.sides[0].matchId : null,
      player2_prereq_identifier: m.sides[1].kind === 'winner' ? m.sides[1].matchId : null,
      scores: m.scores,
      winner_id: m.winnerId,
    });
  }
  const store = {
    tournament: { state: TOURNAMENT.state, progress_meter: TOURNAMENT.progress },
    rounds: Object.entries(TOURNAMENT.roundTitles).map(([number, title]) => ({ number: Number(number), title })),
    matches_by_round: byRound,
  };
  return `<html><head><meta property="og:title" content=${quote}${TOURNAMENT.name} - Challonge${quote}></head><body><script>window._initialStoreState['TournamentStore'] = ${JSON.stringify(store)};</script></body></html>`;
}
const CHALLONGE = {
  page: text(200, modulePage("'")),
  pageDoubleQuoted: text(200, modulePage('"')),
  noStore: text(200, '<html><body>Nothing here</body></html>'),
  cutShort: text(200, '<script>window._initialStoreState[\'TournamentStore\'] = {"tournament": {'),
  noMatches: text(200, `<script>window._initialStoreState['TournamentStore'] = ${JSON.stringify({ matches_by_round: {} })};</script>`),
  notFound: NOT_FOUND,
  internal: text(500, 'Upstream fetch failed'),
  network: 'network' as const,
};
const SNAPSHOT = TOURNAMENT;
const SNAPSHOT_B = { ...TOURNAMENT, slug: 'synthetic-cup-2', name: 'Synthetic Cup 2', state: 'complete', progress: 100, roundTitles: {} };

const WC_CSV = [
  'Date,Round,Group,Player 1,Player 2,Player 1 Score,Player 2 Score',
  '6/11/2026,Group,A,player-a,player-b,1,0',
  '6/12/2026,Group,A,player-c,player-d,,',
  '6/13/2026,Group,B,player-e,player-f,0,1',
  '6/30/2026,R32,,player-a,player-f,,',
  '7/1/2026,Friendly,,player-a,player-b,1,1',
  '',
].join('\n');
const WC = {
  csv: text(200, WC_CSV),
  csvCrlfBom: text(200, `﻿${WC_CSV.replace(/\n/g, '\r\n')}`),
  headerOnly: text(200, 'Date,Round,Group,Player 1,Player 2\n'),
  badHeader: text(200, 'When,Stage\n6/11/2026,Group\n'),
  notFound: NOT_FOUND,
  internal: text(500, 'Internal error'),
  network: 'network' as const,
};

const SEASON_A = {
  id: 'synthetic-season-a',
  title: 'Synthetic Season A',
  season: 1,
  rounds: [{ n: 1, label: 'Opening', target: [48.8584, 2.2945], results: [] }],
  players: [{ name: 'player-a' }],
};
const SEASON_B = { id: 'synthetic season/b', title: 'Synthetic Season B', season: 2, rounds: [], players: [] };
const download = (name: string, rows: number | null) => ({
  name,
  title: `About ${name}`,
  about: 'What it holds.',
  rows,
  bytes: 1000 + name.length,
  columns: rows === null ? [] : [{ names: ['round', 'player'], about: 'Which round, and who.' }],
});

/** A bundle as the reference app built it, and the same files as the Worker serves them. */
export interface R2Setup {
  /** Tournament snapshots by slug ('reject': the chunk wouldn't load). */
  snapshots?: Record<string, unknown>;
  /** Season files by id. */
  seasons?: Record<string, unknown>;
  /** files.json by season id. */
  manifests?: Record<string, unknown>;
  /** The data files in the bundle, as paths under src/data/seasons/. */
  files?: string[];
}

// ─── The cases ───

export type CaseKind = 'same' | 'results' | 'contract';

export interface SourcesCase {
  group: string;
  kind: CaseKind;
  args: unknown[];
  /** Answers in order, for both (the last one repeats). */
  answers?: Canned[];
  /** Answers by route (the official API and its sheets), over the world. */
  routes?: Record<string, Step[]>;
  /** The client's own answers, after `answers` (the Worker's R2 routes). */
  newAnswers?: Canned[];
  /** The reference app's bundle for this case. */
  oldR2?: R2Setup;
  tokens?: (string | null)[];
  storage?: StorageState;
  /** A fresh impl for this case (prefetchGamesData runs once per one). */
  fresh?: boolean;
  /** Run in the dev environment too. */
  dev?: boolean;
}

interface StorageState {
  mode: 'ok' | 'throws';
  items: Record<string, string>;
}

const TOKENS = ['tok-a', 'tok-a', 'tok-a', 'tok-a'];

function cross(group: string, argLists: unknown[][], scripts: Record<string, Step[]>, route: string | null, extra: Partial<SourcesCase> = {}): SourcesCase[] {
  return argLists.flatMap((args) =>
    Object.values(scripts).map((script) => ({
      group,
      kind: 'same' as const,
      args: [...args],
      ...(route ? { routes: { [route.replace(/\$(\d+)/g, (_, k) => String(args[Number(k)]))]: script } } : {}),
      ...extra,
    })),
  );
}

export function sourcesCases(): SourcesCase[] {
  const c: SourcesCase[] = [];
  const same = (group: string, args: unknown[], extra: Partial<SourcesCase> = {}) => c.push({ group, kind: 'same', args, ...extra });

  // ─── games: the official API ───
  c.push(...cross('games.fetchGames', [[], ['$signal'], ['$aborted']], SCRIPTS, 'games', { dev: true }));
  c.push(...cross('games.fetchPlayerNames', [[], ['$signal']], SCRIPTS, 'players'));
  c.push(...cross('games.fetchRounds', [[1, '$signal'], [2], [999]], SCRIPTS, 'rounds/$0'));
  c.push(
    ...cross(
      'games.fetchRoundSubmissions',
      [
        [1, 3, false, '$signal'],
        [1, 4, true],
        [3, 1, true, '$aborted'],
      ],
      SCRIPTS,
      'submissions/game/$0/round/$1',
    ),
  );
  c.push(...cross('games.fetchUserSubmissions', [[U[0], '$signal'], ['a b/c?d']], SCRIPTS, 'submissions/user/$0'));
  c.push(...cross('games.fetchPending', [[1, '$signal'], [2]], SCRIPTS, 'pending/$0'));

  // the loaders, over the whole world, then with one route failing
  const failing: Record<string, Step[]> = {
    world: [],
    roundsDown: SCRIPTS.failThrice,
    playersDown: SCRIPTS.networkThrice,
    round3Down: SCRIPTS.failThrice,
    pendingDown: SCRIPTS.notFound,
    sheetDown: [text(500, 'Upstream fetch failed')],
    gamesDown: SCRIPTS.failThrice,
    abort: SCRIPTS.abortDuring,
  };
  const failRoute: Record<string, string> = {
    roundsDown: 'rounds/1',
    playersDown: 'players',
    round3Down: 'submissions/game/1/round/3',
    pendingDown: 'pending/1',
    sheetDown: sheetRoute(2),
    gamesDown: 'games',
    abort: 'rounds/1',
  };
  const loaders: Array<[string, unknown[][]]> = [
    ['games.loadGameSummary', [[1, '$signal'], [2], [3]]],
    [
      'games.loadSeasonStandings',
      [
        [1, 1, '$progress', '$signal'],
        [1, 2, '$progress'],
        [1, 9],
        [3, 1, '$progress'],
      ],
    ],
    [
      'games.loadStandings',
      [
        [1, 2, '$progress'],
        [1, 5, '$progress', '$signal'],
        [1, 1],
        [1, 4],
        [2, 1],
      ],
    ],
    [
      'games.loadWinner',
      [
        [1, 2],
        [1, 1, '$signal'],
        [1, 5],
        [2, 1],
      ],
    ],
    [
      'games.loadSeasonWinner',
      [
        [1, 1],
        [1, 2, '$signal'],
        [2, 1],
      ],
    ],
    [
      'games.loadRoundField',
      [
        [1, '$round:1:3'],
        [1, '$round:1:4', '$signal'],
        [3, '$round:3:1'],
      ],
    ],
    ['games.loadActiveRound', [[1, '$signal'], [2], [3]]],
    ['games.loadPlayerCount', [[1, '$signal'], [2], [3], [5]]],
    ['games.loadPlayerProfile', [[U[0], '$signal'], [U[6]]]],
    [
      'games.loadSheetSeason',
      [
        [1, 2],
        [1, 3],
        [1, 4],
        [1, 5],
        [2, 2],
        [1, 1],
      ],
    ],
    [
      'games.loadPlayerSheetResults',
      [
        [
          'player-a',
          [
            { game: 1, season: 2 },
            { game: 1, season: 2 },
            { game: 1, season: 5 },
            { game: 2, season: 1 },
          ],
        ],
        ['PLAYER-E (other flair)', [{ game: 1, season: 2 }]],
        [
          'nobody',
          [
            { game: 1, season: 2 },
            { game: 1, season: 3 },
          ],
        ],
        ['player-b', []],
      ],
    ],
  ];
  for (const [group, argLists] of loaders) {
    for (const args of argLists) {
      for (const [name, script] of Object.entries(failing)) {
        const routes = name === 'world' ? {} : { [failRoute[name]]: script };
        c.push({ group, kind: 'same', args, routes, dev: group === 'games.loadSheetSeason' && name === 'world' });
      }
    }
  }

  // prefetchGamesData: once per client, in the background
  for (const [name, script] of Object.entries(failing)) {
    c.push({ group: 'games.prefetchGamesData', kind: 'same', args: [], routes: name === 'world' ? {} : { [failRoute[name]]: script }, fresh: true });
  }

  // the community boards: the directory (signed in or out), the storage
  const directoryAnswers: Record<string, Canned> = {
    list: json(200, DIRECTORY),
    none: json(200, []),
    internal: text(500, 'Internal error'),
    unavailable: text(503, 'Discord is unavailable', [['Retry-After', '5']]),
    network: 'network',
    malformed: MALFORMED,
  };
  for (const tokens of [[null], ['tok-a']]) {
    for (const answer of Object.values(directoryAnswers)) {
      for (const storage of Object.values(STORAGES)) same('games.fetchCommunityBoards', [], { answers: [answer], tokens, storage });
    }
  }
  for (const storage of Object.values(STORAGES)) same('games.cachedCommunityBoards', [], { storage });
  for (const key of ['subs:1:4', 'games', 'sheet:x:y']) same('games.invalidateGamesCache', [key]);

  // the pure parts
  const R = (n: number, season: number, ongoing: boolean, endTs: number | null) => ({
    number: n,
    game: 1,
    target: { lat: 1, lng: 2 },
    season,
    ongoing,
    country: null,
    startTs: null,
    endTs,
    water: false,
  });
  const rounds = [R(1, 1, false, FIXED_NOW - DAY), R(4, 2, true, null), R(2, 1, true, FIXED_NOW - 1), R(3, 2, false, FIXED_NOW), R(5, 3, true, FIXED_NOW + 1)];
  for (const items of [[], [1, 2, 3, 4, 5]]) for (const limit of [1, 2, 32]) same('games.pure', ['runPool', items, limit, null]);
  same('games.pure', ['runPool', [1, 2, 3, 4, 5], 2, 3]);
  same('games.pure', ['runPool', [1, 2, 3], 2, null, '$aborted']);
  same('games.pure', ['runPool', [1, 2, 3], 1, 'abort-after-1', '$signal']);
  same('games.pure', ['seasonsOf', rounds]);
  same('games.pure', ['seasonsOf', []]);
  for (const s of [1, 2, 9]) same('games.pure', ['roundsInSeason', rounds, s]);
  for (const r of rounds) {
    same('games.pure', ['isLiveRound', r]);
    same('games.pure', ['isLiveRound', r, FIXED_NOW + 2 * DAY]);
  }
  same('games.pure', ['ongoingRound', rounds]);
  same('games.pure', ['ongoingRound', [rounds[0], rounds[3]]]);
  same('games.pure', [
    'communityBoardsByServer',
    [
      ...CACHED_BOARDS,
      { slug: 'b', title: 'B', format: 'Standard', accent: '#000000' },
      { ...CACHED_BOARDS[0], slug: 'c', server: 'BETA' },
      { ...CACHED_BOARDS[0], slug: 'd' },
    ],
  ]);
  for (const [g, s] of [
    [1, 1],
    [1, 2],
    [1, 3],
    [1, 4],
    [1, 5],
    [1, 6],
    [2, 2],
    [0, 0],
  ])
    same('games.pure', ['hasSeasonSheet', g, s]);
  same('games.pure', ['SEASON_SHEETS']);
  same('games.pure', ['GamesApiError', 'HTTP 500']);
  same('games.pure', ['discordPostUrl', 'guild-a', 'thread-a', 'msg-1']);

  // ─── the bot ───
  const ops: Array<[string, ...unknown[]]> = [['me'], ['game', 'guild-a', 'game-a'], ['season', 'guild-a', 'season-a'], ['round', 'guild a', 'round/1']];
  const callAnswers = [BOT.me, BOT.notHost, BOT.rateSeconds, BOT.rateDate, BOT.rateZero, BOT.plain500, BOT.noErrorField, BOT.malformed, BOT.network];
  for (const op of ops) {
    for (const answer of callAnswers) same('bot.reads', [[op]], { answers: [BOT.exchange, answer], tokens: TOKENS });
    same('bot.reads', [[op]], { answers: [BOT.exchange, BOT.me], tokens: [] });
  }
  // the exchange: signed out, refused, unreachable, an answer that isn't JSON
  for (const answer of [BOT.unauthorized, BOT.plain500, BOT.network, BOT.malformed, BOT.notHost])
    same('bot.session', [[['me']]], { answers: [answer, BOT.me], tokens: TOKENS });
  // a 401 on a call: one fresh exchange and one retry
  same('bot.session', [[['me']]], { answers: [BOT.exchange, BOT.unauthorized, BOT.exchange2, BOT.me], tokens: TOKENS });
  same('bot.session', [[['me']]], { answers: [BOT.exchange, BOT.unauthorized, BOT.exchange2, BOT.unauthorized], tokens: TOKENS });
  same('bot.session', [[['me']]], { answers: [BOT.exchange, BOT.unauthorized, BOT.network], tokens: TOKENS });
  same('bot.session', [[['me']]], { answers: [BOT.exchange, BOT.unauthorized, BOT.me], tokens: ['tok-a'] });
  same('bot.session', [[['action', 'guild-a', 'round.open', { roundId: 'round-a' }]]], {
    answers: [BOT.exchange, BOT.unauthorized, BOT.exchange2, BOT.ok],
    tokens: TOKENS,
  });
  // the session: kept, run out, forgotten, shared
  same('bot.session', [[['me'], ['me']]], { answers: [BOT.exchange, BOT.me, BOT.me], tokens: TOKENS });
  same('bot.session', [[['me'], ['advance', 3_540_000 - 1], ['me'], ['advance', 2], ['me']]], {
    answers: [BOT.exchange, BOT.me, BOT.me, BOT.exchange2, BOT.me],
    tokens: TOKENS,
  });
  same('bot.session', [[['me'], ['forget'], ['me']]], { answers: [BOT.exchange, BOT.me, BOT.exchange2, BOT.me], tokens: TOKENS });
  same('bot.session', [[['parallel', ['me'], ['game', 'guild-a', 'game-a']]]], { answers: [BOT.exchange, BOT.me, BOT.ok], tokens: TOKENS });
  same('bot.session', [[['parallel', ['me'], ['me']]]], { answers: [BOT.network, BOT.me], tokens: TOKENS });
  same('bot.session', [[['me'], ['advance', 120_000], ['me']]], { answers: [BOT.exchange2, BOT.me, BOT.exchange, BOT.me], tokens: TOKENS });
  // paging
  const page = (n: number, next: string | null) => json(200, { submissions: [SUBMISSION(n)], nextCursor: next });
  same('bot.submissions', [[['submissions', 'guild-a', 'round-a']]], { answers: [BOT.exchange, page(1, null)], tokens: TOKENS });
  same('bot.submissions', [[['submissions', 'guild-a', 'round-a']]], {
    answers: [BOT.exchange, page(1, 'c/1 2&x'), page(2, 'c2'), page(3, '')],
    tokens: TOKENS,
  });
  same('bot.submissions', [[['submissions', 'guild-a', 'round-a']]], {
    answers: [BOT.exchange, ...Array.from({ length: 51 }, (_, i) => page(i + 1, `n${i + 1}`))],
    tokens: TOKENS,
  });
  same('bot.submissions', [[['submissions', 'guild-a', 'round-a']]], { answers: [BOT.exchange, page(1, 'c1'), BOT.notHost], tokens: TOKENS });
  same('bot.submissions', [[['submissions', 'guild-a', 'round-a']]], {
    answers: [BOT.exchange, json(200, { submissions: [], nextCursor: null })],
    tokens: TOKENS,
  });
  // photos
  for (const variant of ['thumb', 'full']) {
    same('bot.photo', [[['photo', 'guild-a', 'photo-a', variant]]], {
      answers: [BOT.exchange, text(200, 'jpeg-bytes', [['Content-Type', 'image/jpeg']])],
      tokens: TOKENS,
    });
    same('bot.photo', [[['photo', 'guild-a', 'photo-a', variant]]], {
      answers: [BOT.exchange, json(404, { error: { code: 'gone', message: 'That photo is no longer kept.' } })],
      tokens: TOKENS,
    });
  }
  // what the bot would post
  for (const ask of [
    {},
    { title: 'Round 1', lastsMs: 3_600_000, lat: 0, lon: -1.5 },
    { title: '' },
    { title: undefined, lat: 48.85 },
    { lon: 2.29, title: 'a&b=c d' },
  ]) {
    same('bot.roundPosts', [[['roundPosts', 'guild-a', 'game-a', ask]]], {
      answers: [BOT.exchange, json(200, { start: { on: true, text: 'go' }, end: { on: false, text: 'stop' } })],
      tokens: TOKENS,
    });
  }
  // keys and actions
  const writes: Array<[string, ...unknown[]]> = [
    ['createGameKey', 'guild-a', 'game-a', { scopes: ['read', 'act'], days: 30 }],
    ['gameKeys', 'guild-a', 'game-a'],
    ['revokeKey', 'guild-a', 'key-a'],
    ['action', 'guild-a', 'round.open', { roundId: 'round-a', posts: true }],
    ['action', 'guild-a', 'season.create', {}],
  ];
  const writeAnswers = [
    json(200, { id: 'key-a', key: 'secret-key-a', prefix: 'tpg_a', scopes: ['read'], expiresAt: '2030-04-13T12:00:00Z' }),
    json(200, { keys: [{ id: 'key-a', expires_at: '2030-04-13T12:00:00Z', revoked_at: null }] }),
    json(200, {}),
    BOT.notHost,
  ];
  for (const op of writes) for (const answer of writeAnswers) same('bot.writes', [[op]], { answers: [BOT.exchange, answer], tokens: TOKENS });
  same(
    'bot.writes',
    [
      [
        ['action', 'guild-a', 'a', { n: 1 }],
        ['action', 'guild-a', 'b', { n: 2 }],
      ],
    ],
    { answers: [BOT.exchange, BOT.ok, BOT.ok], tokens: TOKENS },
  );
  // its links
  for (const args of [
    ['guild-a', 'round-a'],
    ['guild-a', 'round-a', 'sub-1'],
    ['guild-a', 'round-a', ''],
  ])
    same('bot.urls', [[['siteUrl', ...args]]]);

  // ─── Challonge ───
  for (const slug of ['synthetic-cup-1', 'a b/c?d']) {
    for (const answer of Object.values(CHALLONGE))
      c.push({ group: 'tournaments.fetchTournament', kind: 'same', args: [slug], answers: [answer], dev: slug === 'synthetic-cup-1' });
  }

  // ─── the World Cup's CSV, given where it is ───
  for (const answer of Object.values(WC)) same('worldcup.fetchData', [], { answers: [answer] });

  // ─── R2: the same payload, from the bundle then and the Worker now ───
  const snap = (slug: string, old: unknown, answer: Canned) => ({ oldR2: { snapshots: old === undefined ? {} : { [slug]: old } }, newAnswers: [answer] });
  const snapshotPairs = (slug: string, payload: unknown) => [
    snap(slug, payload, json(200, payload)),
    snap(slug, undefined, NOT_FOUND),
    snap(slug, undefined, text(403, 'Forbidden')),
    snap(slug, 'reject', text(500, 'Internal error')),
    snap(slug, 'reject', 'network'),
    snap(slug, 'reject', MALFORMED),
    snap(slug, 'reject', json(200, null)),
  ];
  for (const [slug, payload] of [
    ['synthetic-cup-1', SNAPSHOT],
    ['synthetic cup/2', SNAPSHOT_B],
  ] as const) {
    for (const pair of snapshotPairs(slug, payload)) c.push({ group: 'tournaments.loadSnapshot', kind: 'results', args: [slug], ...pair });
    for (const live of [CHALLONGE.page, CHALLONGE.internal, CHALLONGE.network, CHALLONGE.noStore]) {
      for (const pair of snapshotPairs(slug, payload)) c.push({ group: 'tournaments.load', kind: 'results', args: [slug], answers: [live], ...pair });
    }
  }

  const seasons = (id: string, old: unknown, answer: Canned) => ({ oldR2: { seasons: old === undefined ? {} : { [id]: old } }, newAnswers: [answer] });
  for (const [id, payload] of [
    ['synthetic-season-a', SEASON_A],
    ['synthetic season/b', SEASON_B],
  ] as const) {
    c.push({ group: 'seasons.load', kind: 'results', args: [id], ...seasons(id, payload, json(200, payload)) });
    c.push({ group: 'seasons.load', kind: 'results', args: [id], ...seasons(id, undefined, NOT_FOUND) });
    for (const answer of [text(500, 'Internal error'), text(503, 'Unavailable'), 'network' as const, MALFORMED, text(403, 'Forbidden')]) {
      c.push({ group: 'seasons.load', kind: 'contract', args: [id], newAnswers: [answer] });
    }
  }

  const ID = 'synthetic-season-a';
  const full = [
    download('rounds.csv', 13),
    download('players.csv', 16),
    download('round results.csv', 208),
    download('README.md', null),
    download(`${ID}.json`, null),
  ];
  const odd = [...full, download('notes.txt', null), download('sub/x.csv', 2), download('files.json', null), download('other-season.json', null)];
  const bundle = (files: unknown[], present = files) => ({
    oldR2: {
      manifests: { [ID]: { files } },
      files: (present as { name: string }[]).map((f) => (f.name.endsWith('.json') && !f.name.includes('/') ? `${f.name}` : `${ID}/${f.name}`)),
    },
  });
  c.push({ group: 'seasons.downloads', kind: 'results', args: [ID], ...bundle(full), newAnswers: [json(200, { files: full })] });
  c.push({ group: 'seasons.downloads', kind: 'results', args: [ID], ...bundle(odd, full), newAnswers: [json(200, { files: odd })] });
  c.push({ group: 'seasons.downloads', kind: 'results', args: [ID], ...bundle([]), newAnswers: [json(200, { files: [] })] });
  c.push({ group: 'seasons.downloads', kind: 'results', args: ['synthetic-season-z'], oldR2: {}, newAnswers: [NOT_FOUND] });
  for (const answer of [text(500, 'Internal error'), 'network' as const, MALFORMED, text(403, 'Forbidden')]) {
    c.push({ group: 'seasons.downloads', kind: 'contract', args: [ID], newAnswers: [answer] });
  }
  for (const id of [ID, 'synthetic season/b']) c.push({ group: 'seasons.kmlUrl', kind: 'contract', args: [id] });

  // ─── the World Cup's config ───
  const configs: Canned[] = [
    json(200, { pageUrl: WC_SOURCES[0].pageUrl, csvUrl: WC_SOURCES[0].csvUrl, organiser: ORGANISER }),
    json(200, { pageUrl: WC_SOURCES[1].pageUrl, csvUrl: WC_SOURCES[1].csvUrl }),
    json(200, { pageUrl: WC_SOURCES[0].pageUrl, csvUrl: WC_SOURCES[0].csvUrl, organiser: 7, extra: true }),
    json(200, { pageUrl: WC_SOURCES[0].pageUrl, organiser: ORGANISER }),
    json(200, null),
    MALFORMED,
    NOT_FOUND,
    text(500, 'Internal error'),
    'network',
  ];
  for (const answer of configs) c.push({ group: 'worldcup.fetchConfig', kind: 'contract', args: [], newAnswers: [answer] });
  c.push({ group: 'worldcup.configThenData', kind: 'contract', args: [], newAnswers: [configs[0], WC.csv] });

  return c;
}

// ─── The surface under test, in the reference modules' shape ───

type Fn = (...args: never[]) => unknown;
export interface SourcesImpl {
  games: Record<string, Fn>;
  pure: {
    runPool: (items: unknown[], limit: number, worker: (item: unknown, index: number) => Promise<void>, signal?: AbortSignal) => Promise<void>;
    seasonsOf: Fn;
    roundsInSeason: Fn;
    isLiveRound: Fn;
    ongoingRound: Fn;
    communityBoardsByServer: Fn;
    hasSeasonSheet: Fn;
    SEASON_SHEETS: SheetIds;
    GamesApiError: new (message: string) => Error;
    discordPostUrl: Fn;
  };
  bot: { api: Record<string, Fn>; siteUrl: Fn; forgetSession: () => void };
  tournaments: { fetchTournament: Fn; loadSnapshot: Fn; load: Fn };
  worldcup: { fetchData: () => Promise<unknown>; fetchConfig?: () => Promise<unknown>; configThenData?: () => Promise<unknown> };
  seasons: { load: Fn; downloads: Fn; kmlUrl?: Fn };
  errors: Record<string, new (...args: never[]) => Error>;
  /** The reference app's bundle, for the reference modules (the client has none). */
  setBundle?(r2: R2Setup): void;
}

// ─── The recorders ───

/** The Games cache's TTLs as the recorder hands them out: which one a read asked for. */
export const CACHE_TTL = { long: 11, permanent: 22, live: 33 } as const;

export interface SourcesRecorder {
  fetch: (...args: [string, RequestInit?]) => Promise<Response>;
  cache: {
    cached<T>(key: string, ttlMs: number, loader: () => Promise<T>): Promise<T>;
    invalidate(key: string): void;
    TTL: typeof CACHE_TTL;
  };
  storage: { getItem(key: string): string | null; setItem(key: string, value: string): void };
  log: string[];
}

interface CaseState {
  sequence: Canned[];
  routes: Record<string, Step[]>;
  world: Record<string, Canned>;
  storage: StorageState;
  values: Map<string, unknown>;
  inflight: Map<string, Promise<unknown>>;
  controller: AbortController;
}

function routeOf(url: string): string {
  for (const p of ['/tpg-official/', '/official/']) {
    const i = url.indexOf(p);
    if (i >= 0) return url.slice(i + p.length);
  }
  for (const p of ['/tpg-sheets/', '/sheets/']) {
    const i = url.indexOf(p);
    if (i >= 0) return `sheet:${url.slice(i + p.length)}`;
  }
  return url;
}

export function createSourcesRecorder(): SourcesRecorder & { state: CaseState } {
  const state: CaseState = {
    sequence: [],
    routes: {},
    world: {},
    storage: { mode: 'ok', items: {} },
    values: new Map(),
    inflight: new Map(),
    controller: new AbortController(),
  };
  const rec: SourcesRecorder & { state: CaseState } = {
    state,
    log: [],
    fetch: async (...args) => {
      rec.log.push(`fetch(${args.length}) ${canon(args[0])} ${canon(args[1])}`);
      let next: Canned;
      const route = routeOf(args[0]);
      const script = state.routes[route];
      if (script) {
        const step = script.length > 1 ? script.shift()! : script[0];
        next = step === 'world' ? (state.world[route] ?? NOT_FOUND) : step;
      } else if (state.world[route]) {
        next = state.world[route];
      } else {
        next = state.sequence.length > 1 ? state.sequence.shift()! : (state.sequence[0] ?? NOT_FOUND);
      }
      if (next === 'network') throw new TypeError('fetch failed');
      if (next === 'abort') {
        state.controller.abort();
        throw new DOMException('This operation was aborted', 'AbortError');
      }
      return new Response(next.body, { status: next.status, headers: next.headers });
    },
    cache: {
      TTL: CACHE_TTL,
      cached<T>(key: string, ttlMs: number, loader: () => Promise<T>): Promise<T> {
        if (state.values.has(key)) {
          rec.log.push(`cached(${canon(key)}, ${ttlMs}) hit`);
          return Promise.resolve(state.values.get(key) as T);
        }
        const pending = state.inflight.get(key) as Promise<T> | undefined;
        if (pending) {
          rec.log.push(`cached(${canon(key)}, ${ttlMs}) joined`);
          return pending;
        }
        rec.log.push(`cached(${canon(key)}, ${ttlMs}) miss`);
        const run = (async () => {
          const value = await loader();
          state.values.set(key, value);
          return value;
        })().finally(() => state.inflight.delete(key));
        state.inflight.set(key, run);
        return run;
      },
      invalidate(key: string) {
        rec.log.push(`invalidate(${canon(key)})`);
        state.values.delete(key);
        state.inflight.delete(key);
      },
    },
    storage: {
      getItem(key) {
        rec.log.push(`getItem(${canon(key)})`);
        if (state.storage.mode === 'throws') throw new Error('storage is blocked');
        return key in state.storage.items ? state.storage.items[key] : null;
      },
      setItem(key, value) {
        rec.log.push(`setItem(${canon(key)}, ${canon(value)})`);
        if (state.storage.mode === 'throws') throw new Error('storage is blocked');
        state.storage.items[key] = String(value);
      },
    },
  };
  return rec;
}

// ─── Running them ───

function failureOf(e: unknown, impl: SourcesImpl): string {
  const err = e as Error & Record<string, unknown>;
  const classes = [
    ...Object.entries(impl.errors)
      .filter(([, cls]) => e instanceof cls)
      .map(([n]) => n),
    ...(typeof DOMException !== 'undefined' && e instanceof DOMException ? ['DOMException'] : []),
    ...(e instanceof SyntaxError ? ['SyntaxError'] : []),
    ...(e instanceof TypeError ? ['TypeError'] : []),
    ...(e instanceof Error ? ['Error'] : []),
  ];
  return `threw ${canon({ classes, name: err?.name, message: err?.message, status: err?.status, code: err?.code, retryAfterSeconds: err?.retryAfterSeconds })}`;
}

async function settled(value: unknown): Promise<unknown> {
  if (typeof Blob !== 'undefined' && value instanceof Blob) return { blob: await value.text(), type: value.type, size: value.size };
  return value;
}

/** A season download's url as the file it names: the bundle's asset or the Worker's route. */
function asFile(url: string, base: string): string {
  if (url.startsWith('asset:/src/data/seasons/')) return `file:${url.slice('asset:/src/data/seasons/'.length)}`;
  const api = `${base.replace(/\/$/, '')}/seasons/`;
  if (url.startsWith(api)) {
    const rest = url.slice(api.length);
    const inFolder = rest.match(/^([^/]+)\/files\/([^/]+)$/);
    if (inFolder) return `file:${decodeURIComponent(inFolder[1])}/${decodeURIComponent(inFolder[2])}`;
    const root = rest.match(/^([^/]+\.json)$/);
    if (root) return `file:${decodeURIComponent(root[1])}`;
  }
  return `other:${url}`;
}

const tick = () => new Promise<void>((r) => setImmediate(r));

/** Wait for background work (prefetchGamesData) to finish: the log stops growing. */
async function settle(log: () => string[]): Promise<void> {
  let quiet = 0;
  let last = -1;
  for (let i = 0; i < 20_000 && quiet < 50; i++) {
    await tick();
    const n = log().length;
    quiet = n === last ? quiet + 1 : 0;
    last = n;
  }
}

function derivedRound(spec: string) {
  const [, g, n] = spec.split(':').map(Number);
  const raw = (ROUNDS[g] as Record<string, unknown>[]).find((r) => r.number === n)!;
  const t = (v: unknown) => (v && Number(v) > 0 ? Number(v) : null);
  return {
    number: raw.number,
    game: raw.game,
    target: { lat: raw.latitude, lng: raw.longitude },
    season: raw.season,
    ongoing: !!raw.ongoing,
    country: raw.country ?? null,
    startTs: t(raw.start_timestamp),
    endTs: t(raw.end_timestamp),
    water: !!raw.water,
  };
}

interface Ctx {
  rec: SourcesRecorder;
  /** The case's AbortController: `$signal` is its signal; an `abort` answer aborts it. */
  controller: AbortController;
  signal: AbortSignal;
  clock: { now: number };
}

async function invoke(impl: SourcesImpl, c: SourcesCase, ctx: Ctx): Promise<unknown> {
  const { rec } = ctx;
  const sub = (a: unknown): unknown => {
    if (a === '$signal') return ctx.signal;
    if (a === '$aborted') {
      const ctl = new AbortController();
      ctl.abort();
      return ctl.signal;
    }
    if (a === '$progress') return (p: unknown) => rec.log.push(`progress ${canon(p)}`);
    if (typeof a === 'string' && a.startsWith('$round:')) return derivedRound(a);
    return a;
  };
  const args = c.args.map(sub) as never[];
  const [ns, name] = c.group.split('.');

  if (ns === 'games' && name === 'pure') {
    const [fn, ...rest] = c.args as [string, ...unknown[]];
    const P = impl.pure;
    if (fn === 'runPool') {
      // failOn: the item the worker throws on, or 'abort-after-1' (the case's signal is aborted
      // once the first item is done)
      const [items, limit, failOn, signal] = rest as [unknown[], number, unknown, unknown];
      return P.runPool(
        items,
        limit,
        async (item, index) => {
          rec.log.push(`work(${canon(item)}, ${index})`);
          await Promise.resolve();
          if (failOn === 'abort-after-1') ctx.controller.abort();
          if (item === failOn) throw new Error(`worker failed on ${String(item)}`);
        },
        sub(signal) as AbortSignal | undefined,
      );
    }
    if (fn === 'SEASON_SHEETS') return P.SEASON_SHEETS;
    if (fn === 'GamesApiError') {
      const e = new P.GamesApiError(rest[0] as string);
      return { name: e.name, message: e.message, isError: e instanceof Error, isGamesError: e instanceof P.GamesApiError, stack: typeof e.stack };
    }
    return (P[fn as 'seasonsOf'] as (...a: unknown[]) => unknown)(...rest);
  }
  if (ns === 'games') {
    if (name === 'prefetchGamesData') {
      const p = impl.games.prefetchGamesData as () => unknown;
      const first = p();
      const second = p();
      await settle(() => rec.log);
      return [first, second];
    }
    return (impl.games[name] as (...a: never[]) => unknown)(...args);
  }
  if (ns === 'bot') {
    const [steps] = c.args as [unknown[][]];
    const run = async (step: unknown[]): Promise<string> => {
      const [op, ...rest] = step as [string, ...unknown[]];
      if (op === 'advance') {
        ctx.clock.now += rest[0] as number;
        return `advanced ${String(rest[0])}`;
      }
      if (op === 'forget') return `forgot ${canon(impl.bot.forgetSession())}`;
      if (op === 'parallel') return canon(await Promise.all((rest as unknown[][]).map(run)));
      if (op === 'siteUrl') return `ok ${canon((impl.bot.siteUrl as (...a: unknown[]) => unknown)(...rest))}`;
      try {
        return `ok ${canon(await settled(await (impl.bot.api[op] as (...a: unknown[]) => Promise<unknown>)(...rest)))}`;
      } catch (e) {
        return failureOf(e, impl);
      }
    };
    const out: string[] = [];
    for (const step of steps) out.push(await run(step));
    return out;
  }
  if (ns === 'tournaments') return (impl.tournaments[name as 'load'] as (...a: never[]) => unknown)(...args);
  if (ns === 'worldcup') {
    if (name === 'fetchData') return impl.worldcup.fetchData();
    if (name === 'fetchConfig') return impl.worldcup.fetchConfig!();
    return impl.worldcup.configThenData!();
  }
  if (ns === 'seasons') return (impl.seasons[name as 'load'] as (...a: never[]) => unknown)(...args);
  throw new Error(`no such group: ${c.group}`);
}

export type MakeSourcesImpl = (env: SourcesEnv, rec: SourcesRecorder, auth: AuthScript) => Promise<SourcesImpl>;

/**
 * Run the cases one side can run ('old', the reference modules: the same and results kinds; 'new',
 * the client: all three) in each environment, and give each group's lines: `group` for the same
 * kind, `r2.group` (results only) and `m5.group` (the whole line, the client only) for the others.
 */
export async function runSources(side: 'old' | 'new', makeImpl: MakeSourcesImpl, cases = sourcesCases()): Promise<Map<string, string[]>> {
  const out = new Map<string, string[]>();
  const push = (group: string, line: string) => {
    if (!out.has(group)) out.set(group, []);
    out.get(group)!.push(line);
  };
  const rec = createSourcesRecorder();
  const auth = createAuthScript(() => rec.log);
  const g = globalThis as Record<string, unknown>;
  const real = {
    now: Date.now,
    setTimeout: g.setTimeout,
    warn: console.warn,
    randomUUID: Object.getOwnPropertyDescriptor(globalThis.crypto, 'randomUUID'),
    localStorage: Object.getOwnPropertyDescriptor(globalThis, 'localStorage'),
  };
  Object.defineProperty(globalThis, 'localStorage', { value: rec.storage, configurable: true, writable: true });
  try {
    for (const env of environments()) {
      const tag = `${env.base}${env.dev ? ' (dev)' : ''}`;
      let shared: SourcesImpl | null = null;
      for (const c of cases) {
        if (env.dev && !c.dev) continue;
        if (side === 'old' && c.kind === 'contract') continue;
        rec.log = [];
        const state = rec.state;
        state.values = new Map();
        state.inflight = new Map();
        state.controller = new AbortController();
        state.routes = Object.fromEntries(Object.entries(c.routes ?? {}).map(([k, v]) => [k, [...v]]));
        state.sequence = [...(c.answers ?? []), ...(side === 'new' ? (c.newAnswers ?? []) : [])];
        state.storage = c.storage ? { mode: c.storage.mode, items: { ...c.storage.items } } : { mode: 'ok', items: {} };
        auth.set(c.tokens ?? [], []);
        const impl: SourcesImpl = c.fresh || !shared ? await makeImpl(env, rec, auth) : shared;
        if (!c.fresh) shared = impl;
        state.world = world(impl.pure.SEASON_SHEETS);
        // a sheet route named by season ($sheet:N) → the code's own ids
        for (const [k, v] of Object.entries(state.routes)) {
          const m = k.match(/^\$sheet:(\d+)$/);
          if (m) {
            const s = impl.pure.SEASON_SHEETS[1][Number(m[1])];
            delete state.routes[k];
            state.routes[`sheet:${s.sheetId}/${s.gid}`] = v;
          }
        }
        if (side === 'old') impl.setBundle?.(c.oldR2 ?? {});
        impl.bot.forgetSession();
        const clock = { now: FIXED_NOW };
        let uuid = 0;
        Date.now = () => clock.now;
        g.setTimeout = (fn: () => void, ms?: number) => {
          rec.log.push(`wait(${String(ms)})`);
          queueMicrotask(fn);
          return 0;
        };
        console.warn = (...a: unknown[]) => rec.log.push(`warn ${a.map((x) => (x instanceof Error ? `${x.name}: ${x.message}` : canon(x))).join(' ')}`);
        Object.defineProperty(globalThis.crypto, 'randomUUID', { value: () => `uuid-${++uuid}`, configurable: true, writable: true });
        let result: string;
        let value: unknown;
        try {
          value = await settled(await invoke(impl, c, { rec, controller: state.controller, signal: state.controller.signal, clock }));
          result = `ok ${canon(value)}`;
        } catch (e) {
          result = failureOf(e, impl);
        } finally {
          Date.now = real.now;
          g.setTimeout = real.setTimeout;
          console.warn = real.warn;
          if (real.randomUUID) Object.defineProperty(globalThis.crypto, 'randomUUID', real.randomUUID);
          else delete (globalThis.crypto as unknown as Record<string, unknown>).randomUUID;
        }
        const args = canon(c.args);
        const line = `${tag} ${args} | ${rec.log.join(' ; ')} | ${result}`;
        if (c.kind === 'same') push(c.group, line);
        else {
          if (c.kind === 'results') {
            const comparable =
              c.group === 'seasons.downloads' && Array.isArray(value)
                ? `ok ${canon((value as { url: string }[]).map((d) => ({ ...d, url: asFile(d.url, env.base) })))}`
                : result;
            push(`r2.${c.group}`, `${tag} ${args} | ${comparable}`);
          }
          if (side === 'new') push(`m5.${c.group}`, line);
        }
      }
    }
  } finally {
    Date.now = real.now;
    g.setTimeout = real.setTimeout;
    console.warn = real.warn;
    if (real.localStorage) Object.defineProperty(globalThis, 'localStorage', real.localStorage);
    else delete g.localStorage;
  }
  return out;
}

/** Each group's case count and digest. */
export async function sourcesDigests(side: 'old' | 'new', makeImpl: MakeSourcesImpl): Promise<Record<string, [number, string]>> {
  const groups = await runSources(side, makeImpl);
  return Object.fromEntries([...groups].map(([k, lines]) => [k, [lines.length, digest(lines.join('\n'))]]));
}

// ─── The new client in that shape ───

/** What the site passes in for an environment: the recorders, and the dev server's passthroughs. */
export function clientOptions(env: SourcesEnv, rec: SourcesRecorder, auth: AuthScript): ApiClientOptions {
  return {
    baseUrl: env.base,
    fetch: rec.fetch,
    getToken: () => auth.getToken(),
    refresh: (t) => auth.refresh(t),
    botUrl: env.botUrl,
    gamesCache: rec.cache,
    storage: rec.storage,
    serverLabel: SERVER_LABEL,
    ...(env.dev ? { officialBase: '/tpg-official', sheetsBase: '/tpg-sheets', challongeBase: '/tpg-challonge' } : {}),
  };
}

/** The new client as a SourcesImpl, with the package's pure parts and error classes. */
export function sourcesImplFromClient(api: ApiClient, env: SourcesEnv, pkg: Pick<SourcesImpl, 'pure' | 'errors'>): SourcesImpl {
  return {
    games: api.games as unknown as SourcesImpl['games'],
    pure: pkg.pure,
    bot: { api: api.bot as unknown as SourcesImpl['bot']['api'], siteUrl: api.bot.siteUrl as Fn, forgetSession: () => api.bot.forgetSession() },
    tournaments: api.tournaments as unknown as SourcesImpl['tournaments'],
    worldcup: {
      fetchData: () => api.worldcup.fetchData(env.wc),
      fetchConfig: () => api.worldcup.fetchConfig(),
      configThenData: async () => api.worldcup.fetchData(await api.worldcup.fetchConfig()),
    },
    seasons: api.seasons as unknown as SourcesImpl['seasons'],
    errors: pkg.errors,
  };
}
