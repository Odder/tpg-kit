// Client for the published-leaderboard resource on the Cloudflare Worker.
//
// A WorkerBackend over the site's Worker, as community.ts has (the mock is the
// same backend over a fake Worker, D40). Reuses CommunityApiError.

import { CommunityApiError } from './community';
import type { Visibility } from './types';
import { snapshotToKML, type LeaderboardSnapshot } from '@tpg-kit/board';
import type { LiveFeedSetup } from '@tpg-kit/board';
import { type ApiFetch, resolveFetch } from './fetch';

export interface LeaderboardMeta {
  schema_version: 1;
  slug: string;
  /** Owner id — only present on responses to the owner themself. */
  discord_id?: string;
  display_name: string;
  title: string;
  status: 'live' | 'final';
  round_count: number;
  competitor_count: number;
  created_ms: number;
  last_updated_ms: number;
  visibility?: Visibility;
  allowed_users?: string[];
  /** The host requested Games-page listing (a request — moderation gates it). */
  listed?: boolean;
  // Card fields for the Games-page directory (stamped at publish).
  server?: string;
  accent?: string;
  format_label?: string;
  season?: number;
  /** An admin ended the board — it stays final through re-publishes. */
  admin_final?: boolean;
  /** Owner-only: whether the board is on the Games page right now (listed,
   *  approved, and published to a server). Absent from older Workers. */
  on_games?: boolean;
}

/**
 * Why the Worker refused a board you could otherwise see: it belongs to a
 * Discord server, and membership is a permission. Signed out → `sign_in`; a
 * session without the `guilds` scope → `reconnect`; not in that server →
 * `not_member` (the server is never named).
 */
export type BoardDenial = 'sign_in' | 'reconnect' | 'not_member';

export class BoardDeniedError extends CommunityApiError {
  constructor(
    public readonly reason: BoardDenial,
    message: string,
    status: number,
  ) {
    super(message, status);
    this.name = 'BoardDeniedError';
  }
}

/** The denial a 401/403 board response carries, if that's what it is. */
async function boardDenial(res: Response): Promise<BoardDeniedError | null> {
  if (res.status !== 401 && res.status !== 403) return null;
  let body: { code?: unknown; message?: unknown } = {};
  try {
    body = await res.json();
  } catch {}
  const reason: BoardDenial = res.status === 401 ? 'sign_in' : body.code === 'reconnect' ? 'reconnect' : 'not_member';
  const message = typeof body.message === 'string' ? body.message : `Access denied (${res.status})`;
  return new BoardDeniedError(reason, message, res.status);
}

export interface LeaderboardPublishPayload {
  title: string;
  snapshot: LeaderboardSnapshot;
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

/** One public entry of the moderated Games-page directory. */
export interface DirectoryEntry {
  slug: string;
  title: string;
  status: 'live' | 'final';
  round_count: number;
  competitor_count: number;
  last_updated_ms: number;
  server?: string;
  accent?: string;
  format_label?: string;
  season?: number;
  featured?: boolean;
}

export type ListingModeration = 'pending' | 'approved' | 'featured' | 'hidden';
export type ListingAction = 'approve' | 'feature' | 'hide' | 'clear';

/** What the admin moderation queue returns per board. */
export interface AdminListingEntry extends DirectoryEntry {
  display_name: string;
  visibility: Visibility;
  listed: boolean;
  moderation: ListingModeration;
}

export interface LeaderboardBackend {
  /** Publish or update a board at `slug` (auth-required, owner-locked). */
  publish(slug: string, payload: LeaderboardPublishPayload, token: string): Promise<LeaderboardMeta>;
  /** Give the board what it needs to read the round in play (owner-only). The key is only ever sent, never read back. */
  setLive(slug: string, setup: LiveFeedSetup, token: string): Promise<void>;
  /** Stop the board reading the round in play (owner-only). Already off is fine. */
  clearLive(slug: string, token: string): Promise<void>;
  /** Fetch a board's snapshot. Returns null on 404 / hidden by its owner;
   *  throws BoardDeniedError when it belongs to a server you're not in. */
  get(slug: string, token?: string | null): Promise<LeaderboardSnapshot | null>;
  /** Fetch a board's metadata only (same rules as `get`). */
  getMeta(slug: string, token?: string | null): Promise<LeaderboardMeta | null>;
  /** The board's combined-rounds KML (same rules as `get`). */
  getKml(slug: string, token?: string | null): Promise<string | null>;
  /** Move a board to a new slug (auth-required, owner-only). Returns the new meta. */
  rename(slug: string, newSlug: string, token: string): Promise<LeaderboardMeta>;
  /** Unpublish a board (auth-required, owner-only). */
  remove(slug: string, token: string): Promise<void>;
  /** The moderated Games-page directory: approved boards of the servers the
   *  token's user is in. Empty without a token. */
  directory(token?: string | null): Promise<DirectoryEntry[]>;
  /** Request/withdraw Games-page listing (auth-required, owner-only). */
  setListed(slug: string, listed: boolean, token: string): Promise<LeaderboardMeta>;
  /** The moderation queue (admin-only). */
  adminListing(token: string): Promise<AdminListingEntry[]>;
  /** Moderate a board's listing (admin-only). */
  moderate(slug: string, action: ListingAction, token: string): Promise<ListingModeration>;
  /** End or reopen anyone's board (admin-only) — for hosts who never mark it finished. */
  adminSetStatus(slug: string, status: 'live' | 'final', token: string): Promise<'live' | 'final'>;
}

function parseRetryAfter(header: string | null): number | undefined {
  if (!header) return undefined;
  const seconds = Number(header);
  if (Number.isFinite(seconds) && seconds >= 0) return seconds * 1000;
  const dateMs = Date.parse(header);
  if (!Number.isNaN(dateMs)) return Math.max(0, dateMs - Date.now());
  return undefined;
}

// ───────── Worker implementation ────────────────────────────────────────────

class WorkerBackend implements LeaderboardBackend {
  constructor(
    private readonly baseUrl: string,
    private readonly fetch: ApiFetch,
  ) {}

