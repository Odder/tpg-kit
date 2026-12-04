// Community Library backend client.
//
// Two implementations behind a single CommunityBackend interface:
//
// 1. The "real" backend talks to the Cloudflare Worker at VITE_CSV_API_URL.
//    Used in production and during integration testing against `wrangler dev`.
//
// 2. The localStorage-backed mock pretends to be the Worker and lets us
//    develop the entire SPA flow with no Worker, no Discord, and no network.
//    Selected by `VITE_USE_COMMUNITY_MOCK=true` (default in dev for offline
//    iteration; production builds set it to false in .env.production).
//
// The two implementations are interchangeable; pages should always import
// `communityBackend` and never know which one they got.
//
// Read methods (listCsvs / getMeta / getCsv) accept an optional token. When
// supplied, it's forwarded as a Bearer header so the Worker can broaden the
// response to include the user's own private CSVs and any list-restricted
// ones they're allowed to see. Anonymous reads only see public entries.

import type { CommunityCsvListEntry, CommunityCsvMeta, CommunityMetaPatchPayload, CommunitySessionUser, CommunityUploadPayload } from './types';
import type { AliasMapPayload } from './aliases';
import { type ApiFetch, resolveFetch } from './fetch';

// ───────── Public interface ─────────────────────────────────────────────────

export interface CommunityBackend {
  /** List every CSV the requester is allowed to see. Anonymous = public only. */
  listCsvs(token?: string | null): Promise<CommunityCsvListEntry[]>;
  /** Fetch one CSV's metadata. Returns null if not found OR access denied. */
  getMeta(discordId: string, token?: string | null): Promise<CommunityCsvMeta | null>;
  /** Fetch one CSV's canonical bytes. Returns null if not found OR access denied. */
  getCsv(discordId: string, token?: string | null): Promise<string | null>;
  /**
   * Resolve the current user from a Discord access token. Returns null if
   * the token is missing or invalid.
   */
  getCurrentUser(token: string | null): Promise<CommunitySessionUser | null>;
  /** Upload (or replace) the CSV owned by the authenticated user. */
  uploadCsv(payload: CommunityUploadPayload, token: string): Promise<CommunityCsvMeta>;
  /** Patch the authenticated user's meta (visibility / allow list). */
  patchMeta(payload: CommunityMetaPatchPayload, token: string): Promise<CommunityCsvMeta>;
  /** Delete the authenticated user's CSV (and any associated metadata). */
  deleteCsv(token: string): Promise<void>;
  /** The redacted alias map (auth-gated; no Discord ids). Null if unavailable. */
  getAliases(token: string): Promise<AliasMapPayload | null>;
}

export class CommunityApiError extends Error {
  constructor(
    message: string,
    public readonly status?: number,
    /** Retry-After header in ms, if the server provided one (typically on 429). */
    public readonly retryAfterMs?: number,
  ) {
    super(message);
    this.name = 'CommunityApiError';
  }
}

/** Parse a Retry-After header value (seconds OR HTTP-date) into milliseconds. */
function parseRetryAfter(header: string | null): number | undefined {
  if (!header) return undefined;
  const seconds = Number(header);
  if (Number.isFinite(seconds) && seconds >= 0) return seconds * 1000;
  const dateMs = Date.parse(header);
  if (!Number.isNaN(dateMs)) {
    const delta = dateMs - Date.now();
    return delta > 0 ? delta : 0;
  }
  return undefined;
}

// ───────── Real (Worker) implementation ────────────────────────────────────

class WorkerBackend implements CommunityBackend {
  constructor(
    private readonly baseUrl: string,
    private readonly fetch: ApiFetch,
  ) {}

  private url(path: string): string {
    return this.baseUrl.replace(/\/$/, '') + path;
  }

  /** Build headers, optionally including the Bearer token. */
  private headers(token?: string | null, extra?: Record<string, string>): HeadersInit {
    const headers: Record<string, string> = { ...(extra ?? {}) };
    if (token) headers['Authorization'] = `Bearer ${token}`;
    return headers;
  }

