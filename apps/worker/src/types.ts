// Worker-side types. Mirrored from the client's types on the SPA side — keep
// them in sync (test/wire-types.test.ts checks them at compile time). The SPA
// cannot import these directly (different tsconfig, different runtime), so we
// duplicate intentionally and rely on `schema_version` to catch drift if
// either side breaks compatibility.

export type DisplayNameSource =
  // Metas stored while a now-retired name service was in use carry two more
  // values, which nothing writes or reads any more: they come through as strings.
  'discord_global' | 'discord_username' | 'anonymous' | (string & {});

/** Who can see a published CSV. */
export type Visibility = 'public' | 'private' | 'list';

export interface CommunityCsvMeta {
  schema_version: 1;
  discord_id: string;
  display_name: string;
  display_name_source: DisplayNameSource;
  /** Discord username (the @handle). Stamped server-side from the token; lets
   *  the client match a CSV by username + display name + aliases. Absent on
   *  metas written before this existed. */
  username?: string;
  point_count: number;
  countries: string[];
  country_count: number;
  continents: string[];
  continent_count: number;
  last_updated_ms: number;
  /**
   * Who can see this CSV. Optional for backwards-compat with meta files
   * written before permissions existed — those are treated as 'public'.
   */
  visibility?: Visibility;
  /**
   * Discord IDs allowed to view when visibility === 'list'. Owner-only field:
   * the Worker strips this from any response where the requester is not the
   * owner. Should be omitted entirely for non-list visibilities.
   */
  allowed_users?: string[];
  /**
   * Optional Discord guild id tagging which server this CSV belongs to. Only
   * that server's members (and the owner) are served it; the Worker strips it
   * for everyone else. Setting it requires being in the server. Does not
   * restrict access to the CSV itself; `visibility` does that.
   */
  server?: string;
}

export interface CommunityUploadPayload {
  csv: string;
  point_count: number;
  countries: string[];
  continents: string[];
  /** Optional on upload — defaults to 'public' if omitted. */
  visibility?: Visibility;
  /** Required when visibility === 'list', otherwise ignored. */
  allowed_users?: string[];
}

/** Body for PATCH /csvs/me — partial meta update. */
export interface CommunityMetaPatchPayload {
  visibility?: Visibility;
  allowed_users?: string[];
  /** Guild id to tag this CSV with; null or '' clears the tag. */
  server?: string | null;
}

export interface AuthedUser {
  discord_id: string;
  username: string;
  global_name: string | null;
  avatar: string | null;
}

// ─── Context backups (mirrored from src/lib/host/backup/types.ts) ───

export interface BackupStats {
  rounds: number;
  lockedRounds: number;
  submissions: number;
  players: number;
  teams: number;
  hasPublished: boolean;
}

export interface BackupManifest {
  schemaVersion: 1;
  contextId: string;
  name: string;
  updatedAt: number;
  deviceLabel: string;
  stats: BackupStats;
  contentHash: string;
  blobs: Record<string, number>;
  yaml: string;
}

export interface BackupListEntry {
  contextId: string;
  name: string;
  updatedAt: number;
  deviceLabel: string;
  stats: BackupStats;
  contentHash: string;
  sizeBytes: number;
}

/** Worker bindings declared in wrangler.toml. */
export interface Env {
  CSV_BUCKET: R2Bucket;
  /**
   * Comma-separated Discord ids allowed to moderate the Games-page directory
   * (wrangler.toml [vars]). Empty/unset = nobody can moderate.
   */
  ADMIN_DISCORD_IDS?: string;
  /**
   * Discord webhook pinged when a host requests Games-page listing
   * (`wrangler secret put LISTING_WEBHOOK_URL`). Unset = no notifications.
   */
  LISTING_WEBHOOK_URL?: string;
  /**
   * Our Discord OAuth application id (public — same one the SPA uses for PKCE).
   * When set, admin endpoints also require the bearer token to have been issued
   * to THIS app, not just to resolve to an admin user. Set it.
   */
  DISCORD_CLIENT_ID?: string;
  /**
   * The Discord app's client secret (`wrangler secret put DISCORD_CLIENT_SECRET`).
   * Only POST /auth/refresh uses it: Discord won't refresh a token without it.
   * Unset = refresh answers 503 and sessions end when their token expires.
   */
  DISCORD_CLIENT_SECRET?: string;
  /**
   * Encrypts the bot keys and board salts behind the live round
   * (`wrangler secret put LIVE_KEY_SECRET`). Unset = hosts can't turn it on, and
   * boards that have it say updates are paused.
   */
  LIVE_KEY_SECRET?: string;
  /** The TPG bot's address (wrangler.toml [vars]). Unset = a live round says paused, and no bot is asked. */
  BOT_API?: string;
  /**
   * The site's origins, comma-separated (wrangler.toml [vars], D71): the CORS allow-list and the
   * short links' open-redirect guard (lib/cors.ts). Any localhost origin is allowed besides.
   */
  ALLOWED_ORIGINS?: string;
  /**
   * The preview's read-only switch (wrangler.toml [env.preview.vars], D69). Set (to "1"), every write
   * is refused before routing and the bucket refuses writes (lib/read-only.ts). Unset or empty: off.
   * Anything else is on, "false" and a JSON var's boolean or number too (it fails closed).
   */
  READ_ONLY?: string | boolean | number;
  /**
   * Service keys, one secret per service (`SERVICE_KEY_<NAME>`), each holding
   * the SHA-256 hex of that service's key. Read public boards' KML regardless
   * of server; see lib/service-keys.ts.
   */
  [serviceKey: `SERVICE_KEY_${string}`]: string | undefined;
}
