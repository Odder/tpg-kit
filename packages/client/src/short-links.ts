// Client for the short-link resource on the Cloudflare Worker.
//
// A WorkerBackend that POSTs to the site's Worker, as leaderboards.ts has (the
// mock is the same backend over a fake Worker, D40).
//
// A short link maps a code → the long share URL. The Worker mints the code and
// 302s `/s/:code` back to the URL.

import { CommunityApiError } from './community';
import { type ApiFetch, resolveFetch } from './fetch';

export interface ShortLinkResult {
  code: string;
  /** Fully-qualified short URL, e.g. https://tpg.odder.dev/s/xK9j2m */
  short_url: string;
}

export interface ShortLinkBackend {
  /** Mint a short link for a long (same-origin) share URL. */
  create(url: string): Promise<ShortLinkResult>;
}

// ───────── Worker implementation ────────────────────────────────────────────

class WorkerShortLinkBackend implements ShortLinkBackend {
  constructor(
    private readonly baseUrl: string,
    private readonly fetch: ApiFetch,
  ) {}

  async create(url: string): Promise<ShortLinkResult> {
    const res = await this.fetch(`${this.baseUrl.replace(/\/$/, '')}/s`, {
      method: 'POST',
      credentials: 'omit',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ url }),
    });
    if (!res.ok) {
      const text = await res.text().catch(() => '');
      throw new CommunityApiError(`${res.status}${text ? ` — ${text}` : ''}`, res.status);
    }
    return res.json();
  }
}

// ───────── Factory ──────────────────────────────────────────────────────────
// There is no localStorage mock or resolver: the client's mock is this same backend over a fake
// Worker (D40). createApiClient builds the backend with the site's Worker and fetch.

export function createShortLinkBackend(baseUrl: string, fetch: ApiFetch): ShortLinkBackend {
  return new WorkerShortLinkBackend(baseUrl, resolveFetch(fetch));
}

/** Convenience: mint a short link and return its full URL. */
export async function shortenUrl(shortLinkBackend: ShortLinkBackend, longUrl: string): Promise<string> {
  const result = await shortLinkBackend.create(longUrl);
  return result.short_url;
}
