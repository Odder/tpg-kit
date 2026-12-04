// The mock's two worlds. `empty`: nobody has published anything (the cast still has its Discord
// accounts). `world`: everything the gallery needs to show a full site, all synthetic (D24):
// player-a…, server-a…, game-1…, example.invalid URLs, public landmarks for coordinates, and at
// most the seven allowlisted ids, 100000000000000001 to …007 (six for the cast, one left for
// `registerUser`). The official API's world, its sheet, the tournament, the World Cup's config and the
// bot's answers' shapes are copied from the synthetic cases in sources.golden.test-utils.ts;
// runtime code never imports test code. The World Cup's CSV is a whole cup, made here, and so are
// the trackers sheet and its My Maps maps, from the boards' generator, and the Season Explorer's
// season, the cast's six players over five rounds (explorer-season.ts).

import { buildContract } from '@tpg-kit/fairdraw';
import { type TMatch, type TournamentSnapshot, type TSide, tournamentBySlug } from '@tpg-kit/bracket';
import { type LeaderboardSnapshot, type SeasonFile, snapshotToKML } from '@tpg-kit/board';
import type { BackupManifest } from '../backup-types';
import type { BotSubmission } from '../bot-types';
import type { SeasonDownload } from '../seasons';
import { SEASON_SHEETS } from '../games/sheets';
import type { CommunityCsvMeta } from '../types';
import { SPRING_CUP_AREA, SPRING_CUP_AREA_HASH, SPRING_CUP_CONTENT_HASH, SPRING_CUP_STATS, SPRING_CUP_YAML } from './backup-seed';
import { DRAND_ROUNDS, RECORDED_DRAW_TIME } from './drand-rounds';
import { explorerSeason, explorerSeasonFiles } from './explorer-season';
import { MOCK_SERVERS } from './servers';
import { emptyBot, type MockState, type MockUser, type StoredBoard } from './state';

/** 2030-03-14T12:00:00Z: where the mock's clock starts (the goldens' FIXED_NOW). */
export const MOCK_EPOCH = Date.UTC(2030, 2, 14, 12, 0, 0);
const DAY = 86_400_000;
const at = (offset: number) => MOCK_EPOCH + offset;
const iso = (offset: number) => new Date(at(offset)).toISOString();

/** The allowlisted synthetic Discord ids (D18). The cast uses the first six. */
export const MOCK_IDS = [
  '100000000000000001',
  '100000000000000002',
  '100000000000000003',
  '100000000000000004',
  '100000000000000005',
  '100000000000000006',
  '100000000000000007',
] as const;

/** Who the cast are, for `signIn`. */
export type CastKey = 'owner' | 'member' | 'outsider' | 'admin' | 'noScope' | 'host';

/**
 * The cast. `owner` publishes most of the world and is in SERVER-A and SERVER-B; `member` is in
 * SERVER-A; `outsider` is in no TPG server; `admin` moderates the Games page; `noScope` signed in
 * without the `guilds` scope; `host` runs boards of their own in SERVER-A.
 */
export const CAST: Readonly<Record<CastKey, MockUser>> = {
  owner: { id: MOCK_IDS[0], username: 'player-a', global_name: 'Player A', avatar: null, guilds: ['guild-a', 'guild-b'], guildsScope: true, admin: false },
  member: { id: MOCK_IDS[1], username: 'player-b', global_name: null, avatar: null, guilds: ['guild-a'], guildsScope: true, admin: false },
  outsider: { id: MOCK_IDS[2], username: 'player-c', global_name: 'Player C', avatar: null, guilds: ['guild-x'], guildsScope: true, admin: false },
  admin: { id: MOCK_IDS[3], username: 'player-d', global_name: null, avatar: null, guilds: ['guild-b'], guildsScope: true, admin: true },
  noScope: { id: MOCK_IDS[4], username: 'player-e', global_name: null, avatar: null, guilds: ['guild-a'], guildsScope: false, admin: false },
  host: { id: MOCK_IDS[5], username: 'player-f', global_name: 'Player F', avatar: null, guilds: ['guild-a'], guildsScope: true, admin: false },
};

export type MockSeed = 'world' | 'empty';

/** A fresh state: the cast's accounts and the servers, and the world's data when asked for (`worker`: the fake Worker's URL, which the trackers sheet links to). */
export function seedState(seed: MockSeed, origin: string, worker: string): MockState {
  const state: MockState = {
    users: new Map(Object.values(CAST).map((u) => [u.id, structuredClone(u)])),
    tokens: new Map(),
    refreshTokens: new Map(),
    discord: { guilds: 'ok', tokens: 'ok' },
    servers: MOCK_SERVERS.map((s) => structuredClone(s)),
    csvs: new Map(),
    boards: new Map(),
    moderation: new Map(),
    backups: new Map(),
    contracts: new Map(),
    shortLinks: new Map(),
    aliases: [],
    tournaments: new Map(),
    worldcup: null,
    seasons: new Map(),
    seasonFiles: new Map(),
    official: new Map(),
    sheets: new Map(),
    challonge: new Map(),
    webCsv: new Map(),
    drand: new Map(DRAND_ROUNDS.map((r) => [r.round, { ...r }])),
    trackers: { sheet: null, maps: new Map() },
    datasetSheets: new Map(),
    bot: emptyBot(),
  };
  if (seed === 'world') fillWorld(state, origin, worker);
  return state;
}

// ─── Community CSVs ───

const csvMeta = (
  who: MockUser,
  extra: Partial<CommunityCsvMeta> & Pick<CommunityCsvMeta, 'point_count' | 'countries' | 'continents' | 'last_updated_ms'>,
): CommunityCsvMeta => ({
  schema_version: 1,
  discord_id: who.id,
  display_name: who.global_name ?? who.username,
  display_name_source: who.global_name ? 'discord_global' : 'discord_username',
  username: who.username,
  country_count: extra.countries.length,
  continent_count: extra.continents.length,
  ...extra,
});

