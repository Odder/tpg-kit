// The contract suite: one set of scenarios over the ApiClient that pins what the community Worker
// answers, as the client reads it, for every route the client calls. It runs against
// - the real client over a scripted Worker double: every answer is the Worker's own, from the
//   catalogue below (each entry's `cite` names the handler's file in apps/worker/src; the generic
//   ones are golden.test-utils.ts' RESPONSES), and the double checks each request's method,
//   path and query (the request-equivalence goldens pin its headers, body and credentials);
// - the mock (`createMockApi`), which works the answers out from its world.
// Both must give the same outcome (the value, or the error's class, message, status, Retry-After,
// denial reason and bot code). On the mock, every raw answer is also held against the script's: the
// same requests in order, the same statuses, and the headers the Worker sets (Retry-After,
// Cache-Control, Content-Type, Content-Disposition, Location, the CORS ones). So the mock can't
// drift from the Worker in any of those, nor from the client; bodies the client reads count
// through its outcome, and what it never reads of a body isn't compared.
//
// A third subject runs the Worker itself (Miniflare, apps/worker's test/miniflare/contract.test.ts)
// on the mock's world: `workerSubject` below, the mock's world with its Worker routes sent to the
// real Worker (`realWorker`), whose R2 is seeded with `mockR2Objects` (the world in the Worker's key
// layout) and whose own requests (Discord's API as the cast's accounts, the upstreams, the bot) go to
// `control.outbound`. The mock's arranger serves it too. A scenario the Worker can't answer yet (a
// handler still a placeholder) is a `ScenarioSkipped`. This file is the package's
// `@tpg-kit/client/contract` entry, a test entry no site bundles. The scenarios assume the mock's registry
// (SERVER-A is `guild-a`, a non-numeric id, D18). Three of them tag a CSV with such an id, which the
// Worker takes as the registry holds it (D72).
//
// Not the Worker: the bot's scenarios follow what the client expects of the bot (its contract
// lives in the bot's repository), and the R2 routes' follow the client README.

import { createHash } from 'node:crypto';
import { contractHash, buildContract } from '@tpg-kit/fairdraw';
import { livePlayerId } from '@tpg-kit/board';
import { parseWorldCupCsv } from '@tpg-kit/worldcup';
import type { ApiClient } from './client';
import { RESPONSES } from './golden.test-utils';
import { BackupApiError, BoardDeniedError, BotApiError, CommunityApiError, createApiClient, GamesApiError, NO_GAMES_CACHE, SEASON_SHEETS } from './index';
import {
  boardSnapshot,
  CAST,
  type CastKey,
  createMockApi,
  MOCK_BACKUP,
  MOCK_CONTRACT_CODE,
  MOCK_CSVS,
  MOCK_EPOCH,
  MOCK_LIVE,
  MOCK_SEASON,
  MOCK_SEASON_MANIFEST,
  MOCK_SHEET,
  MOCK_TOURNAMENT,
  MOCK_TOURNAMENT_B,
  MOCK_WORLDCUP,
  mockBoard,
  mockContract,
  type MockControl,
  mockServerLabel,
  officialWorld,
} from './mock/index';

// ─── The sites ───

export const BASE = 'https://api.example.invalid';
export const SITE = 'https://site.example.invalid';
export const BOT = 'https://bot.example.invalid';
export const CHALLONGE = `${SITE}/challonge`;
const NOW = MOCK_EPOCH;
const DAY = 86_400_000;
const iso = (offset: number) => new Date(NOW + offset).toISOString();

// ─── The Worker's answers ───

/** One answer, and where in the Worker it comes from. */
export type Answer = { cite: string; status: number; body: string | null; headers: [string, string][] } | { cite: string; network: true };

const NO_STORE: [string, string] = ['Cache-Control', 'no-store, max-age=0'];
const plain = (cite: string, status: number, body: string | null, headers: [string, string][] = []): Answer => ({ cite, status, body, headers });
const json = (cite: string, status: number, body: unknown, headers: [string, string][] = []): Answer => ({
  cite,
  status,
  body: JSON.stringify(body),
  headers: [['Content-Type', 'application/json'], ...headers],
});
/** An entry of golden.test-utils.ts' RESPONSES, which the Worker sends word for word at `cite`. */
const canned = (cite: string, key: keyof typeof RESPONSES): Answer => {
  const c = RESPONSES[key];
  if (c === 'network') return { cite, network: true };
  return { cite, status: c.status, body: c.body, headers: c.headers ?? [] };
};

/** The catalogue: the Worker's answers the scenarios use, each with its file and line. */
export const W = {
  unauthorized: (cite = 'routes/me.ts (and every authenticated route)') => canned(cite, 'unauthorized401'),
  notFound: (cite = 'router.ts, routes/get.ts') => canned(cite, 'notFound404'),
  methodNotAllowed: () => plain('router.ts', 405, 'Method not allowed'),
  noContent: (cite: string) => plain(cite, 204, null),
  text: plain,
  json,
  /** leaderboard/scope.ts. */
  denial: (code: 'sign_in' | 'reconnect' | 'not_member' | 'unavailable') =>
    canned(
      'leaderboard/scope.ts',
      ({ sign_in: 'signIn401', reconnect: 'reconnect403', not_member: 'notMember403', unavailable: 'unavailable503' } as const)[code],
    ),
  taken: (cite: string) => canned(cite, 'conflict409'),
  notYours: (cite: string) => canned(cite, 'forbidden403'),
};

// ─── The world, as the scenarios expect to find it ───

const U = Object.fromEntries(Object.entries(CAST).map(([k, v]) => [k, v.id])) as Record<CastKey, string>;
const omit = <T extends object>(o: T, ...keys: string[]): Partial<T> => Object.fromEntries(Object.entries(o).filter(([k]) => !keys.includes(k))) as Partial<T>;
const A = MOCK_CSVS.owner;
const B = MOCK_CSVS.member;
const C = MOCK_CSVS.outsider;
const D = MOCK_CSVS.host;
const board = (slug: string) => mockBoard(slug);
const snap = (slug: string) => JSON.parse(board(slug).snapshot) as Record<string, unknown>;

/** A board's card on the Games page, as leaderboard/listing.ts builds it. */
function entry(slug: string, featured = false): Record<string, unknown> {
  const m = board(slug).meta;
  return {
    slug: m.slug,
    title: m.title,
    status: m.status,
    round_count: m.round_count,
    competitor_count: m.competitor_count,
    last_updated_ms: m.last_updated_ms,
    ...(m.server ? { server: m.server } : {}),
    ...(m.accent ? { accent: m.accent } : {}),
    ...(m.format_label ? { format_label: m.format_label } : {}),
    ...(m.season != null ? { season: m.season } : {}),
    ...(featured ? { featured: true } : {}),
  };
}
const queueRow = (slug: string, moderation: string) => ({
  ...entry(slug, moderation === 'featured'),
  display_name: board(slug).meta.display_name,
  visibility: 'public',
  listed: true,
  moderation,
});

/** The djb2 version the Worker gives the alias map (routes/aliases.ts). */
function djb2(value: unknown): string {
  const s = JSON.stringify(value);
  let h = 5381;
  for (let i = 0; i < s.length; i++) h = ((h << 5) + h + s.charCodeAt(i)) >>> 0;
  return h.toString(36);
}
const ALIAS_PLAYERS = [
  { canonical_name: 'player-a', aliases: ['player-a-alt'] },
  { canonical_name: 'player-b', aliases: ['player-bee'] },
  { canonical_name: 'player-c', aliases: [] },
];

const sha256 = (s: string) => createHash('sha256').update(s).digest('hex');
const bytes = (s: string) => new TextEncoder().encode(s).length;
const HEX2 = 'cd'.repeat(32);

const metaUpload = (who: CastKey, extra: Record<string, unknown>) => ({
  schema_version: 1,
  discord_id: U[who],
  display_name: CAST[who].global_name ?? CAST[who].username,
  display_name_source: CAST[who].global_name ? 'discord_global' : 'discord_username',
  username: CAST[who].username,
  ...extra,
});

/** A board meta as publish.ts writes it (the parts these scenarios set). */
const metaPublish = (slug: string, who: CastKey, extra: Record<string, unknown>) => ({
  schema_version: 1,
  slug,
  discord_id: U[who],
  display_name: CAST[who].global_name ?? CAST[who].username,
  title: '',
  status: 'live',
  round_count: 0,
  competitor_count: 0,
  created_ms: NOW,
  last_updated_ms: NOW,
  visibility: 'public',
  ...extra,
});

const BACKUP_ROW = {
  contextId: MOCK_BACKUP.manifest.contextId,
  name: MOCK_BACKUP.manifest.name,
  updatedAt: MOCK_BACKUP.manifest.updatedAt,
  deviceLabel: MOCK_BACKUP.manifest.deviceLabel,
  stats: MOCK_BACKUP.manifest.stats,
  contentHash: MOCK_BACKUP.manifest.contentHash,
  sizeBytes: bytes(JSON.stringify(MOCK_BACKUP.manifest)),
};

const VALID_SETUP = { guildId: MOCK_LIVE.guildId, gameId: MOCK_LIVE.gameId, seasonId: MOCK_LIVE.seasonId, key: MOCK_LIVE.key, salt: MOCK_LIVE.salt };

/** The live round the Worker reads off the bot for spring-cup (leaderboard/live-bot.ts). */
async function liveFeed() {
  const post = async (n: number, who: CastKey, lat: number, lon: number, at: string, verified: boolean, late: boolean) => ({
    id: `entry-${n}`,
    player: await livePlayerId(U[who], MOCK_LIVE.salt),
    name: CAST[who].global_name ?? CAST[who].username,
    lat,
    lon,
    at,
    verified,
    late,
  });
  return {
    asOf: NOW,
    round: {
      id: 'round-2',
      title: 'Round 2',
      status: 'open',
      closesAt: iso(DAY),
      targets: [{ type: 'point', at: { lat: 41.8902, lon: 12.4922 } }],
      posts: [
        await post(2, 'member', 41.95, 12.55, iso(-5 * 3_600_000), true, false),
        await post(3, 'outsider', 42.2, 12.9, iso(-4 * 3_600_000), false, false),
        await post(5, 'host', 41.7, 12.2, iso(-2 * 3_600_000), false, true),
      ],
    },
  };
}

// ─── Scenarios ───

/** What a subject lets a scenario change before (or during) its calls. */
export interface Arranger {
  /** The Worker's clock moves on. */
  advance(ms: number): void;
  /** Discord can't say who's in which server (`/users/@me/guilds` fails). */
  discordGuildsUnavailable(): void;
  /** The signed-in person's session has no `guilds` scope. */
  noGuildsScope(): void;
  /** The signed-in person's access token stops working at Discord; its refresh token still works. */
  expireToken(): void;
  /** The session is revoked: neither its token nor its refresh token works. */
  revokeSession(): void;
  /** The signed-in person's token was issued to another Discord app. */
  foreignToken(): void;
  /** The official API answers this way (`official GET /rounds/:game` …), `times` times. */
  upstream(route: string, fault: { status: number; body: string } | 'network', times: number): void;
  /** The TPG bot can't be reached. */
  botUnreachable(): void;
}