  async listCsvs(token?: string | null): Promise<CommunityCsvListEntry[]> {
    const res = await this.fetch(this.url('/csvs'), {
      credentials: 'omit',
      headers: this.headers(token),
    });
    if (!res.ok) throw new CommunityApiError(`List failed: ${res.status}`, res.status);
    return res.json();
  }

  async getMeta(discordId: string, token?: string | null): Promise<CommunityCsvMeta | null> {
    const res = await this.fetch(this.url(`/csvs/${encodeURIComponent(discordId)}/meta`), {
      credentials: 'omit',
      headers: this.headers(token),
    });
    if (res.status === 404) return null;
    if (!res.ok) throw new CommunityApiError(`Get meta failed: ${res.status}`, res.status);
    return res.json();
  }

  async getCsv(discordId: string, token?: string | null): Promise<string | null> {
    const res = await this.fetch(this.url(`/csvs/${encodeURIComponent(discordId)}`), {
      credentials: 'omit',
      headers: this.headers(token),
    });
    if (res.status === 404) return null;
    if (!res.ok) throw new CommunityApiError(`Get csv failed: ${res.status}`, res.status);
    return res.text();
  }

  async getCurrentUser(token: string | null): Promise<CommunitySessionUser | null> {
    if (!token) return null;
    const res = await this.fetch(this.url('/me'), {
      credentials: 'omit',
      headers: this.headers(token),
    });
    if (res.status === 401 || res.status === 403) return null;
    if (!res.ok) throw new CommunityApiError(`Get me failed: ${res.status}`, res.status);
    return res.json();
  }

  async uploadCsv(payload: CommunityUploadPayload, token: string): Promise<CommunityCsvMeta> {
    const res = await this.fetch(this.url('/csvs/me'), {
      method: 'PUT',
      credentials: 'omit',
      headers: this.headers(token, { 'Content-Type': 'application/json' }),
      body: JSON.stringify(payload),
    });
    if (!res.ok) {
      const text = await res.text().catch(() => '');
      const retryAfterMs = parseRetryAfter(res.headers.get('Retry-After'));
      throw new CommunityApiError(`Upload failed: ${res.status}${text ? ` — ${text}` : ''}`, res.status, retryAfterMs);
    }
    return res.json();
  }

  async patchMeta(payload: CommunityMetaPatchPayload, token: string): Promise<CommunityCsvMeta> {
    const res = await this.fetch(this.url('/csvs/me'), {
      method: 'PATCH',
      credentials: 'omit',
      headers: this.headers(token, { 'Content-Type': 'application/json' }),
      body: JSON.stringify(payload),
    });
    if (!res.ok) {
      const text = await res.text().catch(() => '');
      throw new CommunityApiError(`Patch failed: ${res.status}${text ? ` — ${text}` : ''}`, res.status);
    }
    return res.json();
  }

  async getAliases(token: string): Promise<AliasMapPayload | null> {
    const res = await this.fetch(this.url('/aliases'), {
      credentials: 'omit',
      headers: this.headers(token),
    });
    if (res.status === 401 || res.status === 403) return null;
    if (!res.ok) {
      throw new CommunityApiError(`Aliases fetch failed: ${res.status}`, res.status);
    }
    return res.json();
  }

  async deleteCsv(token: string): Promise<void> {
    const res = await this.fetch(this.url('/csvs/me'), {
      method: 'DELETE',
      credentials: 'omit',
      headers: this.headers(token),
    });
    if (!res.ok && res.status !== 404) {
      throw new CommunityApiError(`Delete failed: ${res.status}`, res.status);
    }
  }
}

// ───────── Factory ─────────────────────────────────────────────────────────
// There is no localStorage mock: the client's mock is this same backend over a fake Worker
// (D40). createApiClient builds the backend with the site's Worker and fetch.

export function createCommunityBackend(baseUrl: string, fetch: ApiFetch): CommunityBackend {
  return new WorkerBackend(baseUrl, resolveFetch(fetch));
}