/** The CSVs: public with a server tag, list-only, private, public in another server. */
export const MOCK_CSVS = {
  owner: {
    meta: csvMeta(CAST.owner, {
      point_count: 3,
      countries: ['ES', 'FR', 'IT'],
      continents: ['EU'],
      last_updated_ms: at(-2 * DAY),
      visibility: 'public',
      server: 'guild-a',
    }),
    csv: 'lat,lng,description\n48.8584,2.2945,Eiffel Tower\n41.8902,12.4922,Colosseum\n40.4153,-3.6844,Puerta del Sol\n',
  },
  member: {
    meta: csvMeta(CAST.member, {
      point_count: 2,
      countries: ['DE', 'GB'],
      continents: ['EU'],
      last_updated_ms: at(-3 * DAY),
      visibility: 'list',
      allowed_users: [CAST.owner.id, CAST.host.id],
    }),
    csv: 'lat,lng,description\n51.5007,-0.1246,Big Ben\n52.5163,13.3777,Brandenburg Gate\n',
  },
  outsider: {
    meta: csvMeta(CAST.outsider, { point_count: 1, countries: ['JP'], continents: ['AS'], last_updated_ms: at(-1 * DAY), visibility: 'private' }),
    csv: 'lat,lng\n35.6586,139.7454\n',
  },
  host: {
    meta: csvMeta(CAST.host, { point_count: 1, countries: ['US'], continents: ['NA'], last_updated_ms: at(-4 * DAY), visibility: 'public', server: 'guild-b' }),
    csv: 'lat,lng,description\n40.6892,-74.0445,Statue of Liberty\n',
  },
} as const;

// ─── Boards ───

const round4 = (x: number) => Math.round(x * 1e4) / 1e4;
const COLORS = ['#3b82f6', '#a855f7', '#22c55e', '#f97316', '#ef4444'];
const LANDMARKS = [
  { lat: 48.8584, lng: 2.2945 },
  { lat: 41.8902, lng: 12.4922 },
  { lat: 51.5007, lng: -0.1246 },
];

/**
 * A small finished-looking board: a few players over a few rounds, each round's rows a little way
 * off its landmark. The numbers are only plausible (no scoring engine runs here), so the board's
 * Scoring page has no breakdowns for them (no `scoring` is baked).
 */
export function boardSnapshot(
  title: string,
  status: 'live' | 'final',
  players: string[],
  rounds: number,
  extra: Partial<LeaderboardSnapshot> = {},
): LeaderboardSnapshot {
  const totals = new Map(players.map((p) => [p, [] as number[]]));
  const snapshotRounds = Array.from({ length: rounds }, (_, r) => {
    const target = LANDMARKS[r % LANDMARKS.length];
    const rows = players.map((name, i) => {
      const order = (i + r) % players.length;
      const distanceKm = 1.25 + order * 37.5;
      const points = Math.max(0, 5000 - order * 750);
      totals.get(name)!.push(points);
      return {
        rank: order + 1,
        name,
        players: [name],
        playerIds: [`pid-${name}`],
        coord: { lat: round4(target.lat + 0.05 * (order + 1)), lng: round4(target.lng - 0.04 * (order + 1)) },
        sourceCoords: [],
        distanceKm,
        points,
      };
    });
    rows.sort((a, b) => a.rank - b.rank);
    return { index: r + 1, name: `Round ${r + 1}`, summary: `${players.length} players`, targetMode: 'point' as const, targets: [{ coord: target }], rows };
  });
  const standings = players
    .map((name) => ({ key: `pid-${name}`, name, total: totals.get(name)!.reduce((s, x) => s + x, 0), perRound: totals.get(name)!, rank: 0 }))
    .sort((a, b) => b.total - a.total)
    .map((row, i) => ({ ...row, rank: i + 1 }));
  return {
    schemaVersion: 1,
    title,
    format: { mode: 'standard', label: 'Standard' },
    status,
    scorer: 'closest',
    lowerWins: false,
    generatedAt: at(-DAY),
    includeImages: false,
    competitors: players.map((name, i) => ({ key: `pid-${name}`, name, color: COLORS[i % COLORS.length] })),
    standings: { kind: 'standard', rows: standings, roundCount: rounds },
    rounds: snapshotRounds,
    stats: [],
    ...extra,
  };
}

type BoardSeed = {
  slug: string;
  owner: MockUser;
  title: string;
  status: 'live' | 'final';
  visibility?: 'public' | 'private' | 'list';
  allowed_users?: string[];
  server?: string;
  listed?: boolean;
  admin_final?: boolean;
  accent?: string;
  format_label?: string;
  season?: number;
  updated: number;
};

/**
 * The boards. In SERVER-A: spring-cup (approved, with the live round), winter-cup (approved, ended
 * by an admin), pending-cup (asked, not yet moderated), muted-cup (hidden by a moderator) and
 * hidden-cup (private). In SERVER-B: autumn-cup (featured). No server: open-cup (public) and
 * list-cup (for member only).
 */
export const MOCK_BOARDS: readonly BoardSeed[] = [
  {
    slug: 'spring-cup',
    owner: CAST.owner,
    title: 'Spring Cup',
    status: 'live',
    server: 'SERVER-A',
    listed: true,
    accent: '#3b82f6',
    format_label: 'Standard',
    season: 1,
    updated: -1 * DAY,
  },
  {
    slug: 'autumn-cup',
    owner: CAST.owner,
    title: 'Autumn Cup',
    status: 'final',
    server: 'SERVER-B',
    listed: true,
    accent: '#a855f7',
    format_label: 'Gauntlet',
    season: 2,
    updated: -5 * DAY,
  },
  { slug: 'open-cup', owner: CAST.owner, title: 'Open Cup', status: 'final', updated: -6 * DAY },
  { slug: 'hidden-cup', owner: CAST.owner, title: 'Hidden Cup', status: 'live', visibility: 'private', server: 'SERVER-A', updated: -7 * DAY },
  { slug: 'list-cup', owner: CAST.owner, title: 'List Cup', status: 'live', visibility: 'list', allowed_users: [CAST.member.id], updated: -8 * DAY },
  { slug: 'pending-cup', owner: CAST.host, title: 'Pending Cup', status: 'live', server: 'SERVER-A', listed: true, updated: -2 * DAY },
  { slug: 'muted-cup', owner: CAST.host, title: 'Muted Cup', status: 'live', server: 'SERVER-A', listed: true, updated: -3 * DAY },
  {
    slug: 'winter-cup',
    owner: CAST.host,
    title: 'Winter Cup',
    status: 'final',
    server: 'SERVER-A',
    listed: true,
    admin_final: true,
    accent: '#22c55e',
    updated: -4 * DAY,
  },
];

/** The live round's setup on spring-cup: the bot's game-1 in SERVER-A, read with key-1. */
export const MOCK_LIVE = {
  slug: 'spring-cup',
  guildId: 'guild-a',
  gameId: 'game-1',
  seasonId: 'season-1',
  key: 'tpgb_mocklivekeyaaaaaaaaaaaa',
  /** base64url of `mock-board-salt-a` (17 bytes). */
  salt: 'bW9jay1ib2FyZC1zYWx0LWE',
} as const;

/** A seeded board as the Worker stores it (its meta, snapshot JSON, KML and live setup). */
export function mockBoard(slug: string): StoredBoard {
  const seed = MOCK_BOARDS.find((b) => b.slug === slug);
  if (!seed) throw new Error(`No seeded board: ${slug}`);
  return boardOf(seed);
}