export interface ActContext {
  /** The signed-in person's token, or null. */
  token: string | null;
  /** Their Discord refresh token, or null. */
  refreshToken: string | null;
  /** Another cast member's token, for a call made as them. */
  tokenOf(who: CastKey): string;
  arrange: Arranger;
}

/** A request the double expects: the method, then the path under the Worker (query included), or a service's own. */
export interface Exchange {
  expect: string;
  /** The answer, or how to build it (the live round's player ids are an HMAC). */
  answer: Answer | (() => Promise<Answer>);
}

export type Outcome = { value: unknown } | { error: Record<string, unknown> };

export interface Scenario {
  name: string;
  /** Who is signed in. Default: nobody. */
  as?: CastKey;
  arrange?: (a: Arranger) => void;
  /** The scripted double's exchanges, in order. */
  script: Exchange[];
  act: (api: ApiClient, ctx: ActContext) => Promise<unknown>;
  expect: Outcome | (() => Promise<Outcome>);
  /** It waits out the client's real retry delays (seconds): run once per subject, not in the repeated runs. */
  slow?: true;
}

const err = (cls: string, message: string, extra: Record<string, unknown> = {}): Outcome => ({ error: { class: cls, message, ...extra } });
const value = (v: unknown): Outcome => ({ value: v });
const x = (expect: string, answer: Exchange['answer']): Exchange => ({ expect, answer });

const CSV_SAMPLE = { csv: 'lat,lng\n1,2\n', point_count: 1, countries: [], continents: [] };
const contractB = () => buildContract({ drawTimeUtc: '2030-01-01T00:00:00Z', seed: 'contract suite', generation: mockContract().generation });

