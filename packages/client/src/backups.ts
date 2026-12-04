// Cloud-backup backend client: one BackupBackend interface and its Worker
// implementation (the mock is the same backend over a fake Worker, D40).
//
// Upload protocol (the worker enforces it too): blobs first, manifest LAST.
// putManifest returns { missingBlobs } instead of writing when any referenced
// blob is absent, so a listed backup is always fully restorable.

import { type ApiFetch, resolveFetch } from './fetch';
import type { BackupListEntry, BackupManifest } from './backup-types';

export interface BackupBackend {
  list(token: string): Promise<BackupListEntry[]>;
  getManifest(token: string, ctxId: string): Promise<BackupManifest | null>;
  /** Writes only when every referenced blob already exists upstream. */
  putManifest(token: string, m: BackupManifest): Promise<{ ok: true } | { ok: false; missingBlobs: string[] }>;
  hasBlob(token: string, hash: string): Promise<boolean>;
  /** Idempotent — a no-op when the hash already exists. */
  putBlob(token: string, hash: string, content: string): Promise<void>;
  getBlob(token: string, hash: string): Promise<string | null>;
  deleteBackup(token: string, ctxId: string): Promise<void>;
}

export class BackupApiError extends Error {
  constructor(
    message: string,
    public readonly status?: number,
    /** Retry-After header in ms, if the server provided one (typically on 429). */
    public readonly retryAfterMs?: number,
  ) {
    super(message);
    this.name = 'BackupApiError';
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

class WorkerBackupBackend implements BackupBackend {
  constructor(
    private readonly baseUrl: string,
    private readonly fetch: ApiFetch,
  ) {}

  private url(path: string): string {
    return this.baseUrl.replace(/\/$/, '') + path;
  }

  private headers(token: string, extra?: Record<string, string>): HeadersInit {
    return { Authorization: `Bearer ${token}`, ...(extra ?? {}) };
  }

  async list(token: string): Promise<BackupListEntry[]> {
    const res = await this.fetch(this.url('/backups/me/contexts'), {
      credentials: 'omit',
      headers: this.headers(token),
    });
    if (!res.ok) throw new BackupApiError(`Backup list failed: ${res.status}`, res.status);
    return res.json();
  }

  async getManifest(token: string, ctxId: string): Promise<BackupManifest | null> {
    const res = await this.fetch(this.url(`/backups/me/contexts/${encodeURIComponent(ctxId)}`), {
      credentials: 'omit',
      headers: this.headers(token),
    });
    if (res.status === 404) return null;
    if (!res.ok) throw new BackupApiError(`Backup fetch failed: ${res.status}`, res.status);
    return res.json();
  }

  async putManifest(token: string, m: BackupManifest): Promise<{ ok: true } | { ok: false; missingBlobs: string[] }> {
    const res = await this.fetch(this.url(`/backups/me/contexts/${encodeURIComponent(m.contextId)}`), {
      method: 'PUT',
      credentials: 'omit',
      headers: this.headers(token, { 'Content-Type': 'application/json' }),
      body: JSON.stringify(m),
    });
    if (res.status === 409) {
      const body = (await res.json().catch(() => null)) as { missingBlobs?: string[] } | null;
      return { ok: false, missingBlobs: body?.missingBlobs ?? [] };
    }
    if (!res.ok) {
      const text = await res.text().catch(() => '');
      throw new BackupApiError(`Backup upload failed: ${res.status}${text ? ` — ${text}` : ''}`, res.status, parseRetryAfter(res.headers.get('Retry-After')));
    }
    return { ok: true };
  }

  async hasBlob(token: string, hash: string): Promise<boolean> {
    const res = await this.fetch(this.url(`/backups/me/blobs/${hash}`), {
      method: 'HEAD',
      credentials: 'omit',
      headers: this.headers(token),
    });
    if (res.status === 404) return false;
    if (!res.ok) throw new BackupApiError(`Blob check failed: ${res.status}`, res.status);
    return true;
  }

  async putBlob(token: string, hash: string, content: string): Promise<void> {
    const res = await this.fetch(this.url(`/backups/me/blobs/${hash}`), {
      method: 'PUT',
      credentials: 'omit',
      headers: this.headers(token, { 'Content-Type': 'text/plain; charset=utf-8' }),
      body: content,
    });
    if (!res.ok) {
      const text = await res.text().catch(() => '');
      throw new BackupApiError(`Blob upload failed: ${res.status}${text ? ` — ${text}` : ''}`, res.status);
    }
  }

  async getBlob(token: string, hash: string): Promise<string | null> {
    const res = await this.fetch(this.url(`/backups/me/blobs/${hash}`), {
      credentials: 'omit',
      headers: this.headers(token),
    });
    if (res.status === 404) return null;
    if (!res.ok) throw new BackupApiError(`Blob fetch failed: ${res.status}`, res.status);
    return res.text();
  }

  async deleteBackup(token: string, ctxId: string): Promise<void> {
    const res = await this.fetch(this.url(`/backups/me/contexts/${encodeURIComponent(ctxId)}`), {
      method: 'DELETE',
      credentials: 'omit',
      headers: this.headers(token),
    });
    if (!res.ok && res.status !== 404) {
      throw new BackupApiError(`Backup delete failed: ${res.status}`, res.status);
    }
  }
}

// ───────── Factory ─────────────────────────────────────────────────────────
// There is no kv-backed mock: the client's mock is this same backend over a fake Worker (D40).
// createApiClient builds the backend with the site's Worker and fetch.

export function createBackupBackend(baseUrl: string, fetch: ApiFetch): BackupBackend {
  return new WorkerBackupBackend(baseUrl, resolveFetch(fetch));
}