function boardOf(seed: BoardSeed): StoredBoard {
  const players = ['player-a', 'player-b', 'player-c', 'player-d'];
  const snapshot = boardSnapshot(seed.title, seed.status, players, seed.status === 'live' ? 2 : 3, {
    ...(seed.server ? { discordServer: seed.server } : {}),
    ...(seed.accent ? { accent: seed.accent } : {}),
    ...(seed.season != null ? { season: seed.season } : {}),
    ...(seed.slug === MOCK_LIVE.slug ? { liveFeed: { players: {}, teams: [] } } : {}),
  });
  const meta: StoredBoard['meta'] = {
    schema_version: 1,
    slug: seed.slug,
    discord_id: seed.owner.id,
    display_name: seed.owner.global_name ?? seed.owner.username,
    title: seed.title,
    status: seed.status,
    round_count: snapshot.rounds.length,
    competitor_count: players.length,
    created_ms: at(seed.updated - 30 * DAY),
    last_updated_ms: at(seed.updated),
    visibility: seed.visibility ?? 'public',
    ...(seed.allowed_users ? { allowed_users: seed.allowed_users } : {}),
    ...(seed.listed ? { listed: true } : {}),
    ...(seed.admin_final ? { admin_final: true } : {}),
    ...(seed.server ? { server: seed.server } : {}),
    ...(seed.accent ? { accent: seed.accent } : {}),
    ...(seed.format_label ? { format_label: seed.format_label } : {}),
    ...(seed.season != null ? { season: seed.season } : {}),
  };
  const live =
    seed.slug === MOCK_LIVE.slug
      ? { guildId: MOCK_LIVE.guildId, gameId: MOCK_LIVE.gameId, seasonId: MOCK_LIVE.seasonId, key: MOCK_LIVE.key, salt: MOCK_LIVE.salt }
      : null;
  return { meta, snapshot: JSON.stringify(snapshot), kml: snapshotToKML(snapshot), live };
}

// ─── Backups ───

/**
 * The owner's one backed-up context: its blob, and a manifest that references it. A real context file
 * (backup-seed.ts), so it restores.
 */
export const MOCK_BACKUP: { blob: string; blobHash: string; manifest: BackupManifest } = {
  blob: SPRING_CUP_AREA,
  blobHash: SPRING_CUP_AREA_HASH,
  manifest: {
    schemaVersion: 1,
    contextId: 'ctx-spring',
    name: 'Spring Cup',
    updatedAt: at(-DAY),
    deviceLabel: 'Firefox · Linux',
    stats: SPRING_CUP_STATS,
    contentHash: SPRING_CUP_CONTENT_HASH,
    blobs: { [SPRING_CUP_AREA_HASH]: new TextEncoder().encode(SPRING_CUP_AREA).length },
    yaml: SPRING_CUP_YAML,
  },
};

/**
 * A backup that is no context: a manifest whose YAML only names one. The host's
 * cases plant it in MOCK_BACKUP's place where they read a restore's refusal.
 */
export const MOCK_UNREADABLE_BACKUP: { blob: string; blobHash: string; manifest: BackupManifest } = {
  blob: '{"type":"FeatureCollection","features":[]}\n',
  blobHash: '6d18edfe75b3149104038dcbca4d0096bbcb923f0f9fa4b49f4815344e75bb90',
  manifest: {
    schemaVersion: 1,
    contextId: 'ctx-spring',
    name: 'Spring Cup',
    updatedAt: at(-DAY),
    deviceLabel: 'Firefox · Linux',
    stats: { rounds: 2, lockedRounds: 1, submissions: 9, players: 4, teams: 0, hasPublished: true },
    contentHash: '3867c996cecb613197151d31f542eecb568d558fdadce181c65805531a02af7e',
    blobs: { '6d18edfe75b3149104038dcbca4d0096bbcb923f0f9fa4b49f4815344e75bb90': 43 },
    yaml: 'name: Spring Cup\nrounds: 2\ncustomGeoJson: tpgblob:sha256:6d18edfe75b3149104038dcbca4d0096bbcb923f0f9fa4b49f4815344e75bb90\n',
  },
};

/**
 * Keep a backup in someone's cloud as the Worker does: its manifest the latest and only version, uploaded
 * when it was made, and its blob. A context already there by that id is replaced.
 */
export function storeBackup(state: MockState, userId: string, backup: { blob: string; blobHash: string; manifest: BackupManifest }): void {
  const json = JSON.stringify(backup.manifest);
  const mine = state.backups.get(userId) ?? { contexts: new Map(), blobs: new Map() };
  mine.contexts.set(backup.manifest.contextId, { latest: json, uploadedAt: backup.manifest.updatedAt, versions: new Map([[backup.manifest.updatedAt, json]]) });
  mine.blobs.set(backup.blobHash, backup.blob);
  state.backups.set(userId, mine);
}

// ─── Fair Draw and short links ───

/** A stored contract drawn at the recorded drand round, so it verifies on the mock's relays. */
export const MOCK_CONTRACT_CODE = 'MockDraw1';
export const mockContract = () =>
  buildContract({
    drawTimeUtc: RECORDED_DRAW_TIME,
    seed: 'mock round 1',
    generation: { area: 'world', countryCodes: [], customGeoJson: '', customGeoJsonName: '', targetMode: 'point', targetCount: 2, minSeparationKm: 0 },
  });
export const MOCK_SHORT_CODE = 'MockLnk1';

// ─── The R2 data: tournaments, the World Cup, the seasons ───

/** A synthetic Challonge bracket (sources.golden.test-utils.ts' TOURNAMENT). */
export const MOCK_TOURNAMENT: TournamentSnapshot = {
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
  fetchedAt: MOCK_EPOCH - DAY,
} as TournamentSnapshot;

/** A second one only the Worker has a snapshot of: Challonge has no page for it. */
export const MOCK_TOURNAMENT_B: TournamentSnapshot = {
  ...MOCK_TOURNAMENT,
  slug: 'synthetic-cup-2',
  name: 'Synthetic Cup 2',
  state: 'complete',
  progress: 100,
  roundTitles: {},
};

/** Challonge's seeding: where each seed sits in a bracket of `size` slots (1 and 2 meet in the final). */
function seedOrder(size: number): number[] {
  let order = [1];
  while (order.length < size) {
    const n = order.length * 2;
    order = order.flatMap((s) => [s, n + 1 - s]);
  }
  return order;
}