export function scenarios(): Scenario[] {
  return [
    // ─── Community CSVs ───
    {
      name: 'csvs: signed out, only public CSVs, newest first, their server tags removed',
      script: [x('GET /csvs', W.json('routes/list.ts', 200, [omit(A.meta, 'server'), omit(D.meta, 'server')], [NO_STORE]))],
      act: (api) => api.community.listCsvs(),
      expect: value([omit(A.meta, 'server'), omit(D.meta, 'server')]),
    },
    {
      name: "csvs: a member sees their own in full, and a server tag only for a server they're in",
      as: 'member',
      script: [x('GET /csvs', W.json('routes/list.ts', 200, [A.meta, B.meta, omit(D.meta, 'server')], [NO_STORE]))],
      act: (api, c) => api.community.listCsvs(c.token),
      expect: value([A.meta, B.meta, omit(D.meta, 'server')]),
    },
    {
      name: "csvs: on someone's allow list you see their CSV, never the list",
      as: 'owner',
      script: [x('GET /csvs', W.json('routes/list.ts', 200, [A.meta, omit(B.meta, 'allowed_users'), D.meta], [NO_STORE]))],
      act: (api, c) => api.community.listCsvs(c.token),
      expect: value([A.meta, omit(B.meta, 'allowed_users'), D.meta]),
    },
    {
      name: 'csvs: a private CSV is a 404 to anyone else (null)',
      as: 'member',
      script: [x(`GET /csvs/${U.outsider}/meta`, W.notFound('routes/get.ts'))],
      act: (api, c) => api.community.getMeta(U.outsider, c.token),
      expect: value(null),
    },
    {
      name: 'csvs: its owner reads a private CSV',
      as: 'outsider',
      script: [x(`GET /csvs/${U.outsider}`, W.text('routes/get.ts', 200, C.csv, [['Content-Type', 'text/csv; charset=utf-8'], NO_STORE]))],
      act: (api, c) => api.community.getCsv(U.outsider, c.token),
      expect: value(C.csv),
    },
    {
      name: "csvs: an id the Worker can't use is a 404 (null)",
      script: [x('GET /csvs/a%20b/meta', W.notFound('routes/get.ts'))],
      act: (api) => api.community.getMeta('a b'),
      expect: value(null),
    },
    {
      name: 'csvs: the id "me" meets /csvs/me first: 405',
      script: [x('GET /csvs/me', W.methodNotAllowed())],
      act: (api) => api.community.getCsv('me'),
      expect: err('CommunityApiError', 'Get csv failed: 405', { status: 405 }),
    },
    {
      name: 'me: the account behind a token',
      as: 'member',
      script: [x('GET /me', W.json('routes/me.ts', 200, { discord_id: U.member, username: 'player-b', global_name: null, avatar: null }))],
      act: (api, c) => api.community.getCurrentUser(c.token),
      expect: value({ discord_id: U.member, username: 'player-b', global_name: null, avatar: null }),
    },
    {
      name: "me: a token Discord won't take is a 401 (null)",
      as: 'member',
      arrange: (a) => a.expireToken(),
      script: [x('GET /me', W.unauthorized('routes/me.ts'))],
      act: (api, c) => api.community.getCurrentUser(c.token),
      expect: value(null),
    },
    {
      name: 'upload: canonicalised (BOM, CRLF, a formula cell), the stats tidied, the name from Discord',
      as: 'admin',
      script: [
        x(
          'PUT /csvs/me',
          W.json(
            'routes/upload.ts',
            200,
            metaUpload('admin', {
              point_count: 1,
              countries: ['FR', 'IT'],
              country_count: 2,
              continents: ['EU'],
              continent_count: 1,
              last_updated_ms: NOW,
              visibility: 'public',
            }),
          ),
        ),
        x(
          `GET /csvs/${U.admin}`,
          W.text('routes/get.ts', 200, "lat,lng,name\n48.8584,2.2945,'=cmd\n", [['Content-Type', 'text/csv; charset=utf-8'], NO_STORE]),
        ),
      ],
      act: async (api, c) => ({
        meta: await api.community.uploadCsv(
          { csv: '\uFEFFlat,lng,name\r\n48.8584,2.2945,=cmd\r\n', point_count: 99, countries: ['fr', ' it ', 'fr'], continents: ['eu'] },
          c.token!,
        ),
        csv: await api.community.getCsv(U.admin),
      }),
      expect: value({
        meta: metaUpload('admin', {
          point_count: 1,
          countries: ['FR', 'IT'],
          country_count: 2,
          continents: ['EU'],
          continent_count: 1,
          last_updated_ms: NOW,
          visibility: 'public',
        }),
        csv: "lat,lng,name\n48.8584,2.2945,'=cmd\n",
      }),
    },
    {
      name: 'upload: again within 5 s is a 429 with Retry-After',
      as: 'owner',
      script: [
        x(
          'PUT /csvs/me',
          W.json(
            'routes/upload.ts',
            200,
            metaUpload('owner', {
              point_count: 1,
              countries: [],
              country_count: 0,
              continents: [],
              continent_count: 0,
              last_updated_ms: NOW,
              visibility: 'public',
              server: 'guild-a',
            }),
          ),
        ),
        x('PUT /csvs/me', W.text('routes/upload.ts', 429, 'Too many uploads — slow down', [['Retry-After', '5']])),
      ],
      act: async (api, c) => {
        await api.community.uploadCsv(CSV_SAMPLE, c.token!);
        return api.community.uploadCsv(CSV_SAMPLE, c.token!);
      },
      expect: err('CommunityApiError', 'Upload failed: 429 — Too many uploads — slow down', { status: 429, retryAfterMs: 5000 }),
    },
    {
      name: 'upload: a latitude out of range is a 400 that names the row',
      as: 'admin',
      script: [x('PUT /csvs/me', W.text('routes/upload.ts, lib/canonicalize.ts', 400, 'Invalid CSV: Row 2: lat 91 is outside [-90, 90]'))],
      act: (api, c) => api.community.uploadCsv({ ...CSV_SAMPLE, csv: 'lat,lng\n91,2\n' }, c.token!),
      expect: err('CommunityApiError', 'Upload failed: 400 — Invalid CSV: Row 2: lat 91 is outside [-90, 90]', { status: 400 }),
    },
    {
      name: "upload: an allow list that isn't Discord ids is a 400",
      as: 'admin',
      script: [x('PUT /csvs/me', W.text('routes/upload.ts, lib/validate-permissions.ts', 400, 'invalid Discord ID: player-b'))],
      act: (api, c) => api.community.uploadCsv({ ...CSV_SAMPLE, visibility: 'list', allowed_users: ['player-b'] }, c.token!),
      expect: err('CommunityApiError', 'Upload failed: 400 — invalid Discord ID: player-b', { status: 400 }),
    },
    {
      name: 'upload: a replace that says nothing of sharing keeps a private CSV private',
      as: 'outsider',
      script: [
        x(
          'PUT /csvs/me',
          W.json(
            'routes/upload.ts',
            200,
            metaUpload('outsider', {
              point_count: 1,
              countries: ['JP'],
              country_count: 1,
              continents: ['AS'],
              continent_count: 1,
              last_updated_ms: NOW,
              visibility: 'private',
            }),
          ),
        ),
      ],
      act: (api, c) => api.community.uploadCsv({ csv: C.csv, point_count: 1, countries: ['JP'], continents: ['AS'] }, c.token!),
      expect: value(
        metaUpload('outsider', {
          point_count: 1,
          countries: ['JP'],
          country_count: 1,
          continents: ['AS'],
          continent_count: 1,
          last_updated_ms: NOW,
          visibility: 'private',
        }),
      ),
    },
    {
      name: "upload: a token Discord won't take is a 401",
      as: 'member',
      arrange: (a) => a.expireToken(),
      script: [x('PUT /csvs/me', W.unauthorized('routes/upload.ts'))],
      act: (api, c) => api.community.uploadCsv(CSV_SAMPLE, c.token!),
      expect: err('CommunityApiError', 'Upload failed: 401 — Unauthorized', { status: 401 }),
    },
    {
      name: 'patch: nothing published yet is a 404',
      as: 'admin',
      script: [x('PATCH /csvs/me', W.text('routes/patch-meta.ts', 404, 'No CSV published yet'))],
      act: (api, c) => api.community.patchMeta({ visibility: 'private' }, c.token!),
      expect: err('CommunityApiError', 'Patch failed: 404 — No CSV published yet', { status: 404 }),
    },
    {
      name: 'patch: going private drops the allow list',
      as: 'member',
      script: [
        x(
          'PATCH /csvs/me',
          W.json('routes/patch-meta.ts', 200, { ...omit(B.meta, 'allowed_users'), visibility: 'private' }, [['Cache-Control', 'private, no-store']]),
        ),
      ],
      act: (api, c) => api.community.patchMeta({ visibility: 'private' }, c.token!),
      expect: value({ ...omit(B.meta, 'allowed_users'), visibility: 'private' }),
    },
    {
      name: "patch: tagging a server you're not in is a 403",
      as: 'member',
      script: [x('PATCH /csvs/me', W.text('routes/patch-meta.ts (a registry id, D72)', 403, "You're not in SERVER-B, so you can't tag your CSV with it"))],
      act: (api, c) => api.community.patchMeta({ server: 'guild-b' }, c.token!),
      expect: err('CommunityApiError', "Patch failed: 403 — You're not in SERVER-B, so you can't tag your CSV with it", { status: 403 }),
    },
    {
      name: 'patch: without the guilds scope, reconnect (403)',
      as: 'member',
      arrange: (a) => a.noGuildsScope(),
      script: [x('PATCH /csvs/me', W.text('routes/patch-meta.ts (a registry id, D72)', 403, 'Reconnect Discord so I can check which servers you are in'))],
      act: (api, c) => api.community.patchMeta({ server: 'guild-a' }, c.token!),
      expect: err('CommunityApiError', 'Patch failed: 403 — Reconnect Discord so I can check which servers you are in', { status: 403 }),
    },
    {
      name: "patch: Discord can't say: a 503 (the client doesn't read its Retry-After)",
      as: 'member',
      arrange: (a) => a.discordGuildsUnavailable(),
      script: [
        x(
          'PATCH /csvs/me',
          W.text('routes/patch-meta.ts (a registry id, D72)', 503, "Couldn't check your Discord servers just now — try again in a moment", [
            ['Retry-After', '5'],
          ]),
        ),
      ],
      act: (api, c) => api.community.patchMeta({ server: 'guild-a' }, c.token!),
      expect: err('CommunityApiError', "Patch failed: 503 — Couldn't check your Discord servers just now — try again in a moment", { status: 503 }),
    },
    {
      name: 'delete: the CSV goes, and deleting again is fine',
      as: 'owner',
      script: [
        x('DELETE /csvs/me', W.noContent('routes/delete.ts')),
        x(`GET /csvs/${U.owner}/meta`, W.notFound('routes/get.ts')),
        x('DELETE /csvs/me', W.noContent('routes/delete.ts')),
      ],
      act: async (api, c) => [await api.community.deleteCsv(c.token!), await api.community.getMeta(U.owner, c.token), await api.community.deleteCsv(c.token!)],
      expect: value([undefined, null, undefined]),
    },
    {
      name: 'aliases: signed in, the map with its version and no ids',
      as: 'member',
      script: [
        x(
          'GET /aliases',
          W.json('routes/aliases.ts', 200, { version: djb2(ALIAS_PLAYERS), players: ALIAS_PLAYERS }, [['Cache-Control', 'private, max-age=3600']]),
        ),
      ],
      act: (api, c) => api.community.getAliases(c.token!),
      expect: value({ version: djb2(ALIAS_PLAYERS), players: ALIAS_PLAYERS }),
    },
    {
      name: "aliases: a token Discord won't take is a 401 (null)",
      as: 'member',
      arrange: (a) => a.expireToken(),
      script: [x('GET /aliases', W.unauthorized('routes/aliases.ts'))],
      act: (api, c) => api.community.getAliases(c.token!),
      expect: value(null),
    },

    // ─── Published boards ───
    {
      name: 'board: one in no server, signed out',
      script: [
        x('GET /leaderboards/open-cup', W.text('leaderboard/get.ts', 200, board('open-cup').snapshot, [['Content-Type', 'application/json'], NO_STORE])),
      ],
      act: (api) => api.leaderboards.get('open-cup'),
      expect: value(snap('open-cup')),
    },
    {
      name: "board: a server's board, signed out: sign in",
      script: [x('GET /leaderboards/spring-cup', W.denial('sign_in'))],
      act: (api) => api.leaderboards.get('spring-cup'),
      expect: err('BoardDeniedError', 'This board belongs to a Discord server. Sign in so I can check you are in it.', { status: 401, reason: 'sign_in' }),
    },
    {
      name: 'board: without the guilds scope: reconnect',
      as: 'noScope',
      script: [x('GET /leaderboards/spring-cup', W.denial('reconnect'))],
      act: (api, c) => api.leaderboards.get('spring-cup', c.token),
      expect: err('BoardDeniedError', 'Reconnect Discord so I can check which servers you are in.', { status: 403, reason: 'reconnect' }),
    },
    {
      name: 'board: not in its server: not a member',
      as: 'outsider',
      script: [x('GET /leaderboards/spring-cup', W.denial('not_member'))],
      act: (api, c) => api.leaderboards.get('spring-cup', c.token),
      expect: err('BoardDeniedError', "This board belongs to a Discord server you're not in.", { status: 403, reason: 'not_member' }),
    },
    {
      name: "board: Discord can't say: Load failed: 503 (the client doesn't read that denial)",
      as: 'member',
      arrange: (a) => a.discordGuildsUnavailable(),
      script: [x('GET /leaderboards/spring-cup', W.denial('unavailable'))],
      act: (api, c) => api.leaderboards.get('spring-cup', c.token),
      expect: err('CommunityApiError', 'Load failed: 503', { status: 503 }),
    },
    {
      name: "board: a moderator sees a server's board without being in it",
      as: 'admin',
      script: [
        x(
          'GET /leaderboards/spring-cup',
          W.text('leaderboard/get.ts, leaderboard/scope.ts', 200, board('spring-cup').snapshot, [['Content-Type', 'application/json'], NO_STORE]),
        ),
      ],
      act: (api, c) => api.leaderboards.get('spring-cup', c.token),
      expect: value(snap('spring-cup')),
    },
    {
      name: "board: someone else's private board is a 404 (null)",
      as: 'member',
      script: [x('GET /leaderboards/hidden-cup', W.notFound('leaderboard/get.ts'))],
      act: (api, c) => api.leaderboards.get('hidden-cup', c.token),
      expect: value(null),
    },
    {
      name: 'board: on its allow list',
      as: 'member',
      script: [
        x('GET /leaderboards/list-cup', W.text('leaderboard/get.ts', 200, board('list-cup').snapshot, [['Content-Type', 'application/json'], NO_STORE])),
      ],
      act: (api, c) => api.leaderboards.get('list-cup', c.token),
      expect: value(snap('list-cup')),
    },
    {
      name: 'meta: its owner gets all of it, and whether it is on the Games page',
      as: 'owner',
      script: [x('GET /leaderboards/spring-cup/meta', W.json('leaderboard/get.ts', 200, { ...board('spring-cup').meta, on_games: true }, [NO_STORE]))],
      act: (api, c) => api.leaderboards.getMeta('spring-cup', c.token),
      expect: value({ ...board('spring-cup').meta, on_games: true }),
    },
    {
      name: 'meta: anyone else, without the owner, the allow list or the toggle clock',
      as: 'member',
      script: [
        x(
          'GET /leaderboards/spring-cup/meta',
          W.json('leaderboard/get.ts', 200, omit(board('spring-cup').meta, 'discord_id', 'allowed_users', 'listing_toggled_ms'), [NO_STORE]),
        ),
      ],
      act: (api, c) => api.leaderboards.getMeta('spring-cup', c.token),
      expect: value(omit(board('spring-cup').meta, 'discord_id', 'allowed_users', 'listing_toggled_ms')),
    },
    {
      name: "kml: a member reads the board's KML",
      as: 'member',
      script: [
        x(
          'GET /leaderboards/spring-cup.kml',
          W.text('leaderboard/get.ts', 200, board('spring-cup').kml, [
            ['Content-Type', 'application/vnd.google-earth.kml+xml; charset=utf-8'],
            ['Content-Disposition', 'attachment; filename="spring-cup.kml"'],
            NO_STORE,
          ]),
        ),
      ],
      act: (api, c) => api.leaderboards.getKml('spring-cup', c.token),
      expect: value(board('spring-cup').kml),
    },
    {
      name: 'loadSnapshot: refused, as the board page shows it',
      as: 'outsider',
      script: [x('GET /leaderboards/spring-cup', W.denial('not_member'))],
      act: (api) => api.leaderboards.loadSnapshot('spring-cup'),
      expect: value({ status: 'denied', reason: 'not_member' }),
    },
    {
      name: "loadBoardVersion: the board's last publish",
      as: 'member',
      script: [
        x(
          'GET /leaderboards/spring-cup/meta',
          W.json('leaderboard/get.ts', 200, omit(board('spring-cup').meta, 'discord_id', 'allowed_users', 'listing_toggled_ms'), [NO_STORE]),
        ),
      ],
      act: (api) => api.leaderboards.loadBoardVersion('spring-cup'),
      expect: value(board('spring-cup').meta.last_updated_ms),
    },
    {
      name: 'publish: a new board, into a server by its alias, stored under its label',
      as: 'member',
      script: [
        x(
          'PUT /leaderboards/new-cup',
          W.json(
            'leaderboard/publish.ts',
            200,
            metaPublish('new-cup', 'member', { title: 'New Cup', status: 'final', round_count: 3, server: 'SERVER-A', format_label: 'Gauntlet', season: 2 }),
          ),
        ),
        x(
          'GET /leaderboards/new-cup/meta',
          W.json(
            'leaderboard/get.ts',
            200,
            {
              ...metaPublish('new-cup', 'member', {
                title: 'New Cup',
                status: 'final',
                round_count: 3,
                server: 'SERVER-A',
                format_label: 'Gauntlet',
                season: 2,
              }),
              on_games: false,
            },
            [NO_STORE],
          ),
        ),
      ],
      act: async (api, c) => ({
        published: await api.leaderboards.publish(
          'new-cup',
          {
            title: '  New Cup  ',
            snapshot: boardSnapshot('New Cup', 'final', ['player-a', 'player-b'], 1) as never,
            status: 'final',
            server: 'server-a-cord',
            accent: '#22C55E',
            format_label: ' Gauntlet ',
            season: 2.7,
            round_count: 3.9,
            competitor_count: -1,
          },
          c.token!,
        ),
        read: await api.leaderboards.getMeta('new-cup', c.token),
      }),
      expect: value({
        published: metaPublish('new-cup', 'member', {
          title: 'New Cup',
          status: 'final',
          round_count: 3,
          server: 'SERVER-A',
          format_label: 'Gauntlet',
          season: 2,
        }),
        read: {
          ...metaPublish('new-cup', 'member', { title: 'New Cup', status: 'final', round_count: 3, server: 'SERVER-A', format_label: 'Gauntlet', season: 2 }),
          on_games: false,
        },
      }),
    },
    {
      name: "publish: someone else's slug is a 409",
      as: 'member',
      script: [x('PUT /leaderboards/pending-cup', W.taken('leaderboard/publish.ts'))],
      act: (api, c) => api.leaderboards.publish('pending-cup', { title: 'Mine', snapshot: boardSnapshot('Mine', 'live', ['player-b'], 1) as never }, c.token!),
      expect: err('CommunityApiError', '409 — That leaderboard URL is already taken', { status: 409 }),
    },
    {
      name: "publish: a slug the Worker can't use is a 400",
      as: 'member',
      script: [x('PUT /leaderboards/New%20Cup', W.text('leaderboard/publish.ts', 400, 'Invalid slug — use 2–49 lowercase letters, digits or hyphens'))],
      act: (api, c) =>
        api.leaderboards.publish('New Cup', { title: 'New Cup', snapshot: boardSnapshot('New Cup', 'live', ['player-b'], 1) as never }, c.token!),
      expect: err('CommunityApiError', '400 — Invalid slug — use 2–49 lowercase letters, digits or hyphens', { status: 400 }),
    },
    {
      name: 'publish: again within 3 s is a 429 with Retry-After',
      as: 'owner',
      script: [
        x(
          'PUT /leaderboards/open-cup',
          W.json(
            'leaderboard/publish.ts',
            200,
            metaPublish('open-cup', 'owner', { title: 'Open Cup', status: 'final', created_ms: board('open-cup').meta.created_ms }),
          ),
        ),
        x('PUT /leaderboards/open-cup', W.text('leaderboard/publish.ts', 429, 'Publishing too fast — slow down', [['Retry-After', '3']])),
      ],
      act: async (api, c) => {
        const payload = { title: 'Open Cup', snapshot: boardSnapshot('Open Cup', 'final', ['player-a'], 1) as never, status: 'final' as const };
        await api.leaderboards.publish('open-cup', payload, c.token!);
        return api.leaderboards.publish('open-cup', payload, c.token!);
      },
      expect: err('CommunityApiError', '429 — Publishing too fast — slow down', { status: 429, retryAfterMs: 3000 }),
    },
    {
      name: "publish: into a server you're not in is a 403",
      as: 'member',
      script: [x('PUT /leaderboards/new-cup', W.text('leaderboard/publish.ts', 403, "You're not in SERVER-B, so you can't publish a board to it"))],
      act: (api, c) =>
        api.leaderboards.publish(
          'new-cup',
          { title: 'New Cup', snapshot: boardSnapshot('New Cup', 'live', ['player-b'], 1) as never, server: 'SERVER-B' },
          c.token!,
        ),
      expect: err('CommunityApiError', "403 — You're not in SERVER-B, so you can't publish a board to it", { status: 403 }),
    },
    {
      name: "publish: a server the Worker doesn't know is a 400",
      as: 'member',
      script: [x('PUT /leaderboards/new-cup', W.text('leaderboard/publish.ts', 400, 'Unknown Discord server "NOWHERE"'))],
      act: (api, c) =>
        api.leaderboards.publish(
          'new-cup',
          { title: 'New Cup', snapshot: boardSnapshot('New Cup', 'live', ['player-b'], 1) as never, server: 'NOWHERE' },
          c.token!,
        ),
      expect: err('CommunityApiError', '400 — Unknown Discord server "NOWHERE"', { status: 400 }),
    },
    {
      name: 'publish: no title is a 400',
      as: 'member',
      script: [x('PUT /leaderboards/new-cup', W.text('leaderboard/publish.ts', 400, 'Missing "title"'))],
      act: (api, c) => api.leaderboards.publish('new-cup', { title: '   ', snapshot: boardSnapshot('New Cup', 'live', ['player-b'], 1) as never }, c.token!),
      expect: err('CommunityApiError', '400 — Missing "title"', { status: 400 }),
    },
    {
      name: 'publish: a board an admin ended stays final, and so does its snapshot',
      as: 'host',
      script: [
        x(
          'PUT /leaderboards/winter-cup',
          W.json(
            'leaderboard/publish.ts',
            200,
            metaPublish('winter-cup', 'host', {
              title: 'Winter Cup',
              status: 'final',
              created_ms: board('winter-cup').meta.created_ms,
              listed: true,
              admin_final: true,
              server: 'SERVER-A',
            }),
          ),
        ),
        x(
          'GET /leaderboards/winter-cup',
          W.text('leaderboard/get.ts', 200, JSON.stringify({ ...boardSnapshot('Winter Cup', 'live', ['player-f'], 1), status: 'final' }), [
            ['Content-Type', 'application/json'],
            NO_STORE,
          ]),
        ),
      ],
      act: async (api, c) => {
        const meta = await api.leaderboards.publish(
          'winter-cup',
          { title: 'Winter Cup', snapshot: boardSnapshot('Winter Cup', 'live', ['player-f'], 1) as never, status: 'live', server: 'SERVER-A' },
          c.token!,
        );
        const s = (await api.leaderboards.get('winter-cup', c.token)) as { status?: string } | null;
        return { meta, snapshotStatus: s?.status };
      },
      expect: value({
        meta: metaPublish('winter-cup', 'host', {
          title: 'Winter Cup',
          status: 'final',
          created_ms: board('winter-cup').meta.created_ms,
          listed: true,
          admin_final: true,
          server: 'SERVER-A',
        }),
        snapshotStatus: 'final',
      }),
    },
    {
      name: 'rename: the board moves, and its old slug is gone',
      as: 'owner',
      script: [
        x('POST /leaderboards/open-cup/rename', W.json('leaderboard/rename.ts', 200, { ...board('open-cup').meta, slug: 'moved-cup' })),
        x('GET /leaderboards/open-cup/meta', W.notFound('leaderboard/get.ts')),
      ],
      act: async (api, c) => ({
        moved: await api.leaderboards.rename('open-cup', 'Moved-Cup', c.token!),
        old: await api.leaderboards.getMeta('open-cup', c.token),
      }),
      expect: value({ moved: { ...board('open-cup').meta, slug: 'moved-cup' }, old: null }),
    },
    {
      name: 'rename: onto a slug in use is a 409',
      as: 'owner',
      script: [x('POST /leaderboards/open-cup/rename', W.taken('leaderboard/rename.ts'))],
      act: (api, c) => api.leaderboards.rename('open-cup', 'spring-cup', c.token!),
      expect: err('CommunityApiError', '409 — That leaderboard URL is already taken', { status: 409 }),
    },
    {
      name: "rename: someone else's board is a 403",
      as: 'member',
      script: [x('POST /leaderboards/pending-cup/rename', W.notYours('leaderboard/rename.ts'))],
      act: (api, c) => api.leaderboards.rename('pending-cup', 'x-cup', c.token!),
      expect: err('CommunityApiError', '403 — Not your leaderboard', { status: 403 }),
    },
    {
      name: "remove: someone else's board: Delete failed: 403",
      as: 'member',
      script: [x('DELETE /leaderboards/pending-cup', W.notYours('leaderboard/delete.ts'))],
      act: (api, c) => api.leaderboards.remove('pending-cup', c.token!),
      expect: err('CommunityApiError', 'Delete failed: 403', { status: 403 }),
    },
    {
      name: "remove: a board that isn't there is fine",
      as: 'member',
      script: [x('DELETE /leaderboards/no-such-cup', W.noContent('leaderboard/delete.ts'))],
      act: (api, c) => api.leaderboards.remove('no-such-cup', c.token!),
      expect: value(undefined),
    },

    // ─── The Games-page directory and its moderation ───
    {
      name: 'directory: signed out, empty',
      script: [x('GET /games-directory', W.text('leaderboard/listing.ts', 200, '[]', [['Content-Type', 'application/json'], NO_STORE]))],
      act: (api) => api.leaderboards.directory(null),
      expect: value([]),
    },
    {
      name: "directory: a member sees their server's approved boards",
      as: 'member',
      script: [x('GET /games-directory', W.json('leaderboard/listing.ts', 200, [entry('spring-cup'), entry('winter-cup')], [NO_STORE]))],
      act: (api, c) => api.leaderboards.directory(c.token),
      expect: value([entry('spring-cup'), entry('winter-cup')]),
    },
    {
      name: 'directory: in two servers, a featured board first',
      as: 'owner',
      script: [
        x('GET /games-directory', W.json('leaderboard/listing.ts', 200, [entry('autumn-cup', true), entry('spring-cup'), entry('winter-cup')], [NO_STORE])),
      ],
      act: (api, c) => api.leaderboards.directory(c.token),
      expect: value([entry('autumn-cup', true), entry('spring-cup'), entry('winter-cup')]),
    },
    {
      name: 'directory: without the guilds scope, empty',
      as: 'noScope',
      script: [x('GET /games-directory', W.text('leaderboard/listing.ts', 200, '[]', [['Content-Type', 'application/json'], NO_STORE]))],
      act: (api, c) => api.leaderboards.directory(c.token),
      expect: value([]),
    },
    {
      name: "directory: Discord can't say: Directory failed: 503",
      as: 'member',
      arrange: (a) => a.discordGuildsUnavailable(),
      script: [x('GET /games-directory', W.text('leaderboard/listing.ts', 503, "Couldn't check your Discord servers just now", [['Retry-After', '5']]))],
      act: (api, c) => api.leaderboards.directory(c.token),
      expect: err('CommunityApiError', 'Directory failed: 503', { status: 503 }),
    },
    {
      name: "listing: a private board can't be listed",
      as: 'owner',
      script: [x('POST /leaderboards/hidden-cup/listing', W.text('leaderboard/listing.ts', 400, 'Only public boards can be listed on the Games page'))],
      act: (api, c) => api.leaderboards.setListed('hidden-cup', true, c.token!),
      expect: err('CommunityApiError', '400 — Only public boards can be listed on the Games page', { status: 400 }),
    },
    {
      name: "listing: a board in no server can't be listed",
      as: 'owner',
      script: [
        x(
          'POST /leaderboards/open-cup/listing',
          W.text('leaderboard/listing.ts', 400, 'Publish this board to a Discord server first: the Games page is grouped by server'),
        ),
      ],
      act: (api, c) => api.leaderboards.setListed('open-cup', true, c.token!),
      expect: err('CommunityApiError', '400 — Publish this board to a Discord server first: the Games page is grouped by server', { status: 400 }),
    },
    {
      name: "listing: withdraw, then ask again at once: a 429 (the client doesn't read its Retry-After)",
      as: 'owner',
      script: [
        x(
          'POST /leaderboards/spring-cup/listing',
          W.json('leaderboard/listing.ts', 200, { ...omit(board('spring-cup').meta, 'listed'), listing_toggled_ms: NOW }),
        ),
        x(
          'POST /leaderboards/spring-cup/listing',
          W.text('leaderboard/listing.ts', 429, 'Changing the listing too fast — wait a moment', [['Retry-After', '60']]),
        ),
      ],
      act: async (api, c) => {
        await api.leaderboards.setListed('spring-cup', false, c.token!);
        return api.leaderboards.setListed('spring-cup', true, c.token!);
      },
      expect: err('CommunityApiError', '429 — Changing the listing too fast — wait a moment', { status: 429 }),
    },
    {
      name: 'admin: the moderation queue is for moderators',
      as: 'member',
      script: [x('GET /admin/listing', W.text('leaderboard/listing.ts', 403, 'Forbidden'))],
      act: (api, c) => api.leaderboards.adminListing(c.token!),
      expect: err('CommunityApiError', 'Admin listing failed: 403', { status: 403 }),
    },
    {
      name: 'admin: the queue, pending first, then the freshest',
      as: 'admin',
      script: [
        x(
          'GET /admin/listing',
          W.json(
            'leaderboard/listing.ts',
            200,
            [
              queueRow('pending-cup', 'pending'),
              queueRow('spring-cup', 'approved'),
              queueRow('muted-cup', 'hidden'),
              queueRow('winter-cup', 'approved'),
              queueRow('autumn-cup', 'featured'),
            ],
            [NO_STORE],
          ),
        ),
      ],
      act: (api, c) => api.leaderboards.adminListing(c.token!),
      expect: value([
        queueRow('pending-cup', 'pending'),
        queueRow('spring-cup', 'approved'),
        queueRow('muted-cup', 'hidden'),
        queueRow('winter-cup', 'approved'),
        queueRow('autumn-cup', 'featured'),
      ]),
    },
    {
      // D74: another app's token signs nobody in, on every route (the Worker's lib/auth.ts), so
      // it's the 401 of any token Discord won't take.
      name: 'admin: a token issued to another app is refused',
      as: 'admin',
      arrange: (a) => a.foreignToken(),
      script: [x('GET /admin/listing', W.unauthorized('leaderboard/listing.ts (D74: lib/auth.ts takes no token another app was issued)'))],
      act: (api, c) => api.leaderboards.adminListing(c.token!),
      expect: err('CommunityApiError', 'Admin listing failed: 401', { status: 401 }),
    },
    {
      name: 'moderate: an approved board joins the directory',
      as: 'admin',
      script: [
        x('POST /admin/listing/pending-cup', W.json('leaderboard/listing.ts', 200, { slug: 'pending-cup', moderation: 'approved' })),
        x('GET /games-directory', W.json('leaderboard/listing.ts', 200, [entry('spring-cup'), entry('pending-cup'), entry('winter-cup')], [NO_STORE])),
      ],
      act: async (api, c) => ({
        moderation: await api.leaderboards.moderate('pending-cup', 'approve', c.token!),
        directory: await api.leaderboards.directory(c.tokenOf('member')),
      }),
      expect: value({ moderation: 'approved', directory: [entry('spring-cup'), entry('pending-cup'), entry('winter-cup')] }),
    },
    {
      name: 'moderate: no board at that slug is a 404',
      as: 'admin',
      script: [x('POST /admin/listing/no-such-cup', W.text('leaderboard/listing.ts', 404, 'No board at that slug'))],
      act: (api, c) => api.leaderboards.moderate('no-such-cup', 'hide', c.token!),
      expect: err('CommunityApiError', '404 — No board at that slug', { status: 404 }),
    },
    {
      name: 'admin status: ending a board ends its snapshot too',
      as: 'admin',
      script: [
        x('POST /admin/leaderboards/spring-cup/status', W.json('leaderboard/listing.ts', 200, { slug: 'spring-cup', status: 'final' })),
        x(
          'GET /leaderboards/spring-cup',
          W.text('leaderboard/listing.ts, leaderboard/get.ts', 200, JSON.stringify({ ...snap('spring-cup'), status: 'final' }), [
            ['Content-Type', 'application/json'],
            NO_STORE,
          ]),
        ),
      ],
      act: async (api, c) => ({
        status: await api.leaderboards.adminSetStatus('spring-cup', 'final', c.token!),
        snapshot: ((await api.leaderboards.get('spring-cup', c.token)) as { status?: string } | null)?.status,
      }),
      expect: value({ status: 'final', snapshot: 'final' }),
    },

    // ─── The live round ───
    {
      name: "live: a member of the game's server gets the round in play",
      as: 'member',
      script: [x('GET /leaderboards/spring-cup/live', async () => W.json('leaderboard/live.ts, leaderboard/live-bot.ts', 200, await liveFeed(), [NO_STORE]))],
      act: (api) => api.leaderboards.loadLiveFeed('spring-cup'),
      expect: async () => value({ status: 'ok', feed: await liveFeed() }),
    },
    {
      name: 'live: not in the server: refused',
      as: 'outsider',
      script: [x('GET /leaderboards/spring-cup/live', W.denial('not_member'))],
      act: (api) => api.leaderboards.loadLiveFeed('spring-cup'),
      expect: value({ status: 'refused' }),
    },
    {
      name: 'live: a board without it: refused (404)',
      as: 'member',
      script: [x('GET /leaderboards/winter-cup/live', W.text('leaderboard/live.ts', 404, 'Not found', [NO_STORE]))],
      act: (api) => api.leaderboards.loadLiveFeed('winter-cup'),
      expect: value({ status: 'refused' }),
    },
    {
      name: "live: a moderator who isn't in the game's server: refused",
      as: 'admin',
      script: [x('GET /leaderboards/spring-cup/live', W.denial('not_member'))],
      act: (api) => api.leaderboards.loadLiveFeed('spring-cup'),
      expect: value({ status: 'refused' }),
    },
    {
      name: "live: Discord can't say: unreachable, try again later",
      as: 'member',
      arrange: (a) => a.discordGuildsUnavailable(),
      script: [x('GET /leaderboards/spring-cup/live', W.denial('unavailable'))],
      act: (api) => api.leaderboards.loadLiveFeed('spring-cup'),
      expect: value({ status: 'unreachable' }),
    },
    {
      name: "live: the bot can't be reached: paused, with nothing to show",
      as: 'member',
      arrange: (a) => a.botUnreachable(),
      script: [x('GET /leaderboards/spring-cup/live', W.json('leaderboard/live-cache.ts', 200, { asOf: NOW, round: null, paused: 'bot' }, [NO_STORE]))],
      act: (api) => api.leaderboards.loadLiveFeed('spring-cup'),
      expect: value({ status: 'ok', feed: { asOf: NOW, round: null, paused: 'bot' } }),
    },
    {
      name: "setLive: a key that isn't the bot's: the Worker's words alone",
      as: 'owner',
      script: [
        x(
          'PUT /leaderboards/spring-cup/live',
          W.text('leaderboard/live.ts, leaderboard/live-config.ts', 400, "That doesn't look like a TPG bot key. They start with tpgb_."),
        ),
      ],
      act: (api, c) => api.leaderboards.setLive('spring-cup', { ...VALID_SETUP, key: 'key-a' }, c.token!),
      expect: err('CommunityApiError', "That doesn't look like a TPG bot key. They start with tpgb_.", { status: 400 }),
    },
    {
      name: 'setLive: a game in another server than the board',
      as: 'owner',
      script: [
        x(
          'PUT /leaderboards/autumn-cup/live',
          W.text('leaderboard/live.ts', 400, 'This board is published to SERVER-B but that game runs in SERVER-A. They have to be the same server.'),
        ),
      ],
      act: (api, c) => api.leaderboards.setLive('autumn-cup', VALID_SETUP, c.token!),
      expect: err('CommunityApiError', 'This board is published to SERVER-B but that game runs in SERVER-A. They have to be the same server.', { status: 400 }),
    },
    {
      name: "setLive: someone else's board",
      as: 'member',
      script: [x('PUT /leaderboards/spring-cup/live', W.notYours('leaderboard/live.ts'))],
      act: (api, c) => api.leaderboards.setLive('spring-cup', VALID_SETUP, c.token!),
      expect: err('CommunityApiError', 'Not your leaderboard', { status: 403 }),
    },
    {
      name: 'clearLive then setLive: off, then on again',
      as: 'owner',
      script: [
        x('DELETE /leaderboards/spring-cup/live', W.noContent('leaderboard/live.ts')),
        x('GET /leaderboards/spring-cup/live', W.text('leaderboard/live.ts', 404, 'Not found', [NO_STORE])),
        x('PUT /leaderboards/spring-cup/live', W.noContent('leaderboard/live.ts')),
        x('GET /leaderboards/spring-cup/live', W.json('leaderboard/live.ts', 200, { asOf: NOW, round: null }, [NO_STORE])),
      ],
      act: async (api, c) => {
        await api.leaderboards.clearLive('spring-cup', c.token!);
        const off = (await api.leaderboards.loadLiveFeed('spring-cup')).status;
        await api.leaderboards.setLive('spring-cup', VALID_SETUP, c.token!);
        const on = (await api.leaderboards.loadLiveFeed('spring-cup')).status;
        return { off, on };
      },
      expect: value({ off: 'refused', on: 'ok' }),
    },

    // ─── Cloud backups ───
    {
      name: 'backups: the list, newest first, without the payload',
      as: 'owner',
      script: [x('GET /backups/me/contexts', W.json('backup/list.ts', 200, [BACKUP_ROW]))],
      act: (api, c) => api.backups.list(c.token!),
      expect: value([BACKUP_ROW]),
    },
    {
      name: "backups: a manifest whose blobs aren't up yet: the missing ones",
      as: 'owner',
      script: [x('PUT /backups/me/contexts/ctx-new', W.json('backup/put-manifest.ts', 409, { missingBlobs: [HEX2] }))],
      act: (api, c) => api.backups.putManifest(c.token!, { ...MOCK_BACKUP.manifest, contextId: 'ctx-new', blobs: { [HEX2]: 10 } }),
      expect: value({ ok: false, missingBlobs: [HEX2] }),
    },
    {
      name: 'backups: blobs first, then the manifest, and it all reads back',
      as: 'owner',
      script: [
        x(`PUT /backups/me/blobs/${sha256('mock blob two\n')}`, W.json('backup/blob.ts', 200, { ok: true })),
        x(`HEAD /backups/me/blobs/${sha256('mock blob two\n')}`, W.text('backup/blob.ts', 200, null)),
        x('PUT /backups/me/contexts/ctx-new', W.json('backup/put-manifest.ts', 200, { ok: true })),
        x(
          'GET /backups/me/contexts/ctx-new',
          W.text('backup/get-manifest.ts', 200, JSON.stringify({ ...MOCK_BACKUP.manifest, contextId: 'ctx-new', blobs: { [sha256('mock blob two\n')]: 14 } }), [
            ['Content-Type', 'application/json'],
          ]),
        ),
        x(
          `GET /backups/me/blobs/${sha256('mock blob two\n')}`,
          W.text('backup/blob.ts', 200, 'mock blob two\n', [['Content-Type', 'text/plain; charset=utf-8']]),
        ),
      ],
      act: async (api, c) => {
        const t = c.token!;
        const hash = sha256('mock blob two\n');
        const manifest = { ...MOCK_BACKUP.manifest, contextId: 'ctx-new', blobs: { [hash]: 14 } };
        await api.backups.putBlob(t, hash, 'mock blob two\n');
        return {
          has: await api.backups.hasBlob(t, hash),
          put: await api.backups.putManifest(t, manifest),
          back: await api.backups.getManifest(t, 'ctx-new'),
          blob: await api.backups.getBlob(t, hash),
        };
      },
      expect: value({
        has: true,
        put: { ok: true },
        back: { ...MOCK_BACKUP.manifest, contextId: 'ctx-new', blobs: { [sha256('mock blob two\n')]: 14 } },
        blob: 'mock blob two\n',
      }),
    },
    {
      name: "backups: a blob whose hash isn't its content is a 400",
      as: 'owner',
      script: [x(`PUT /backups/me/blobs/${'ab'.repeat(32)}`, W.text('backup/blob.ts', 400, 'Hash mismatch'))],
      act: (api, c) => api.backups.putBlob(c.token!, 'ab'.repeat(32), 'not that'),
      expect: err('BackupApiError', 'Blob upload failed: 400 — Hash mismatch', { status: 400 }),
    },
    {
      name: 'backups: again within a minute is a 429 with Retry-After',
      as: 'owner',
      script: [
        x(`PUT /backups/me/contexts/${MOCK_BACKUP.manifest.contextId}`, W.json('backup/put-manifest.ts', 200, { ok: true })),
        x(
          `PUT /backups/me/contexts/${MOCK_BACKUP.manifest.contextId}`,
          W.text('backup/put-manifest.ts', 429, 'Too many backups — slow down', [['Retry-After', '60']]),
        ),
      ],
      act: async (api, c) => {
        await api.backups.putManifest(c.token!, MOCK_BACKUP.manifest);
        return api.backups.putManifest(c.token!, MOCK_BACKUP.manifest);
      },
      expect: err('BackupApiError', 'Backup upload failed: 429 — Too many backups — slow down', { status: 429, retryAfterMs: 60000 }),
    },
    {
      name: "backups: a context id the Worker can't use is a 400",
      as: 'owner',
      script: [x('GET /backups/me/contexts/a%20b', W.text('backup/get-manifest.ts', 400, 'Invalid context id'))],
      act: (api, c) => api.backups.getManifest(c.token!, 'a b'),
      expect: err('BackupApiError', 'Backup fetch failed: 400', { status: 400 }),
    },
    {
      name: "backups: a hash that isn't hex never reaches the blob routes; an unknown one isn't there",
      as: 'owner',
      script: [x('HEAD /backups/me/blobs/NOT-HEX', W.notFound('router.ts')), x(`GET /backups/me/blobs/${HEX2}`, W.text('backup/blob.ts', 404, 'Not found'))],
      act: async (api, c) => [await api.backups.hasBlob(c.token!, 'NOT-HEX'), await api.backups.getBlob(c.token!, HEX2)],
      expect: value([false, null]),
    },
    {
      name: 'backups: delete one, and the list is empty',
      as: 'owner',
      script: [
        x(`DELETE /backups/me/contexts/${MOCK_BACKUP.manifest.contextId}`, W.noContent('backup/delete.ts')),
        x('GET /backups/me/contexts', W.json('backup/list.ts', 200, [])),
      ],
      act: async (api, c) => [await api.backups.deleteBackup(c.token!, MOCK_BACKUP.manifest.contextId), await api.backups.list(c.token!)],
      expect: value([undefined, []]),
    },
    {
      name: "backups: a token Discord won't take is a 401",
      as: 'owner',
      arrange: (a) => a.expireToken(),
      script: [x('GET /backups/me/contexts', W.unauthorized('backup/list.ts'))],
      act: (api, c) => api.backups.list(c.token!),
      expect: err('BackupApiError', 'Backup list failed: 401', { status: 401 }),
    },
    {
      name: 'withAuth: a token that ran out is renewed, and the call made again',
      as: 'owner',
      arrange: (a) => a.expireToken(),
      script: [x('GET /backups/me/contexts', W.unauthorized('backup/list.ts')), x('GET /backups/me/contexts', W.json('backup/list.ts', 200, [BACKUP_ROW]))],
      act: (api) => api.withAuth((t) => api.backups.list(t)),
      expect: value([BACKUP_ROW]),
    },
    {
      name: "withAuth: a session that can't be renewed: null",
      as: 'owner',
      arrange: (a) => a.revokeSession(),
      script: [x('GET /backups/me/contexts', W.unauthorized('backup/list.ts'))],
      act: (api) => api.withAuth((t) => api.backups.list(t)),
      expect: value(null),
    },
    {
      name: "withAuth: a 403 isn't renewed",
      as: 'member',
      script: [x('DELETE /leaderboards/pending-cup', W.notYours('leaderboard/delete.ts'))],
      act: (api) => api.withAuth((t) => api.leaderboards.remove('pending-cup', t)),
      expect: err('CommunityApiError', 'Delete failed: 403', { status: 403 }),
    },

    // ─── Fair Draw, short links, the auth refresh ───
    {
      name: 'fairdraw: store a contract (its code only), and read it back',
      script: [
        x('POST /fairdraw', W.json('fairdraw/create.ts', 200, { code: 'AbcDefG' })),
        x('GET /fairdraw/{code}', W.json('fairdraw/get.ts', 200, { contract: contractB() }, [['Cache-Control', 'public, max-age=31536000, immutable']])),
      ],
      act: async (api) => {
        const c = contractB();
        const stored = await api.fairdraw.put(c);
        return {
          code: /^[A-Za-z0-9]{7}$/.test(stored.code),
          specHash: stored.specHash === contractHash(c).hex,
          url: stored.url === `${SITE}/verify?c=${stored.code}`,
          back: await api.fairdraw.get(stored.code),
        };
      },
      expect: value({ code: true, specHash: true, url: true, back: contractB() }),
    },
    {
      name: "fairdraw: something that isn't a contract is a 400",
      script: [x('POST /fairdraw', W.text('fairdraw/create.ts', 400, 'Missing or malformed "contract"'))],
      act: (api) => api.fairdraw.put({} as never),
      expect: err('CommunityApiError', '400 — Missing or malformed "contract"', { status: 400 }),
    },
    {
      name: "fairdraw: a code that isn't there, or can't be one: null",
      script: [
        x('GET /fairdraw/NopeAbc', W.text('fairdraw/get.ts', 404, 'Fair Draw contract not found')),
        x('GET /fairdraw/a%20b', W.text('fairdraw/get.ts', 404, 'Fair Draw contract not found')),
      ],
      act: async (api) => [await api.fairdraw.get('NopeAbc'), await api.fairdraw.get('a b')],
      expect: value([null, null]),
    },
    {
      name: 'fairdraw: the seeded contract',
      script: [
        x(
          `GET /fairdraw/${MOCK_CONTRACT_CODE}`,
          W.json('fairdraw/get.ts', 200, { contract: mockContract() }, [['Cache-Control', 'public, max-age=31536000, immutable']]),
        ),
      ],
      act: (api) => api.fairdraw.get(MOCK_CONTRACT_CODE),
      expect: value(mockContract()),
    },
    {
      name: "short links: one on the site's own origin",
      script: [x('POST /s', W.json('short/create.ts', 200, { code: 'AbcDefG', short_url: `${SITE}/s/AbcDefG` }))],
      act: async (api) => {
        const r = await api.shortLinks.create(`${SITE}/analysis/proximity?s=abc`);
        return { code: /^[A-Za-z0-9]{7}$/.test(r.code), url: r.short_url === `${SITE}/s/${r.code}` };
      },
      expect: value({ code: true, url: true }),
    },
    {
      name: 'short links: anywhere else is a 400',
      script: [x('POST /s', W.text('short/create.ts', 400, 'URL must point to this app'))],
      act: (api) => api.shortLinks.shorten('https://elsewhere.example.invalid/x'),
      expect: err('CommunityApiError', '400 — URL must point to this app', { status: 400 }),
    },
    {
      name: 'short links: too long is a 413',
      script: [x('POST /s', W.text('short/create.ts', 413, 'URL exceeds 4096 characters'))],
      act: (api) => api.shortLinks.create(`${SITE}/${'x'.repeat(4100)}`),
      expect: err('CommunityApiError', '413 — URL exceeds 4096 characters', { status: 413 }),
    },
    {
      name: 'auth refresh: a refresh token Discord knows, relayed no-store',
      as: 'owner',
      script: [
        x(
          'POST /auth/refresh',
          W.json(
            'routes/auth-refresh.ts',
            200,
            { token_type: 'Bearer', access_token: 'access-b', expires_in: 604800, refresh_token: 'refresh-b', scope: 'identify guilds' },
            [['Cache-Control', 'no-store']],
          ),
        ),
      ],
      act: async (api, c) => {
        const res = await api.auth.refresh(c.refreshToken!, new AbortController().signal);
        const body = (await res.json()) as { token_type?: string; access_token?: unknown };
        return { status: res.status, cache: res.headers.get('Cache-Control'), type: body.token_type, access: typeof body.access_token };
      },
      expect: value({ status: 200, cache: 'no-store', type: 'Bearer', access: 'string' }),
    },
    {
      name: 'auth refresh: a dead refresh token is 400 invalid_grant',
      script: [
        x(
          'POST /auth/refresh',
          W.json('routes/auth-refresh.ts (Discord, relayed)', 400, { error: 'invalid_grant', error_description: 'Invalid "refresh_token" in request.' }, [
            ['Cache-Control', 'no-store'],
          ]),
        ),
      ],
      act: async (api) => {
        const res = await api.auth.refresh('mock-refresh-dead', new AbortController().signal);
        return { status: res.status, error: ((await res.json()) as { error?: string }).error };
      },
      expect: value({ status: 400, error: 'invalid_grant' }),
    },
    {
      name: 'auth refresh: no refresh token is 400 invalid_request',
      script: [x('POST /auth/refresh', W.json('routes/auth-refresh.ts', 400, { error: 'invalid_request' }, [['Cache-Control', 'no-store']]))],
      act: async (api) => {
        const res = await api.auth.refresh('', new AbortController().signal);
        return { status: res.status, body: await res.json() };
      },
      expect: value({ status: 400, body: { error: 'invalid_request' } }),
    },

    // ─── The passthroughs ───
    {
      name: 'games: the official API through the Worker',
      script: [x('GET /official/games', W.json('routes/official.ts', 200, officialWorld().get('games')))],
      act: (api) => api.games.fetchGames(),
      expect: value([
        {
          id: 1,
          name: 'game-1',
          admDivisionName: 'State',
          leaderboardLink: 'https://sheets.example.invalid/game-1',
          serverId: 'guild-a',
          submissionsChannel: 'chan-a',
        },
        { id: 2, name: 'game-2', admDivisionName: null, leaderboardLink: null, serverId: 'guild-b', submissionsChannel: null },
        { id: 3, name: 'game-3', admDivisionName: null, leaderboardLink: null, serverId: null, submissionsChannel: null },
      ]),
    },
    {
      name: "games: a path off the Worker's allow-list is its 404",
      script: [x('GET /official/submissions/user/a%20b', W.text('routes/official.ts', 404, 'Not found'))],
      act: (api) => api.games.fetchUserSubmissions('a b'),
      expect: err('GamesApiError', 'HTTP 404 for submissions/user/a b'),
    },
    {
      name: "games: the upstream's 429 comes through, and the client tries again",
      arrange: (a) => a.upstream('official GET /rounds/:game', { status: 429, body: 'Too many requests' }, 1),
      script: [
        x('GET /official/rounds/1', W.text('routes/official.ts (relayed)', 429, 'Too many requests')),
        x('GET /official/rounds/1', W.json('routes/official.ts', 200, officialWorld().get('rounds/1'))),
      ],
      act: async (api) => (await api.games.fetchRounds(1)).map((r) => [r.number, r.season, r.ongoing]),
      expect: value([
        [1, 1, false],
        [2, 1, true],
        [3, 2, false],
        [4, 2, true],
      ]),
    },
    {
      name: "games: the upstream can't be reached: the Worker's 502, three times, then given up",
      slow: true,
      arrange: (a) => a.upstream('official GET /submissions/user/:id', 'network', 3),
      script: [1, 2, 3].map(() => x(`GET /official/submissions/user/${U.owner}`, W.text('routes/official.ts', 502, 'Upstream fetch failed'))),
      act: (api) => api.games.fetchUserSubmissions(U.owner),
      expect: err('GamesApiError', 'HTTP 502'),
    },
    {
      name: "sheets: an official sheet through the Worker, matched to the API's players",
      script: [
        x(
          `GET /sheets/${SEASON_SHEETS[1][2].sheetId}/${SEASON_SHEETS[1][2].gid}`,
          W.text('routes/sheets.ts', 200, MOCK_SHEET, [
            ['Content-Type', 'text/csv; charset=utf-8'],
            ['Cache-Control', 'public, max-age=300'],
          ]),
        ),
        x('GET /official/players', W.json('routes/official.ts', 200, officialWorld().get('players'))),
      ],
      act: async (api) => (await api.games.loadSheetSeason(1, 2))?.standings.map((s) => [s.name, s.totalPoints, s.rank]),
      expect: value([
        ['player-a | clan-a', 30500.5, 1],
        ['player-b', 20000, 2],
        ['player-e (flair)', 20000, 3],
      ]),
    },

    // ─── The R2 routes (the client README's list) ───
    {
      name: "tournaments: Challonge has no page, so the Worker's snapshot",
      script: [
        x('challonge GET /synthetic-cup-2', W.text('(the Pages Function relays Challonge)', 404, 'Not found')),
        x('GET /tournaments/synthetic-cup-2.json', W.json('README, M5 route 1', 200, MOCK_TOURNAMENT_B, [NO_STORE])),
      ],
      act: async (api) => {
        const t = await api.tournaments.load('synthetic-cup-2');
        return [t.name, t.state, t.fromSnapshot];
      },
      expect: value(['Synthetic Cup 2', 'complete', true]),
    },
    {
      name: 'tournaments: live off Challonge',
      script: [x('challonge GET /synthetic-cup-1', W.text('(the Pages Function relays Challonge)', 200, challongeHtml()))],
      act: async (api) => {
        const t = await api.tournaments.fetchTournament('synthetic-cup-1');
        return [t.name, t.state, t.matches.length, t.fromSnapshot];
      },
      expect: value([MOCK_TOURNAMENT.name, MOCK_TOURNAMENT.state, 3, undefined]),
    },
    {
      name: "tournaments: no page and no snapshot: Challonge's error",
      script: [
        x('challonge GET /no-such-cup', W.text('(the Pages Function relays Challonge)', 404, 'Not found')),
        x('GET /tournaments/no-such-cup.json', W.notFound('README, M5 route 1')),
      ],
      act: (api) => api.tournaments.load('no-such-cup'),
      expect: err('Error', 'Challonge fetch failed (HTTP 404)'),
    },
    {
      name: "worldcup: the Worker's config, then the CSV it points at",
      script: [
        x('GET /worldcup/config', W.json('README, M5 route 2', 200, MOCK_WORLDCUP.config, [NO_STORE])),
        x(`GET ${MOCK_WORLDCUP.config.csvUrl}`, W.text("(the cup organiser's CSV)", 200, MOCK_WORLDCUP.csv)),
      ],
      act: async (api) => {
        const config = await api.worldcup.fetchConfig();
        return { config, matches: (await api.worldcup.fetchData(config)).matches.length };
      },
      expect: value({ config: MOCK_WORLDCUP.config, matches: parseWorldCupCsv(MOCK_WORLDCUP.csv, 0).matches.length }),
    },
    {
      name: 'seasons: a season file',
      script: [x(`GET /seasons/${MOCK_SEASON.id}.json`, W.json('README, M5 route 3', 200, MOCK_SEASON, [NO_STORE]))],
      act: async (api) => {
        const s = await api.seasons.load(MOCK_SEASON.id);
        return [s.id, s.title, s.rounds.length];
      },
      expect: value([MOCK_SEASON.id, MOCK_SEASON.title, 2]),
    },
    {
      name: "seasons: one R2 hasn't got: Unknown season",
      script: [x('GET /seasons/no-such-season.json', W.notFound('README, M5 route 3'))],
      act: (api) => api.seasons.load('no-such-season'),
      expect: err('Error', 'Unknown season: no-such-season'),
    },
    {
      name: 'seasons: the downloads, each on the Worker',
      script: [x(`GET /seasons/${MOCK_SEASON.id}/files.json`, W.json('README, M5 route 4', 200, { files: MOCK_SEASON_MANIFEST }, [NO_STORE]))],
      act: async (api) => (await api.seasons.downloads(MOCK_SEASON.id)).map((d) => d.url),
      expect: value([
        `${BASE}/seasons/${MOCK_SEASON.id}/files/rounds.csv`,
        `${BASE}/seasons/${MOCK_SEASON.id}/files/README.md`,
        `${BASE}/seasons/${MOCK_SEASON.id}.json`,
      ]),
    },

    // ─── The TPG bot (as the client expects it) ───
    {
      name: 'bot: a session for the Discord sign-in, then who I am',
      as: 'member',
      script: [
        x('bot POST /v1/auth/discord-token', W.json('(bot) the exchange', 200, { token: 'bot-tok-1', expiresIn: 3600 })),
        x(
          'bot GET /v1/me',
          W.json('(bot) /v1/me', 200, { userId: U.member, servers: [{ id: 'guild-a', name: 'Server A', admin: false, canHost: false, games: [] }] }),
        ),
      ],
      act: (api) => api.bot.me(),
      expect: value({ userId: U.member, servers: [{ id: 'guild-a', name: 'Server A', admin: false, canHost: false, games: [] }] }),
    },
    {
      name: 'bot: signed out, nothing goes out',
      script: [],
      act: (api) => api.bot.me(),
      expect: err('BotApiError', 'Sign in with Discord to use the TPG bot.', { status: 401, code: 'signed_out', retryAfterSeconds: null }),
    },
    {
      name: "bot: every page of a round's submissions",
      as: 'owner',
      script: [
        x('bot POST /v1/auth/discord-token', W.json('(bot) the exchange', 200, { token: 'bot-tok-1', expiresIn: 3600 })),
        x(
          'bot GET /v1/guilds/guild-a/rounds/round-2/submissions',
          W.json('(bot) a page', 200, { submissions: [{ id: 'sub-2' }, { id: 'sub-3' }], nextCursor: 'c2' }),
        ),
        x(
          'bot GET /v1/guilds/guild-a/rounds/round-2/submissions?cursor=c2',
          W.json('(bot) a page', 200, { submissions: [{ id: 'sub-4' }, { id: 'sub-5' }], nextCursor: null }),
        ),
      ],
      act: async (api) => (await api.bot.submissions('guild-a', 'round-2')).map((s) => s.id),
      expect: value(['sub-2', 'sub-3', 'sub-4', 'sub-5']),
    },
    {
      name: "bot: a refusal in the bot's own words",
      as: 'member',
      script: [
        x('bot POST /v1/auth/discord-token', W.json('(bot) the exchange', 200, { token: 'bot-tok-1', expiresIn: 3600 })),
        x('bot GET /v1/guilds/guild-a/rounds/round-2', W.json('(bot) a refusal', 403, { error: { code: 'not_host', message: "You don't host this game." } })),
      ],
      act: (api) => api.bot.round('guild-a', 'round-2'),
      expect: err('BotApiError', "You don't host this game.", { status: 403, code: 'not_host', retryAfterSeconds: null }),
    },
    {
      name: 'bot: an action, and its answer',
      as: 'owner',
      script: [
        x('bot POST /v1/auth/discord-token', W.json('(bot) the exchange', 200, { token: 'bot-tok-1', expiresIn: 3600 })),
        x('bot POST /v1/guilds/guild-a/actions/round.open', W.json('(bot) an action', 200, { roundId: 'round-3', title: 'Round 3', posted: 'ok' })),
      ],
      act: (api) => api.bot.action('guild-a', 'round.open', { roundId: 'round-3' }),
      expect: value({ roundId: 'round-3', title: 'Round 3', posted: 'ok' }),
    },
    {
      name: 'bot: a session that ran out: one fresh exchange, and the call made again',
      as: 'owner',
      script: [
        x('bot POST /v1/auth/discord-token', W.json('(bot) the exchange', 200, { token: 'bot-tok-1', expiresIn: 3600 })),
        x('bot GET /v1/me', W.json('(bot) /v1/me', 200, OWNER_ME)),
        x('bot GET /v1/me', W.json('(bot) a refusal', 401, { error: { code: 'unauthorized', message: 'That session ran out.' } })),
        x('bot POST /v1/auth/discord-token', W.json('(bot) the exchange', 200, { token: 'bot-tok-2', expiresIn: 3600 })),
        x('bot GET /v1/me', W.json('(bot) /v1/me', 200, OWNER_ME)),
      ],
      act: async (api, c) => {
        const first = await api.bot.me();
        c.arrange.advance(3_601_000);
        return [first, await api.bot.me()];
      },
      expect: value([OWNER_ME, OWNER_ME]),
    },
  ];
}

