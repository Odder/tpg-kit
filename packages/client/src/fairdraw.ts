/**
 * api.ts — store & fetch Fair Draw contracts.
 *
 * A contract pins the FULL generation settings (countries, custom GeoJSON,
 * weights, exclusions…) so it's usually too big for a URL. We store the canonical
 * JSON on the csv-share Worker + R2 and share a short code; the code addresses an
 * immutable blob and the spec hash proves it wasn't swapped.
 *
 * A WorkerBackend over the site's Worker, as short-links.ts and leaderboards.ts
 * have (the mock is the same backend over a fake Worker, D40).
 *
 * Worker contract:
 *   POST /fairdraw   { contract }            -> { code, spec_hash }
 *   GET  /fairdraw/:code                     -> { contract, spec_hash }
 * The stored blob is immutable and world-readable (no PII — it's draw rules).
 */

import { CommunityApiError } from './community';
import type { FairDrawContract } from '@tpg-kit/fairdraw';
import { contractHash } from '@tpg-kit/fairdraw';
import { type ApiFetch, resolveFetch } from './fetch';

export interface StoredContract {
  code: string;
  /** SHA-256 of the canonical contract — the commitment. */
  specHash: string;
  /** Fully-qualified verify URL, e.g. https://tpg.odder.dev/verify?c=xK9j2m */
  url: string;
}

export interface ContractBackend {
  put(contract: FairDrawContract): Promise<StoredContract>;
  get(code: string): Promise<FairDrawContract | null>;
}

/** Build the verify URL for a code (same-origin). */
export function verifyUrl(code: string): string {
  return `${window.location.origin}/verify?c=${encodeURIComponent(code)}`;
}

// ───────── Worker implementation ────────────────────────────────────────────

class WorkerContractBackend implements ContractBackend {
  constructor(
    private readonly baseUrl: string,
    private readonly fetch: ApiFetch,
  ) {}

  private root(): string {
    return `${this.baseUrl.replace(/\/$/, '')}/fairdraw`;
  }

  async put(contract: FairDrawContract): Promise<StoredContract> {
    const res = await this.fetch(this.root(), {
      method: 'POST',
      credentials: 'omit',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ contract }),
    });
    if (!res.ok) {
      const text = await res.text().catch(() => '');
      throw new CommunityApiError(`${res.status}${text ? ` — ${text}` : ''}`, res.status);
    }
    const data = await res.json();
    return { code: data.code, specHash: data.spec_hash ?? contractHash(contract).hex, url: verifyUrl(data.code) };
  }

  async get(code: string): Promise<FairDrawContract | null> {
    const res = await this.fetch(`${this.root()}/${encodeURIComponent(code)}`, { credentials: 'omit' });
    if (res.status === 404) return null;
    if (!res.ok) {
      const text = await res.text().catch(() => '');
      throw new CommunityApiError(`${res.status}${text ? ` — ${text}` : ''}`, res.status);
    }
    const data = await res.json();
    return (data.contract ?? data) as FairDrawContract;
  }
}

// ───────── Factory ──────────────────────────────────────────────────────────
// There is no localStorage mock: the client's mock is this same backend over a fake Worker
// (D40). createApiClient builds the backend.

export function createContractBackend(baseUrl: string, fetch: ApiFetch): ContractBackend {
  return new WorkerContractBackend(baseUrl, resolveFetch(fetch));
}