/**
 * A single-elimination bracket for one of the registry's seasons (@tpg-kit/bracket's TOURNAMENTS: its
 * slug, name and season), in Challonge's shape: `n` entrants seeded player-a first, a play-in round
 * when `n` isn't a power of two (the top seeds wait in round two), and the first `played` matches
 * decided round by round, the better seed winning about two in three (a seeded generator); the
 * matches whose two players are known after that are open.
 */
function seasonBracket(slug: string, n: number, played: number, seed: number): TournamentSnapshot {
  const { name, season } = tournamentBySlug(slug);
  const r = seededRandom(seed);
  const participants = Array.from({ length: n }, (_, i) => ({ id: season * 1000 + i + 1, seed: i + 1, name: mockPlayerName(i) }));
  let size = 1;
  while (size < n) size *= 2;
  const matches: TMatch[] = [];
  const make = (round: number, sides: [TSide, TSide]) => {
    const k = matches.length;
    const label = k < 26 ? String.fromCharCode(65 + k) : `${String.fromCharCode(64 + Math.floor(k / 26))}${String.fromCharCode(65 + (k % 26))}`;
    const m: TMatch = { id: season * 1000 + 101 + k, label, round, sides, winnerId: null, scores: null, state: 'pending' };
    matches.push(m);
    return m;
  };
  const player = (s: number): TSide => ({ kind: 'player', participantId: participants[s - 1].id });
  // Round one: each pair of slots is a match, or a bye that puts its seed into round two.
  const order = seedOrder(size);
  let sides: TSide[] = [];
  for (let i = 0; i < size; i += 2) {
    const [a, b] = [order[i], order[i + 1]];
    sides.push(b <= n ? { kind: 'winner', matchId: make(1, [player(a), player(b)]).id } : player(a));
  }
  for (let round = 2; sides.length > 1; round++) {
    const next: TSide[] = [];
    for (let i = 0; i < sides.length; i += 2) next.push({ kind: 'winner', matchId: make(round, [sides[i], sides[i + 1]]).id });
    sides = next;
  }
  const rounds = matches.at(-1)!.round;
  const winnerOf = new Map<number, number>();
  const entrant = (side: TSide) => (side.kind === 'player' ? side.participantId : side.kind === 'winner' ? (winnerOf.get(side.matchId) ?? null) : null);
  let decided = 0;
  for (const m of matches) {
    const [a, b] = m.sides.map(entrant);
    if (a === null || b === null) continue;
    if (decided < played) {
      const better = Math.min(a, b) === a ? 0 : 1;
      const won = r() < 0.65 ? better : 1 - better;
      m.winnerId = won === 0 ? a : b;
      m.scores = won === 0 ? [1, 0] : [0, 1];
      m.state = 'complete';
      winnerOf.set(m.id, m.winnerId);
      decided++;
    } else m.state = 'open';
  }
  const title = (round: number) => ['Finals', 'Semifinals', 'Quarterfinals'][rounds - round] ?? `Round ${round}`;
  return {
    slug,
    name,
    season,
    state: decided === matches.length ? 'complete' : decided > 0 ? 'underway' : 'pending',
    progress: Math.round((decided / matches.length) * 100),
    participants,
    matches,
    roundTitles: Object.fromEntries(Array.from({ length: rounds }, (_, i) => [String(i + 1), title(i + 1)])),
    fetchedAt: MOCK_EPOCH - DAY,
  };
}

/**
 * The registry's two seasons, which the Tournament page reads: Season 3 underway (23
 * entrants, the play-in round and two of round two played) and Season 2 complete (12 entrants), each
 * with Challonge's page and the Worker's snapshot, so the page analyses them on the mock.
 */
export const MOCK_SEASON_TOURNAMENTS: readonly TournamentSnapshot[] = [seasonBracket('tpgtournament3', 23, 9, 3), seasonBracket('tpgtournament2', 12, 11, 2)];

