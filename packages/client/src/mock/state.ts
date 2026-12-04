// What the mock holds: the Worker's R2 bucket (CSVs, boards, backups, contracts, short links, the
// moderation file and the new R2 data), Discord's view of each person (their tokens and their
// servers), and what the other services hold (the official API and its sheets, Challonge, the World
// Cup's CSV, the drand relays, the trackers sheet and its My Maps maps, the TPG bot). Plain data in
// Maps; `snapshotState` copies it out.

import type { TournamentSnapshot } from '@tpg-kit/bracket';
import type { BotRoundTarget, SeasonFile } from '@tpg-kit/board';
import type { AliasMapPayload } from '../aliases';
import type { BotEntry, BotSubmission } from '../bot-types';
import type { LeaderboardMeta } from '../leaderboards';
import type { CommunityCsvMeta } from '../types';
import type { SeasonDownload } from '../seasons';
import type { WorldCupConfig } from '../worldcup';
import type { MockServer } from './servers';

/** A Discord account, as the fake Discord knows it. */
export interface MockUser {
  /** The Discord id: one of the allowlisted synthetic ids, 100000000000000001 to …007. */
  id: string;
  username: string;
  global_name: string | null;
  avatar: string | null;
  /** The guild ids they're in (the mock registry's, or any other). */
  guilds: string[];
  /** False: their session wasn't granted the `guilds` scope (the Worker asks them to reconnect). */
  guildsScope: boolean;
  /** One of the Worker's Games-page moderators (ADMIN_DISCORD_IDS). */
  admin: boolean;
}

/** A Discord access token. */
export interface MockToken {
  userId: string;
  /** False once it's expired or been revoked: Discord answers 401 for it. */
  valid: boolean;
  /** Issued to another Discord application (the Worker's admin routes refuse it). */
  foreignApp: boolean;
}

/** A board as the Worker stores it: `leaderboards/{slug}.meta.json`, `.json`, `.kml` and `.live.json`. */
export interface StoredBoard {
  meta: LeaderboardMeta & { discord_id: string; listing_toggled_ms?: number };
  /** The snapshot JSON, verbatim. */
  snapshot: string;
  kml: string | null;
  /** The live round's setup (the Worker seals the key and salt; the mock keeps them to read the bot). */
  live: { guildId: string; gameId: string; seasonId: string; key: string; salt: string } | null;
}

/** A moderation decision (leaderboard/listing.ts): bound to the owner it was made for. */
export type StoredModeration = 'approved' | 'featured' | 'hidden' | { state: 'approved' | 'featured' | 'hidden'; discord_id?: string };

/** One context's backup: `latest.json`, when it was written, and the kept versions. */
export interface StoredContext {
  latest: string;
  uploadedAt: number;
  versions: Map<number, string>;
}

export interface StoredBackups {
  contexts: Map<string, StoredContext>;
  blobs: Map<string, string>;
}

export interface ShortLinkRecord {
  schema_version: 1;
  url: string;
  created_ms: number;
}

/** A season's downloads in R2: its files.json and the files it lists. */
export interface StoredSeasonFiles {
  files: Omit<SeasonDownload, 'url'>[];
  bodies: Map<string, { type: string; body: string }>;
}