  private url(slug: string, suffix = ''): string {
    return `${this.baseUrl.replace(/\/$/, '')}/leaderboards/${encodeURIComponent(slug)}${suffix}`;
  }

  private headers(token?: string | null, extra?: Record<string, string>): HeadersInit {
    const headers: Record<string, string> = { ...(extra ?? {}) };
    if (token) headers['Authorization'] = `Bearer ${token}`;
    return headers;
  }

  async publish(slug: string, payload: LeaderboardPublishPayload, token: string): Promise<LeaderboardMeta> {
    // Bake the combined-rounds KML from the same snapshot we're publishing, so the
    // board's `.kml` endpoint is always its exact twin. Built here (not at every
    // call site) so both the full publish form and the live-republish path get it.
    const body = { ...payload, kml: snapshotToKML(payload.snapshot) };
    const res = await this.fetch(this.url(slug), {
      method: 'PUT',
      credentials: 'omit',
      headers: this.headers(token, { 'Content-Type': 'application/json' }),
      body: JSON.stringify(body),
    });
    if (!res.ok) {
      const text = await res.text().catch(() => '');
      throw new CommunityApiError(`${res.status}${text ? ` — ${text}` : ''}`, res.status, parseRetryAfter(res.headers.get('Retry-After')));
    }
    return res.json();
  }

  async setLive(slug: string, setup: LiveFeedSetup, token: string): Promise<void> {
    const res = await this.fetch(this.url(slug, '/live'), {
      method: 'PUT',
      credentials: 'omit',
      headers: this.headers(token, { 'Content-Type': 'application/json' }),
      body: JSON.stringify(setup),
    });
    if (!res.ok) {
      const text = await res.text().catch(() => '');
      throw new CommunityApiError(text || `Live setup failed: ${res.status}`, res.status, parseRetryAfter(res.headers.get('Retry-After')));
    }
  }

  async clearLive(slug: string, token: string): Promise<void> {
    const res = await this.fetch(this.url(slug, '/live'), { method: 'DELETE', credentials: 'omit', headers: this.headers(token) });
    if (!res.ok && res.status !== 404) throw new CommunityApiError(`Live off failed: ${res.status}`, res.status);
  }

  async get(slug: string, token?: string | null): Promise<LeaderboardSnapshot | null> {
    const res = await this.fetch(this.url(slug), { credentials: 'omit', headers: this.headers(token) });
    if (res.status === 404) return null;
    const denial = await boardDenial(res);
    if (denial) throw denial;
    if (!res.ok) throw new CommunityApiError(`Load failed: ${res.status}`, res.status);
    return res.json();
  }

  async getMeta(slug: string, token?: string | null): Promise<LeaderboardMeta | null> {
    const res = await this.fetch(this.url(slug, '/meta'), { credentials: 'omit', headers: this.headers(token) });
    if (res.status === 404) return null;
    const denial = await boardDenial(res);
    if (denial) throw denial;
    if (!res.ok) throw new CommunityApiError(`Meta failed: ${res.status}`, res.status);
    return res.json();
  }

  async getKml(slug: string, token?: string | null): Promise<string | null> {
    const res = await this.fetch(leaderboardKmlUrl(this.baseUrl, slug), { credentials: 'omit', headers: this.headers(token) });
    if (res.status === 404) return null;
    const denial = await boardDenial(res);
    if (denial) throw denial;
    if (!res.ok) throw new CommunityApiError(`KML failed: ${res.status}`, res.status);
    return res.text();
  }