type Side = { kind: string; participantId?: number; matchId?: number };
/** Challonge's module page for a bracket: its store as JSON in a script tag (sources.golden's modulePage). */
export function challongePage(t: TournamentSnapshot): string {
  const player = (side: Side) => {
    const p = t.participants.find((x) => side.kind === 'player' && x.id === side.participantId);
    return p ? { id: p.id, seed: p.seed, display_name: p.name } : null;
  };
  const byRound: Record<string, unknown[]> = {};
  for (const m of t.matches as unknown as {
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
    tournament: { state: t.state, progress_meter: t.progress },
    rounds: Object.entries(t.roundTitles).map(([number, title]) => ({ number: Number(number), title })),
    matches_by_round: byRound,
  };
  return `<html><head><meta property="og:title" content='${t.name} - Challonge'></head><body><script>window._initialStoreState['TournamentStore'] = ${JSON.stringify(store)};</script></body></html>`;
}

/** The i-th synthetic name: player-a, …, player-z, player-aa, … (the cast's six come first). */
export function mockPlayerName(i: number): string {
  let s = '';
  for (let k = i + 1; k > 0; k = Math.floor((k - 1) / 26)) s = String.fromCharCode(97 + ((k - 1) % 26)) + s;
  return `player-${s}`;
}

/** mulberry32: the mock's made-up numbers, the same every time. */
function seededRandom(seed: number): () => number {
  let t = seed >>> 0;
  return () => {
    t = (t + 0x6d2b79f5) >>> 0;
    let r = Math.imul(t ^ (t >>> 15), 1 | t);
    r = (r + Math.imul(r ^ (r >>> 7), 61 | r)) ^ r;
    return ((r ^ (r >>> 14)) >>> 0) / 4294967296;
  };
}

/** Each matchday's two pairings in a group of four. */
const MATCHDAYS = [
  [
    [0, 1],
    [2, 3],
  ],
  [
    [0, 2],
    [1, 3],
  ],
  [
    [0, 3],
    [1, 2],
  ],
] as const;

/**
 * The World Cup's schedule, in the live CSV's shape: 17 groups (A-Q) of four, player-a to player-bp
 * (the cast's six open groups A and B), every group's six matches over three matchdays, 6/11 to
 * 6/28/2026, three groups a day. Matchdays one and two are played, and the third in groups A to H
 * (84 of 102); a score is the player's distance in km, made up from a seeded generator. The knockout
 * fixtures aren't drawn yet.
 */
function worldCupCsv(): string {
  const r = seededRandom(2026);
  const letters = 'ABCDEFGHIJKLMNOPQ';
  const skill = Array.from({ length: letters.length * 4 }, () => r());
  const km = (i: number) => ((0.2 + skill[i]) * 3000 * r() + 5 * r()).toFixed(1);
  const lines = ['Date,Round,Group,Player 1,Player 2,Player 1 Score,Player 2 Score'];
  MATCHDAYS.forEach((pairs, day) => {
    for (let g = 0; g < letters.length; g++) {
      const date = `6/${11 + 6 * day + Math.floor(g / 3)}/2026`;
      const played = day < 2 || g < 8;
      for (const [a, b] of pairs) {
        const [i, j] = [4 * g + a, 4 * g + b];
        lines.push([date, 'Group', `Group ${letters[g]}`, mockPlayerName(i), mockPlayerName(j), played ? km(i) : '', played ? km(j) : ''].join(','));
      }
    }
  });
  return `${lines.join('\n')}\n`;
}

/**
 * The World Cup's config (sources.golden's WC_SOURCES[0] and ORGANISER) and its CSV: a whole cup in
 * its group stage, so the forecast runs on the mock (the golden cases' CSV has two groups, too few
 * for the knockout's 17).
 */
export const MOCK_WORLDCUP = {
  config: { pageUrl: 'https://cup.example.invalid/', csvUrl: 'https://cup.example.invalid/schedule.csv', organiser: 'organiser-a' },
  csv: worldCupCsv(),
};

const result = (p: string, rank: number, ll: [number, number], km: number, found = 0) => ({ p, rank, ll, km, scored: found ? km * 0.1 : km, found });

/** A small finished gauntlet season (three players, two rounds), the shape of SeasonFile. */
export const MOCK_SEASON: SeasonFile = {
  v: 1,
  id: 'synthetic-season-a',
  title: 'Synthetic Season A',
  season: 1,
  host: 'host-a',
  community: 'SERVER-A',
  format: 'One photo a round; the worst average rank goes out.',
  status: 'final',
  winner: 'player-a',
  firstRoundAt: iso(-60 * DAY),
  lastResultsAt: iso(-50 * DAY),
  finalists: ['player-a', 'player-b'],
  players: [
    {
      name: 'player-a',
      status: 'alive',
      outRound: null,
      place: 1,
      rounds: 2,
      finds: 1,
      firstFinds: 1,
      meanRank: 1.5,
      medianRank: 1.5,
      bestRank: 1,
      wins: 1,
      poles: 1,
      hotSeats: 0,
      photosUsed: 0,
    },
    {
      name: 'player-b',
      status: 'alive',
      outRound: null,
      place: 2,
      rounds: 2,
      finds: 0,
      firstFinds: 0,
      meanRank: 1.5,
      medianRank: 1.5,
      bestRank: 1,
      wins: 1,
      poles: 0,
      hotSeats: 0,
      photosUsed: 0,
    },
    {
      name: 'player-c',
      status: 'out',
      outRound: 1,
      place: 3,
      rounds: 1,
      finds: 0,
      firstFinds: 0,
      meanRank: 3,
      medianRank: 3,
      bestRank: 3,
      wins: 0,
      poles: 0,
      hotSeats: 1,
      photosUsed: 0,
    },
  ],
  rounds: [
    {
      n: 1,
      label: 'Round 1',
      country: 'FR',
      continent: 'Europe',
      target: [48.8584, 2.2945],
      owner: null,
      hostPhoto: true,
      openedAt: iso(-60 * DAY),
      closesAt: iso(-59 * DAY),
      resultsAt: iso(-59 * DAY),
      hours: 24,
      alive: 3,
      finders: ['player-a'],
      pole: ['player-a'],
      hotSeat: ['player-c'],
      out: ['player-c'],
      gapKm: null,
      inThread: true,
      results: [result('player-a', 1, [48.86, 2.3], 0.6, 1), result('player-b', 2, [48.9, 2.4], 9.1), result('player-c', 3, [49.2, 2.9], 57.4)],
      posts: [
        { p: 'player-a', ll: [48.86, 2.3], h: 2, final: true },
        { p: 'player-b', ll: [48.9, 2.4], h: 5, final: true },
        { p: 'player-c', ll: [49.2, 2.9], h: 20, final: true },
      ],
    },
    {
      n: 2,
      label: 'Final',
      country: 'IT',
      continent: 'Europe',
      target: [41.8902, 12.4922],
      owner: null,
      hostPhoto: true,
      openedAt: iso(-51 * DAY),
      closesAt: iso(-50 * DAY),
      resultsAt: iso(-50 * DAY),
      hours: 24,
      alive: 2,
      finders: [],
      pole: ['player-b'],
      hotSeat: [],
      out: [],
      gapKm: 1105.6,
      inThread: true,
      results: [result('player-b', 1, [41.9, 12.5], 1.3), result('player-a', 2, [42.1, 12.8], 34.2)],
      posts: [
        { p: 'player-b', ll: [41.9, 12.5], h: 3, final: true },
        { p: 'player-a', ll: [42.1, 12.8], h: 6, final: true },
      ],
    },
  ],
  stats: {
    finds: 1,
    zeroFindRounds: [2],
    hostPhotos: 2,
    coordinatePosts: 5,
    finderWonRound: [1, 1],
    rankPctFound: 1,
    rankPctNotFound: 0.5,
    finderOrderVsPostRho: 0,
    finalHist: Array.from({ length: 24 }, (_, i) => (i < 3 ? 1 : 0)),
    lastHourShare: 0,
    last10MinShare: 0,
    waitingRho: 0,
    resubShare: 0,
    echo: { radiusKm: 50, observed: 0, expected: 0, p: 1, nearFinderAfter: 0, nearFinderBefore: 0, minQ: 1 },
    closest: { rateFound: 1, rateNotFound: 0.5, medianRatioNotFound: 1, placesLost: 0, placesLostFound: 0, powerRho: 0 },
    hotSeat: { appearances: 1, eliminatedNext: 1 },
    spots: [],
    closeCalls: [],
    fiveKs: [],
    continents: [{ name: 'Europe', rounds: 2, findShare: 0.25 }],
    hostVsPlayerFindShare: [0.25, 0],
    medianGapKm: 1105.6,
  },
};

/** The Season Explorer's season (tools/games opens it by id): the cast over five rounds, explorer-season.ts. */
export const MOCK_EXPLORER_SEASON: SeasonFile = explorerSeason(MOCK_EPOCH);

/** The season's downloads: what R2 holds and files.json lists. */
export const MOCK_SEASON_FILES = {
  rounds: 'round,label,country\n1,Round 1,FR\n2,Final,IT\n',
  readme: '# Synthetic Season A\n\nA made-up season for the mock.\n',
};

/** The season's files.json entries: only files R2 holds (the season file is route 3). */
export const MOCK_SEASON_MANIFEST: Omit<SeasonDownload, 'url'>[] = [
  {
    name: 'rounds.csv',
    title: 'Rounds',
    about: 'One row a round.',
    rows: 2,
    bytes: MOCK_SEASON_FILES.rounds.length,
    columns: [{ names: ['round', 'label', 'country'], about: 'Which round, and where.' }],
  },
  { name: 'README.md', title: 'Read me', about: 'What the files hold.', rows: null, bytes: MOCK_SEASON_FILES.readme.length, columns: [] },
  {
    name: `${MOCK_SEASON.id}.json`,
    title: 'The season file',
    about: 'Everything, as the explorer reads it.',
    rows: null,
    bytes: JSON.stringify(MOCK_SEASON).length,
    columns: [],
  },
];

// ─── The official API, its sheet (sources.golden.test-utils.ts' world) ───

const U = MOCK_IDS;
const ts = (offset: number) => String(MOCK_EPOCH + offset);
const officialRound = (number: number, season: number, game: number, extra: Record<string, unknown>) => ({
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
const officialSub = (id: number, game: number, roundNo: number, who: number, place: number, extra: Record<string, unknown> = {}) => ({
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

/** The official API's seeded answers, by path after /api/v1/. */
export function officialWorld(): Map<string, unknown> {
  const w = new Map<string, unknown>();
  w.set('games', [
    { id: 2, name: 'game-2', server_id: 'guild-b', pings: true },
    {
      id: 1,
      name: 'game-1',
      adm_division_name: 'State',
      leaderboard_link: 'https://sheets.example.invalid/game-1',
      server_id: 'guild-a',
      submissions_channel: 'chan-a',
    },
    { id: 3, name: 'game-3' },
  ]);
  w.set('players', [
    { discord_id: U[0], name: 'player-a | clan-a', username: 'player-a' },
    { discord_id: U[1], name: 'player-b', username: 'player-b' },
    { discord_id: U[2], name: '', username: 'player-c' },
    { discord_id: U[3], name: '  ', username: null },
    { discord_id: U[4], name: 'player-e (flair)', username: 'player-e' },
    { discord_id: U[5], name: 'player-f', username: 'player-f' },
  ]);
  w.set('rounds/1', [
    officialRound(3, 2, 1, { country: 'FR' }),
    officialRound(1, 1, 1, { country: 'IT', water: false }),
    officialRound(2, 1, 1, { ongoing: true, end_timestamp: ts(-30 * DAY), water: true }),
    officialRound(4, 2, 1, { ongoing: true, end_timestamp: ts(DAY), start_timestamp: ts(-3_600_000) }),
  ]);
  w.set('rounds/2', []);
  w.set('rounds/3', [officialRound(1, 1, 3, { ongoing: true, end_timestamp: ts(DAY) })]);
  const subs: Record<string, unknown[]> = {
    '1/1': [officialSub(1, 1, 1, 0, 1), officialSub(2, 1, 1, 1, 2), officialSub(3, 1, 1, 2, 2, { is_tie: true }), officialSub(4, 1, 1, 3, 4)],
    '1/2': [officialSub(5, 1, 2, 0, 1, { '5k': true }), officialSub(6, 1, 2, 4, 2)],
    '1/3': [officialSub(7, 1, 3, 1, 1), officialSub(8, 1, 3, 0, 2), officialSub(9, 1, 3, 5, 3, { antipode_5k: true })],
    '1/4': [officialSub(10, 1, 4, 0, 1), officialSub(11, 1, 4, 1, 2)],
    '3/1': [officialSub(13, 3, 1, 5, 1)],
  };
  for (const [k, list] of Object.entries(subs)) {
    const [g, r] = k.split('/');
    w.set(`submissions/game/${g}/round/${r}`, list);
  }
  w.set('pending/1', [
    { message_id: 'msg-1', latitude: 1, longitude: 2, player: U[0], approved: null, processed: false, game: 1 },
    { message_id: 'msg-2', latitude: 3, longitude: 4, player: U[1], approved: true, processed: true, game: 1 },
    { message_id: 'msg-4', latitude: 7, longitude: 8, player: U[4], approved: false, processed: false, game: 1, timestamp: ts(-60_000) },
  ]);
  w.set('pending/3', []);
  w.set(`submissions/user/${U[0]}`, [
    { ...officialSub(1, 1, 1, 0, 1), season: 1 },
    { ...officialSub(10, 1, 4, 0, 1), season: 2 },
  ]);
  return w;
}

/** A season tab in the official sheets' format (sources.golden's SHEET_FULL): World TPG season 2's tab. */
export const MOCK_SHEET = [
  'Season 2 Points Leaderboard,,,,,,',
  'Place,Player,Country,Total Points,1,2 🌊,3',
  '1,player-a | clan-a,FR,"30,500.5",15000,"14,500.5",1000',
  '2,player-b,DE,20000,10000,,10000',
  '2,player-e (flair),IT,20000,5000,15000,',
  ',Total,,,,,',
  '',
].join('\r\n');

// ─── The trackers sheet and its My Maps maps ───

/** The cast's usernames, player-a to player-f: whose submissions the trackers' maps hold. */
const CAST_NAMES = Object.values(CAST).map((u) => u.username);
const rotate = <T>(xs: readonly T[], k: number): T[] => [...xs.slice(k), ...xs.slice(0, k)];

/** A row of the mock's trackers sheet: a game season and its map. */
export interface MockTracker {
  game: string;
  season: string;
  /** Its Discord server, as the sheet names it ('' for none). */
  server: string;
  host: string;
  /**
   * Its map: a My Maps map (its `mid`, and the players and rounds the boards' generator makes it
   * from), or a seeded board, whose KML the fake Worker serves (a direct `.kml` link).
   */
  map: { mid: string; players: readonly string[]; rounds: number } | { board: string };
}

/**
 * The trackers sheet: Alpha TPG's two seasons on SERVER-A and Beta TPG on SERVER-B (My Maps maps of
 * the whole cast), spring-cup's published KML on SERVER-A (a direct `.kml` link to the fake Worker,
 * which the import sends signed in: our Worker is the only host that gets the token), and two maps
 * nobody's scope reaches: one on SERVER-C, where nobody in the cast is, and one with no server. The
 * hosts are the cast's.
 */
export const MOCK_TRACKERS: readonly MockTracker[] = [
  { game: 'Alpha TPG', season: '1', server: 'SERVER-A', host: 'player-a', map: { mid: 'mock-alpha-1', players: CAST_NAMES, rounds: 3 } },
  { game: 'Alpha TPG', season: '2', server: 'SERVER-A', host: 'player-a', map: { mid: 'mock-alpha-2', players: [...CAST_NAMES].reverse(), rounds: 2 } },
  { game: 'Beta TPG', season: '1', server: 'SERVER-B', host: 'player-f', map: { mid: 'mock-beta-1', players: rotate(CAST_NAMES, 2), rounds: 3 } },
  { game: 'Spring Cup', season: '1', server: 'SERVER-A', host: 'player-a', map: { board: 'spring-cup' } },
  { game: 'Gamma TPG', season: '1', server: 'SERVER-C', host: 'player-f', map: { mid: 'mock-gamma-1', players: CAST_NAMES, rounds: 1 } },
  { game: 'Delta TPG', season: '1', server: '', host: 'player-a', map: { mid: 'mock-delta-1', players: CAST_NAMES, rounds: 1 } },
];

/**
 * The mock's own trackers sheet, for a site that names none (createMockApi's default
 * `trackersSheetUrl`): a Google Sheets link with a made-up id. Its CSV export is the sheet below.
 */
export const MOCK_TRACKERS_SHEET = 'https://docs.google.com/spreadsheets/d/mock-trackers-sheet/edit';

/** A My Maps map's link in the sheet, as a map's "Share" gives it (the `mid` is made up). */
export const myMapsLink = (mid: string) => `https://www.google.com/maps/d/viewer?mid=${mid}`;

/**
 * The trackers sheet as Google Sheets' CSV export answers it: the columns the tracker reads (its
 * TrackerRow), a row per tracker, CRLF line ends. `worker` is the fake Worker's URL, which a board's
 * link points at.
 */
export function trackersSheet(worker: string): string {
  const header = ['Game', 'Season', 'Range start', 'Range end', 'Host', 'Link', 'Discord thread/post link', 'Discord server'];
  const rows = MOCK_TRACKERS.map((t) => {
    const link = 'mid' in t.map ? myMapsLink(t.map.mid) : `${worker.replace(/\/$/, '')}/leaderboards/${t.map.board}.kml`;
    const rounds = 'mid' in t.map ? t.map.rounds : mockBoard(t.map.board).meta.round_count;
    return [t.game, t.season, '1', String(rounds), t.host, link, '', t.server].join(',');
  });
  return `${[header.join(','), ...rows].join('\r\n')}\r\n`;
}

/**
 * Each My Maps map's KML, by its `mid`: the boards' generator (boardSnapshot, the points a little
 * way off the landmarks every seeded board uses) written by snapshotToKML, the KML the fake Worker
 * serves for a board, which the tracker's parser reads.
 */
export function trackerMaps(): Map<string, string> {
  const maps = new Map<string, string>();
  for (const t of MOCK_TRACKERS) {
    if ('mid' in t.map) maps.set(t.map.mid, snapshotToKML(boardSnapshot(`${t.game} · Season ${t.season}`, 'final', [...t.map.players], t.map.rounds)));
  }
  return maps;
}

// ─── A Google Sheet a dataset follows ───

/**
 * A Google Sheet someone links in the CSV editor ("Google Sheet, kept in sync"), shared with anyone
 * who has the link: a made-up id, its first tab (`gid` 0). Its CSV export is `csv`, five made-up
 * spots (the last without a location), and Google names the file `<title> - Sheet1.csv`.
 */
export const MOCK_DATASET_SHEET = {
  url: 'https://docs.google.com/spreadsheets/d/mock-dataset-sheet/edit#gid=0',
  key: 'mock-dataset-sheet/0',
  title: 'Mock spots',
  csv: [
    'name,latitude,longitude,note',
    'Spot A,48.8584,2.2945,by the river',
    'Spot B,51.5007,-0.1246,',
    'Spot C,40.6892,-74.0445,on an island',
    'Spot D,-33.8568,151.2153,',
    'Spot E,,,no location yet',
    '',
  ].join('\r\n'),
} as const;

// ─── A My Maps map of areas ───

/** A polygon's closed ring in KML's `lng,lat,0` order. */
const ring = (corners: readonly (readonly [lat: number, lng: number])[]) => [...corners, corners[0]].map(([lat, lng]) => `${lng},${lat},0`).join(' ');

/** A placemark holding one polygon. */
const area = (name: string, corners: readonly (readonly [lat: number, lng: number])[]) =>
  `<Placemark><name>${name}</name><Polygon><outerBoundaryIs><LinearRing><coordinates>${ring(corners)}</coordinates></LinearRing></outerBoundaryIs></Polygon></Placemark>`;

/**
 * A My Maps map someone draws areas on, for Proximity's polygon filter and its KML overlay (the tracker's
 * maps are points only): a made-up `mid`, two simple shapes (a box and a triangle, no real place's
 * boundary) and one marker, in KML as My Maps' export gives it. The mock serves it beside the tracker's
 * maps, at `https://www.google.com/maps/d/kml?mid=mock-area-1&forcekml=1`.
 */
export const MOCK_AREA_MAP = {
  mid: 'mock-area-1',
  url: 'https://www.google.com/maps/d/viewer?mid=mock-area-1',
  kml: [
    '<?xml version="1.0" encoding="UTF-8"?>',
    '<kml xmlns="http://www.opengis.net/kml/2.2">',
    '<Document><name>Mock areas</name>',
    area('Area A', [
      [48, 2],
      [48, 3],
      [49, 3],
      [49, 2],
    ]),
    area('Area B', [
      [41, 12],
      [41, 13],
      [42, 12.5],
    ]),
    '<Placemark><name>Marker C</name><Point><coordinates>-0.1246,51.5007,0</coordinates></Point></Placemark>',
    '</Document></kml>',
    '',
  ].join('\n'),
} as const;

// ─── The TPG bot ───

const person = (u: MockUser) => ({ id: `person-${u.username}`, discordUserId: u.id, username: u.username, globalName: u.global_name, nick: null });
const submission = (
  n: number,
  who: MockUser,
  status: BotSubmission['status'],
  ll: [number, number],
  postedAt: string,
  extra: Partial<BotSubmission> = {},
): BotSubmission => ({
  id: `sub-${n}`,
  history: `hist-${n}`,
  print: `print-${n}`,
  messageId: `msg-${n}`,
  author: person(who),
  postedAt,
  timing: 'on_time',
  isForward: false,
  status,
  reason: status === 'rejected' ? 'Not a coordinate in the area' : null,
  editedAfterReview: false,
  heldEdit: false,
  flood: false,
  version: 1,
  text: `${ll[0]}, ${ll[1]}`,
  entries: [
    {
      id: `entry-${n}`,
      position: 0,
      corrected: null,
      effective: { lat: ll[0], lon: ll[1], player: null },
      observedName: null,
      viaMention: false,
      sourceLine: `${ll[0]}, ${ll[1]}`,
    },
  ],
  photos: [{ id: 'photo-1', isSpoiler: false, state: 'kept' }],
  ...extra,
});

function fillBot(state: MockState): void {
  const bot = state.bot;
  bot.guilds.set('guild-a', { name: 'Server A', admins: [CAST.owner.id] });
  bot.games.set('game-1', {
    id: 'game-1',
    guildId: 'guild-a',
    title: 'Game 1',
    status: 'active',
    hosts: [CAST.owner.id, CAST.host.id],
    posts: { start: true, end: false },
  });
  bot.seasons.set('season-1', { id: 'season-1', gameId: 'game-1', number: 1, title: null, status: 'active', thread_id: 'thread-1', ended_at: null });
  const point = (id: string, position: number, lat: number, lon: number, visibility: string) => ({
    id,
    position,
    geometry: { type: 'point', at: { lat, lon } },
    visibility,
  });
  bot.rounds.set('round-1', {
    id: 'round-1',
    seasonId: 'season-1',
    ordinal: 1,
    title: 'Round 1',
    status: 'closed',
    opens_at: iso(-3 * DAY),
    closes_at: iso(-2 * DAY),
    targets: [point('target-1', 0, 48.8584, 2.2945, 'public')],
  });
  bot.rounds.set('round-2', {
    id: 'round-2',
    seasonId: 'season-1',
    ordinal: 2,
    title: 'Round 2',
    status: 'open',
    opens_at: iso(-6 * 3_600_000),
    closes_at: iso(DAY),
    targets: [point('target-2', 0, 41.8902, 12.4922, 'public'), point('target-3', 1, 40.4153, -3.6844, 'hidden')],
  });
  bot.rounds.set('round-3', {
    id: 'round-3',
    seasonId: 'season-1',
    ordinal: 3,
    title: 'Round 3',
    status: 'scheduled',
    opens_at: iso(2 * DAY),
    closes_at: iso(3 * DAY),
    targets: [point('target-4', 0, 51.5007, -0.1246, 'hidden')],
  });
  bot.submissions.set('round-1', [submission(1, CAST.member, 'verified', [48.9, 2.3], iso(-3 * DAY + 3_600_000))]);
  bot.submissions.set('round-2', [
    submission(2, CAST.member, 'verified', [41.95, 12.55], iso(-5 * 3_600_000)),
    submission(3, CAST.outsider, 'seen', [42.2, 12.9], iso(-4 * 3_600_000)),
    submission(4, CAST.noScope, 'rejected', [10, 10], iso(-3 * 3_600_000)),
    submission(5, CAST.host, 'seen', [41.7, 12.2], iso(-2 * 3_600_000), { timing: 'late' }),
  ]);
  bot.photos.set('photo-1', { guildId: 'guild-a', label: 'photo 1' });
  bot.keys.set('key-1', {
    id: 'key-1',
    key: MOCK_LIVE.key,
    prefix: MOCK_LIVE.key.slice(0, 9),
    guildId: 'guild-a',
    gameId: 'game-1',
    scopes: ['read:submissions'],
    expiresAt: iso(30 * DAY),
    revokedAt: null,
  });
}

// ─── The whole world ───

function fillWorld(state: MockState, origin: string, worker: string): void {
  for (const [, v] of Object.entries(MOCK_CSVS)) state.csvs.set(v.meta.discord_id, { meta: structuredClone(v.meta) as CommunityCsvMeta, csv: v.csv });
  for (const seed of MOCK_BOARDS) state.boards.set(seed.slug, boardOf(seed));
  state.moderation.set('spring-cup', { state: 'approved', discord_id: CAST.owner.id });
  state.moderation.set('autumn-cup', { state: 'featured', discord_id: CAST.owner.id });
  state.moderation.set('muted-cup', { state: 'hidden', discord_id: CAST.host.id });
  state.moderation.set('winter-cup', { state: 'approved', discord_id: CAST.host.id });

  storeBackup(state, CAST.owner.id, MOCK_BACKUP);
  state.contracts.set(MOCK_CONTRACT_CODE, JSON.stringify(mockContract()));
  state.shortLinks.set(MOCK_SHORT_CODE, { schema_version: 1, url: `${origin.replace(/\/$/, '')}/analysis/proximity?s=mock-share`, created_ms: at(-DAY) });
  state.aliases = [
    { canonical_name: 'player-a', aliases: ['player-a-alt'] },
    { canonical_name: 'player-b', aliases: ['player-bee'] },
    { canonical_name: 'player-c', aliases: [] },
  ];

  state.tournaments.set(MOCK_TOURNAMENT.slug, structuredClone(MOCK_TOURNAMENT));
  state.tournaments.set(MOCK_TOURNAMENT_B.slug, structuredClone(MOCK_TOURNAMENT_B));
  state.challonge.set(MOCK_TOURNAMENT.slug, challongePage(MOCK_TOURNAMENT));
  for (const t of MOCK_SEASON_TOURNAMENTS) {
    state.tournaments.set(t.slug, structuredClone(t));
    state.challonge.set(t.slug, challongePage(t));
  }
  state.worldcup = { ...MOCK_WORLDCUP.config };
  state.webCsv.set(MOCK_WORLDCUP.config.csvUrl, MOCK_WORLDCUP.csv);
  state.seasons.set(MOCK_SEASON.id, structuredClone(MOCK_SEASON));
  state.seasonFiles.set(MOCK_SEASON.id, {
    files: MOCK_SEASON_MANIFEST.map((f) => structuredClone(f)),
    bodies: new Map([
      ['rounds.csv', { type: 'text/csv; charset=utf-8', body: MOCK_SEASON_FILES.rounds }],
      ['README.md', { type: 'text/markdown; charset=utf-8', body: MOCK_SEASON_FILES.readme }],
    ]),
  });
  const explorer = explorerSeasonFiles(MOCK_EXPLORER_SEASON);
  state.seasons.set(MOCK_EXPLORER_SEASON.id, structuredClone(MOCK_EXPLORER_SEASON));
  state.seasonFiles.set(MOCK_EXPLORER_SEASON.id, { files: explorer.manifest, bodies: explorer.bodies });

  state.official = officialWorld();
  const tab = SEASON_SHEETS[1][2];
  state.sheets.set(`${tab.sheetId}/${tab.gid}`, MOCK_SHEET);
  state.trackers = { sheet: trackersSheet(worker), maps: trackerMaps() };
  state.trackers.maps.set(MOCK_AREA_MAP.mid, MOCK_AREA_MAP.kml);
  state.datasetSheets.set(MOCK_DATASET_SHEET.key, { title: MOCK_DATASET_SHEET.title, csv: MOCK_DATASET_SHEET.csv });
  fillBot(state);
}