/** The TPG bot's world, as the fake bot holds it. */
export interface BotWorld {
  /** Bot sessions: the token the exchange handed out → whose, and until when (fake clock). */
  sessions: Map<string, { userId: string; expiresAt: number }>;
  guilds: Map<string, { name: string; admins: string[] }>;
  games: Map<string, { id: string; guildId: string; title: string; status: string; hosts: string[]; posts: { start: boolean; end: boolean } }>;
  seasons: Map<string, { id: string; gameId: string; number: number; title: string | null; status: string; thread_id: string; ended_at: string | null }>;
  /** `resultsPosted`: its results post went up (`round.post_results`, one a round). */
  rounds: Map<
    string,
    {
      id: string;
      seasonId: string;
      ordinal: number;
      title: string;
      status: 'scheduled' | 'open' | 'closed';
      opens_at: string | null;
      closes_at: string | null;
      targets: BotRoundTarget[];
      resultsPosted?: true;
    }
  >;
  submissions: Map<string, BotSubmission[]>;
  /** What a player changed on a post after it was reviewed, held (its `heldEdit`) until a host accepts or dismisses it. Empty unless set. */
  heldEdits: Map<string, { text: string | null; entries: BotEntry[] }>;
  photos: Map<string, { guildId: string; label: string }>;
  keys: Map<
    string,
    { id: string; key: string; prefix: string; guildId: string; gameId: string; scopes: string[]; expiresAt: string; revokedAt: string | null }
  >;
  /** Every action asked for, by its Idempotency-Key: a retry gets the first answer back. */
  actions: Map<string, { name: string; guildId: string; body: unknown; answer: unknown }>;
  /** Each game's event feed, oldest first (what the Worker's live read asks first). Empty unless set. */
  events: Map<string, { id: string; type: string; at: string }[]>;
}

/** Everything the mock holds. */
export interface MockState {
  users: Map<string, MockUser>;
  tokens: Map<string, MockToken>;
  /** Discord refresh tokens → whose. */
  refreshTokens: Map<string, string>;
  /** How Discord is doing: its server lists (`/users/@me/guilds`) and its token endpoint. */
  discord: { guilds: 'ok' | 'unavailable'; tokens: 'ok' | 'unreachable' };
  servers: MockServer[];
  csvs: Map<string, { meta: CommunityCsvMeta; csv: string }>;
  boards: Map<string, StoredBoard>;
  moderation: Map<string, StoredModeration>;
  backups: Map<string, StoredBackups>;
  /** Fair Draw contracts by code: the stored JSON. */
  contracts: Map<string, string>;
  shortLinks: Map<string, ShortLinkRecord>;
  aliases: AliasMapPayload['players'];
  /** The R2 data: tournament snapshots, the World Cup's config, the seasons. */
  tournaments: Map<string, TournamentSnapshot>;
  worldcup: WorldCupConfig | null;
  seasons: Map<string, SeasonFile>;
  seasonFiles: Map<string, StoredSeasonFiles>;
  /** The official TPG API, by path after `/api/v1/` (games, players, rounds/1 …). */
  official: Map<string, unknown>;
  /** The official sheets, by `<sheetId>/<gid>`: each tab's CSV. */
  sheets: Map<string, string>;
  /** Challonge's module pages, by slug. */
  challonge: Map<string, string>;
  /** CSVs on the web (the World Cup's), by URL without its query. */
  webCsv: Map<string, string>;
  /** Recorded drand rounds (public randomness), by round number. */
  drand: Map<number, { round: number; signature: string }>;
  /**
   * The tracker's upstreams: the trackers sheet as Google Sheets' CSV export (null: none),
   * served at the site's trackers sheet URL, and each My Maps map's KML by its `mid`.
   */
  trackers: { sheet: string | null; maps: Map<string, string> };
  /**
   * Google Sheets a dataset follows in the CSV editor, shared with anyone who has the link,
   * by `<sheetId>/<gid>`: each tab's title and CSV, served to the browser at the tab's CSV export.
   */
  datasetSheets: Map<string, { title: string; csv: string }>;
  bot: BotWorld;
}

export function emptyBot(): BotWorld {
  return {
    sessions: new Map(),
    guilds: new Map(),
    games: new Map(),
    seasons: new Map(),
    rounds: new Map(),
    submissions: new Map(),
    heldEdits: new Map(),
    photos: new Map(),
    keys: new Map(),
    actions: new Map(),
    events: new Map(),
  };
}

/** A copy of the state as plain data (Maps become objects), for reading and for tests. */
export function snapshotState(state: MockState): Record<string, unknown> {
  return plain(state) as Record<string, unknown>;
}

function plain(value: unknown): unknown {
  if (value instanceof Map) return Object.fromEntries([...value].map(([k, v]) => [String(k), plain(v)]));
  if (Array.isArray(value)) return value.map(plain);
  if (value && typeof value === 'object') return Object.fromEntries(Object.entries(value).map(([k, v]) => [k, plain(v)]));
  return value;
}
