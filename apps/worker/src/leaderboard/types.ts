// Worker-side types for published leaderboard snapshots. Parallel to the CSV
// resource, but keyed by a pretty slug and many-per-user instead of one-per-user.
//
// The snapshot body itself is opaque to the Worker — it's the baked
// LeaderboardSnapshot from the SPA (src/lib/leaderboard/snapshot.ts). The Worker
// only stores it and derives display metadata; it never interprets its contents.

import type { Visibility } from '../types';

/** Metadata stored at `leaderboards/{slug}.meta.json`. */
export interface LeaderboardMeta {
  schema_version: 1;
  slug: string;
  /** Owner — only this Discord user can overwrite or delete the slug. */
  discord_id: string;
  display_name: string;
  title: string;
  status: 'live' | 'final';
  round_count: number;
  competitor_count: number;
  created_ms: number;
  last_updated_ms: number;
  visibility?: Visibility;
  allowed_users?: string[];
  /**
   * The host requested a spot on the Games-page directory. A request, not the
   * gate — the board only actually lists once a moderator approves it (see
   * leaderboard/listing.ts). Preserved across re-publishes and renames.
   */
  listed?: boolean;
  /** Last listing toggle (rate-limits request/withdraw flips — never public). */
  listing_toggled_ms?: number;
  /**
   * An admin marked this board ended. It stays final through the host's own
   * re-publishes (they can still update results); only an admin reopens it.
   */
  admin_final?: boolean;
  // ── Card fields (from the publish payload; the snapshot stays opaque) ──
  /**
   * The Discord server the board belongs to, as a registry label ("CG"; older
   * boards may hold an alias like "CGCORD"). Only its members see the board
   * (scope.ts) and the directory groups by it. Publish only accepts a server
   * the publisher is in.
   */
  server?: string;
  /** Game colour (#rrggbb) the host set. */
  accent?: string;
  /** Format label ("Standard", "Gauntlet", …). */
  format_label?: string;
  /** Season number, when the host set one. */
  season?: number;
}

/** What the SPA PUTs to `/leaderboards/{slug}`. */
export interface LeaderboardPublishPayload {
  title: string;
  /** The baked snapshot — stored verbatim, opaque to the Worker. */
  snapshot: unknown;
  /**
   * Combined-rounds KML, baked from the same snapshot by the SPA and stored
   * verbatim (opaque). Optional — older clients omit it, and a board simply has
   * no `.kml` until its next publish. Served at `GET /leaderboards/{slug}.kml`.
   */
  kml?: string;
  status?: 'live' | 'final';
  round_count?: number;
  competitor_count?: number;
  visibility?: Visibility;
  allowed_users?: string[];
  /** Card fields for the Games-page directory (see LeaderboardMeta). */
  server?: string;
  accent?: string;
  format_label?: string;
  season?: number;
}

/** Slugs: lowercase, start alphanumeric, 2–49 chars of [a-z0-9-]. */
const SLUG_RE = /^[a-z0-9][a-z0-9-]{1,48}$/;
export function isValidSlug(slug: string): boolean {
  return SLUG_RE.test(slug);
}

export const SNAPSHOT_KEY = (slug: string) => `leaderboards/${slug}.json`;
export const META_KEY = (slug: string) => `leaderboards/${slug}.meta.json`;
export const KML_KEY = (slug: string) => `leaderboards/${slug}.kml`;
/** The live round's encrypted bot key and salt (live-config.ts). No route serves it. */
export const LIVE_KEY = (slug: string) => `leaderboards/${slug}.live.json`;

/** Max stored snapshot size (post-serialization). Competitions stay well under. */
export const MAX_SNAPSHOT_BYTES = 2 * 1_048_576; // 2 MiB
/** Max stored KML size. XML is chattier than the snapshot, so allow more headroom. */
export const MAX_KML_BYTES = 4 * 1_048_576; // 4 MiB
export const MAX_TITLE_LENGTH = 120;
/** Minimum interval between publishes to the SAME slug (live-sync friendly). */
export const MIN_PUBLISH_INTERVAL_MS = 3_000;
/** Minimum interval between listing request/withdraw flips on the SAME slug. */
export const LISTING_TOGGLE_INTERVAL_MS = 60_000;