  async rename(slug: string, newSlug: string, token: string): Promise<LeaderboardMeta> {
    const res = await this.fetch(this.url(slug, '/rename'), {
      method: 'POST',
      credentials: 'omit',
      headers: this.headers(token, { 'Content-Type': 'application/json' }),
      body: JSON.stringify({ new_slug: newSlug }),
    });
    if (!res.ok) {
      const text = await res.text().catch(() => '');
      throw new CommunityApiError(`${res.status}${text ? ` — ${text}` : ''}`, res.status, parseRetryAfter(res.headers.get('Retry-After')));
    }
    return res.json();
  }

  async remove(slug: string, token: string): Promise<void> {
    const res = await this.fetch(this.url(slug), { method: 'DELETE', credentials: 'omit', headers: this.headers(token) });
    if (!res.ok && res.status !== 404) {
      throw new CommunityApiError(`Delete failed: ${res.status}`, res.status);
    }
  }

  async directory(token?: string | null): Promise<DirectoryEntry[]> {
    const base = this.baseUrl.replace(/\/$/, '');
    const res = await this.fetch(`${base}/games-directory`, { credentials: 'omit', headers: this.headers(token) });
    if (!res.ok) throw new CommunityApiError(`Directory failed: ${res.status}`, res.status);
    return res.json();
  }

  async setListed(slug: string, listed: boolean, token: string): Promise<LeaderboardMeta> {
    const res = await this.fetch(this.url(slug, '/listing'), {
      method: 'POST',
      credentials: 'omit',
      headers: this.headers(token, { 'Content-Type': 'application/json' }),
      body: JSON.stringify({ listed }),
    });
    if (!res.ok) {
      const text = await res.text().catch(() => '');
      throw new CommunityApiError(`${res.status}${text ? ` — ${text}` : ''}`, res.status);
    }
    return res.json();
  }

  async adminListing(token: string): Promise<AdminListingEntry[]> {
    const base = this.baseUrl.replace(/\/$/, '');
    const res = await this.fetch(`${base}/admin/listing`, { credentials: 'omit', headers: this.headers(token) });
    if (!res.ok) throw new CommunityApiError(`Admin listing failed: ${res.status}`, res.status);
    return res.json();
  }

  async moderate(slug: string, action: ListingAction, token: string): Promise<ListingModeration> {
    const base = this.baseUrl.replace(/\/$/, '');
    const res = await this.fetch(`${base}/admin/listing/${encodeURIComponent(slug)}`, {
      method: 'POST',
      credentials: 'omit',
      headers: this.headers(token, { 'Content-Type': 'application/json' }),
      body: JSON.stringify({ action }),
    });
    if (!res.ok) {
      const text = await res.text().catch(() => '');
      throw new CommunityApiError(`${res.status}${text ? ` — ${text}` : ''}`, res.status);
    }
    const data = (await res.json()) as { moderation: ListingModeration };
    return data.moderation;
  }

  async adminSetStatus(slug: string, status: 'live' | 'final', token: string): Promise<'live' | 'final'> {
    const base = this.baseUrl.replace(/\/$/, '');
    const res = await this.fetch(`${base}/admin/leaderboards/${encodeURIComponent(slug)}/status`, {
      method: 'POST',
      credentials: 'omit',
      headers: this.headers(token, { 'Content-Type': 'application/json' }),
      body: JSON.stringify({ status }),
    });
    if (!res.ok) {
      const text = await res.text().catch(() => '');
      throw new CommunityApiError(`${res.status}${text ? ` — ${text}` : ''}`, res.status);
    }
    const data = (await res.json()) as { status: 'live' | 'final' };
    return data.status;
  }
}

// ───────── Factory ──────────────────────────────────────────────────────────
// There is no localStorage mock: the client's mock is this same backend over a fake Worker
// (D40). createApiClient builds the backend with the site's Worker and fetch.

export function createLeaderboardBackend(baseUrl: string, fetch: ApiFetch): LeaderboardBackend {
  return new WorkerBackend(baseUrl, resolveFetch(fetch));
}

/**
 * A board's `.kml` endpoint — the combined-rounds KML (one folder per round),
 * which the Tracker import reads like a My Maps game. Lives on the API host,
 * not the SPA origin, and is permission-gated exactly like the board itself:
 * a board published to a server needs a member's token, which the Tracker
 * import sends (see `runImport` in stores/tracker.ts).
 */
export function leaderboardKmlUrl(apiUrl: string, slug: string): string {
  return `${apiUrl.replace(/\/$/, '')}/leaderboards/${encodeURIComponent(slug)}.kml`;
}

/** Slugify a title into a valid leaderboard slug (matches the Worker's SLUG_RE). */
export function slugify(input: string): string {
  const s = input
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '')
    .slice(0, 49);
  // Must start alphanumeric and be ≥2 chars.
  const trimmed = s.replace(/^-+/, '');
  return trimmed.length >= 2 ? trimmed : 'leaderboard';
}

const SLUG_RE = /^[a-z0-9][a-z0-9-]{1,48}$/;
export function isValidSlug(slug: string): boolean {
  return SLUG_RE.test(slug);
}