const OWNER_ME = {
  userId: CAST.owner.id,
  servers: [{ id: 'guild-a', name: 'Server A', admin: true, canHost: true, games: [{ id: 'game-1', title: 'Game 1' }] }],
};

/** The module page Challonge serves for the synthetic bracket (sources.golden's modulePage). */
function challongeHtml(): string {
  const t = MOCK_TOURNAMENT;
  const player = (side: { kind: string; participantId?: number }) => {
    const p = t.participants.find((q) => side.kind === 'player' && q.id === side.participantId);
    return p ? { id: p.id, seed: p.seed, display_name: p.name } : null;
  };
  const byRound: Record<string, unknown[]> = {};
  for (const m of t.matches as unknown as {
    id: number;
    label: string;
    round: number;
    state: string;
    sides: { kind: string; participantId?: number; matchId?: number }[];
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
    rounds: Object.entries(t.roundTitles).map(([n, title]) => ({ number: Number(n), title })),
    matches_by_round: byRound,
  };
  return `<html><head><meta property="og:title" content='${t.name} - Challonge'></head><body><script>window._initialStoreState['TournamentStore'] = ${JSON.stringify(store)};</script></body></html>`;
}

// ─── Outcomes ───

const CLASSES: [string, new (...args: never[]) => Error][] = [
  ['BoardDeniedError', BoardDeniedError],
  ['CommunityApiError', CommunityApiError],
  ['BackupApiError', BackupApiError],
  ['GamesApiError', GamesApiError],
  ['BotApiError', BotApiError],
];

/** A call's outcome: its value, or its error's class and fields. */
export async function outcomeOf(run: () => Promise<unknown>): Promise<Outcome> {
  try {
    return { value: await run() };
  } catch (e) {
    const error = e as Error & Record<string, unknown>;
    const cls = CLASSES.find(([, k]) => e instanceof k)?.[0] ?? error?.name ?? 'thrown';
    const out: Record<string, unknown> = { class: cls, message: error?.message };
    for (const k of ['status', 'retryAfterMs', 'reason', 'code', 'retryAfterSeconds']) if (error?.[k] !== undefined) out[k] = error[k];
    return { error: out };
  }
}

export async function expected(s: Scenario): Promise<Outcome> {
  return typeof s.expect === 'function' ? s.expect() : s.expect;
}

// ─── The subjects ───

export interface Subject {
  name: string;
  /** Run one scenario's calls on a fresh client, arranged as it says. */
  run(s: Scenario): Promise<Outcome>;
}

/**
 * Where the client's URLs land, as the double's `expect` strings name them: the method, the path
 * and the query. That's all the double checks of a request; the request-equivalence goldens
 * (client.golden.test.ts, sources.golden.test.ts) pin the headers, the body and the credentials.
 */
function exchangeKey(url: string, method: string): string {
  const u = new URL(url, SITE);
  const search = u.search.replace(/[?&]_=\d+$/, '');
  if (url.startsWith(BASE)) return `${method} ${u.pathname}${search}`;
  if (url.startsWith(BOT)) return `bot ${method} ${u.pathname}${search}`;
  if (url.startsWith(CHALLONGE)) return `challonge ${method} ${u.pathname.slice(new URL(CHALLONGE).pathname.length)}${search}`;
  return `${method} ${u.origin}${u.pathname}${search}`;
}

/** An exchange with the Worker (not the bot, Challonge or a CSV on the web). */
const isWorker = (key: string) => /^[A-Z]+ \//.test(key);

/** A request against an exchange: `{code}` stands for a code the Worker minted (base62, short/types.ts). */
function matches(expect: string, key: string): boolean {
  if (!expect.includes('{code}')) return expect === key;
  const escape = (part: string) => part.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
  return new RegExp(`^${expect.split('{code}').map(escape).join('[A-Za-z0-9]{6,12}')}$`).test(key);
}

/**
 * The CORS and CORP headers the Worker puts on every answer to the site's page (lib/cors.ts;
 * the page's origin is on its allow-list).
 */
export const CORS: [string, string][] = [
  ['Vary', 'Origin'],
  ['Cross-Origin-Resource-Policy', 'cross-origin'],
  ['Access-Control-Allow-Origin', SITE],
  ['Access-Control-Allow-Methods', 'GET, HEAD, POST, PUT, PATCH, DELETE, OPTIONS'],
  ['Access-Control-Allow-Headers', 'Authorization, Content-Type'],
  ['Access-Control-Max-Age', '86400'],
];

/** An exchange's answer as the Worker sends it: its own headers, and on a Worker route the CORS ones. */
export async function answerOf(e: Exchange): Promise<Answer> {
  const a = typeof e.answer === 'function' ? await e.answer() : e.answer;
  return 'network' in a || !isWorker(e.expect) ? a : { ...a, headers: [...a.headers, ...CORS] };
}

/** The headers the raw comparison reads, whenever the Worker's answer carries them. */
const COMPARED = new Set([
  'retry-after',
  'cache-control',
  'content-type',
  'content-disposition',
  'location',
  'vary',
  'cross-origin-resource-policy',
  'access-control-allow-origin',
  'access-control-allow-methods',
  'access-control-allow-headers',
  'access-control-max-age',
]);

/**
 * How a raw answer differs from the Worker's: its status, every compared header the Worker's
 * carries, and a Retry-After the Worker's doesn't carry. What the client discards (a header, a
 * Retry-After it never reads) shows here even when its outcome doesn't.
 */
export function rawDifferences(want: Answer, got: Response | 'network'): string[] {
  if ('network' in want) return got === 'network' ? [] : [`a ${got.status} where the Worker can't be reached`];
  if (got === 'network') return [`no answer where the Worker says ${want.status}`];
  const out: string[] = [];
  if (got.status !== want.status) out.push(`status ${got.status}, the Worker's ${want.status}`);
  for (const [name, value] of want.headers) {
    if (!COMPARED.has(name.toLowerCase())) continue;
    const seen = got.headers.get(name);
    if (seen !== value) out.push(`${name}: ${seen === null ? '(none)' : JSON.stringify(seen)}, the Worker's ${JSON.stringify(value)}`);
  }
  if (!want.headers.some(([n]) => n.toLowerCase() === 'retry-after') && got.headers.has('Retry-After')) {
    out.push(`Retry-After: ${JSON.stringify(got.headers.get('Retry-After'))}, and the Worker sends none`);
  }
  return out;
}

/** The real client over the scripted Worker double. */
export function scriptedSubject(): Subject {
  return {
    name: 'the client over the scripted Worker',
    async run(s) {
      const script = [...s.script];
      const fetch = async (url: string, init?: RequestInit): Promise<Response> => {
        const key = exchangeKey(url, (init?.method ?? 'GET').toUpperCase());
        const next = script.shift();
        if (!next) throw new Error(`The double got ${key} with nothing scripted`);
        if (!matches(next.expect, key)) throw new Error(`The double expected ${next.expect}, got ${key}`);
        const a = await answerOf(next);
        if ('network' in a) throw new TypeError('Failed to fetch');
        return new Response(init?.method === 'HEAD' || a.status === 204 ? null : a.body, { status: a.status, headers: a.headers });
      };
      let token: string | null = s.as ? `tok-${s.as}` : null;
      let revoked = false;
      const arrange: Arranger = {
        advance: () => {},
        discordGuildsUnavailable: () => {},
        noGuildsScope: () => {},
        expireToken: () => {},
        revokeSession: () => {
          revoked = true;
        },
        foreignToken: () => {},
        upstream: () => {},
        botUnreachable: () => {},
      };
      s.arrange?.(arrange);
      const api = createApiClient({
        baseUrl: BASE,
        fetch,
        getToken: async () => token,
        refresh: async () => {
          if (revoked || !token) return false;
          token = `${token}-renewed`;
          return true;
        },
        botUrl: BOT,
        challongeBase: CHALLONGE,
        gamesCache: NO_GAMES_CACHE,
        serverLabel: mockServerLabel,
      });
      const ctx: ActContext = { token, refreshToken: s.as ? `refresh-${s.as}` : null, tokenOf: (who) => `tok-${who}`, arrange };
      const outcome = await withWindow(() => outcomeOf(() => s.act(api, ctx)));
      if (script.length) throw new Error(`The double still had ${script.map((e) => e.expect).join(', ')}`);
      return outcome;
    },
  };
}

type Fetch = (url: string, init?: RequestInit) => Promise<Response>;

/**
 * The mock: the same client over the fakes, its world arranged through the control API. Besides
 * the outcome, every raw answer the client got is held against the script's: the same requests in
 * the same order, the same statuses, the headers the Worker sets (rawDifferences). A difference
 * throws, as the double throws on a request it didn't expect.
 * `wrap`: change the network's answers (the mutation check). `routes`: collect the routes each run used.
 */
export function mockSubject(wrap?: (fetch: Fetch) => Fetch, routes?: Set<string>): Subject {
  return worldSubject('the mock', { wrap, routes });
}

/** A scenario a subject can't judge yet (a Worker handler still a placeholder): its test is skipped. */
export class ScenarioSkipped extends Error {
  constructor(reason: string) {
    super(reason);
    this.name = 'ScenarioSkipped';
  }
}

/** A real Worker running on the mock's world for one scenario (the third subject, apps/worker). */
export interface WorkerOnWorld {
  /** The Worker's answer to a request on its routes, as a browser sends it (its Origin set). */
  fetch(request: Request): Promise<Response>;
  /** Why the scenario can't be judged yet from the Worker's answers it got, or null to judge it. */
  skip?(answers: Response[]): string | null;
  dispose(): Promise<void>;
}

/**
 * The third subject: the mock's world, the bot, Discord and the upstreams the mock's fakes, but
 * the Worker's routes answered by a real Worker, which `start` runs on that world once the scenario
 * has arranged it (its R2 seeded with `mockR2Objects`, its own requests sent to `control.outbound`).
 * Its raw answers are held against the script's as the mock's are.
 */
export function workerSubject(name: string, start: (control: MockControl) => Promise<WorkerOnWorld>, routes?: Set<string>): Subject {
  return worldSubject(name, { start, routes });
}

/** The mock's world, with the fake Worker or a real one (`start`). */
function worldSubject(
  name: string,
  options: { wrap?: (fetch: Fetch) => Fetch; routes?: Set<string>; start?: (control: MockControl) => Promise<WorkerOnWorld> },
): Subject {
  const { wrap, routes, start } = options;
  return {
    name,
    async run(s) {
      let worker: WorkerOnWorld | undefined;
      const realWorker = start
        ? (request: Request) => {
            if (!worker) throw new Error('The Worker was asked before it started');
            return worker.fetch(request);
          }
        : undefined;
      const { control } = createMockApi({
        origin: SITE,
        baseUrl: BASE,
        botUrl: BOT,
        challongeBase: CHALLONGE,
        signedInAs: s.as ?? null,
        ...(realWorker ? { realWorker } : {}),
      });
      const arrange: Arranger = {
        advance: (ms) => control.advance(ms),
        discordGuildsUnavailable: () => control.discord({ guilds: 'unavailable' }),
        noGuildsScope: () => {
          const me = control.session();
          if (me) control.updateUser(me.userId, { guildsScope: false });
        },
        expireToken: () => control.expireSession(),
        revokeSession: () => control.revokeSession(),
        foreignToken: () => {
          const me = control.session();
          if (me) control.signIn(me.userId, { foreignApp: true });
        },
        upstream: (route, fault, times) => control.fail(route, fault, { times }),
        botUnreachable: () => control.fail('bot *', 'network'),
      };
      s.arrange?.(arrange);
      if (start) worker = await start(control);
      try {
        // The client createMockApi builds, over a network that records each answer as the client got it.
        const seen: { key: string; got: Response | 'network' | null }[] = [];
        const network = (wrap ?? ((f: Fetch) => f))(control.fetch);
        const fetch: Fetch = async (url, init) => {
          const slot: (typeof seen)[number] = { key: exchangeKey(url, (init?.method ?? 'GET').toUpperCase()), got: null };
          seen.push(slot);
          try {
            const res = await network(url, init);
            slot.got = res;
            return res;
          } catch (e) {
            slot.got = 'network';
            throw e;
          }
        };
        const api = createApiClient({
          kind: 'mock',
          baseUrl: BASE,
          fetch,
          getToken: control.getToken,
          refresh: control.refresh,
          botUrl: BOT,
          challongeBase: CHALLONGE,
          gamesCache: NO_GAMES_CACHE,
          serverLabel: mockServerLabel,
        });
        const tokens = new Map<CastKey, string>();
        const session = control.session();
        const ctx: ActContext = {
          token: session?.token ?? null,
          refreshToken: session?.refreshToken ?? null,
          tokenOf: (who) => {
            if (!tokens.has(who)) tokens.set(who, control.tokenFor(who));
            return tokens.get(who)!;
          },
          arrange,
        };
        const outcome = await withWindow(() => outcomeOf(() => s.act(api, ctx)));
        for (const r of control.requests()) if (r.route) routes?.add(r.route);
        if (worker?.skip) {
          const answers = seen.filter((g) => isWorker(g.key) && g.got instanceof Response).map((g) => g.got as Response);
          const why = worker.skip(answers);
          if (why) throw new ScenarioSkipped(why);
        }
        const differences: string[] = [];
        for (let i = 0; i < Math.max(seen.length, s.script.length); i++) {
          const e = s.script[i];
          const g = seen[i];
          if (!e) differences.push(`#${i + 1} ${g.key}: not in the script`);
          else if (!g) differences.push(`#${i + 1} ${e.expect}: never asked`);
          else if (!matches(e.expect, g.key)) differences.push(`#${i + 1} the script's ${e.expect}, the client asked ${g.key}`);
          else for (const d of rawDifferences(await answerOf(e), g.got ?? 'network')) differences.push(`#${i + 1} ${e.expect}: ${d}`);
        }
        if (differences.length) throw new Error(`${start ? `${name}: the` : "The mock's"} answers aren't the Worker's:\n${differences.join('\n')}`);
        return outcome;
      } finally {
        await worker?.dispose();
      }
    },
  };
}

/** `window.location.origin` for the Fair Draw verify link (the client reads its platform, D39). */
async function withWindow<T>(run: () => Promise<T>): Promise<T> {
  const g = globalThis as { window?: unknown };
  const had = 'window' in g;
  const old = g.window;
  g.window = { location: { origin: SITE } };
  try {
    return await run();
  } finally {
    if (had) g.window = old;
    else delete g.window;
  }
}
