// Automatic cloud backup of the host contexts.
//
// Ticks every 15 minutes (plus a fast first tick and event-triggered ticks).
// One tab at a time runs a tick (a short Web Lock — no tab is "the leader",
// so a tab frozen in the background can't stall everyone's backups), and only
// if no tab ran one in the last interval. A tick uploads every context that
// changed: its revision moved since the last upload, and the manifest
// contentHash (the context YAML) differs from the last uploaded one. What
// goes up is the context as SAVED, never what a tab has on screen. Failures
// are silent beyond the status signal: the next tick retries, and every step
// of the upload protocol is idempotent.

import { isAuthenticated, currentUser } from '@tpg-kit/shell/auth';
import { siteApi } from '@tpg-kit/shell/api';
import { committedContext, committedRevisions, contextRevisions, activeContextId, hostOutdated } from '../../stores/host';
import { kvGet, kvSet } from '@tpg-kit/browser/storage';
import { buildManifest } from './manifest';
import { BackupApiError } from '@tpg-kit/client';
import { backupStatus, setBackupStatus, setLastBackupAt, setBackupError } from './status';

export type BackupResult =
  | { ok: true }
  /** The worker's per-context rate limit (60 s) — not a failure; the change
   *  is safe locally and the next tick uploads it. */
  | { ok: false; rateLimited: true; retryAfterSec: number }
  | { ok: false; rateLimited?: false };

const BACKUP_INTERVAL_MS = 15 * 60 * 1000;
const FIRST_TICK_DELAY_MS = 60 * 1000;
const SOON_DEBOUNCE_MS = 10 * 1000;
const BLOB_UPLOAD_WIDTH = 3;

// Scoped per DISCORD ID + context: the cloud namespace is per-account (the
// worker keys everything off the validated token), so the local "what did I
// last upload" record must be too — otherwise signing into a second account
// on the same browser would see "unchanged" and never populate ITS cloud.
const lastUploadKey = (discordId: string, ctxId: string) => `tpg_backup:last:${discordId}:${ctxId}`;
const DEVICE_KEY = 'tpg_backup_device';

interface LastUploadRecord {
  contentHash: string;
  uploadedAt: number;
  /** The context's revision when uploaded — unchanged = nothing to do. */
  epoch?: number;
  rev?: number;
}

/** When any tab last ran a scheduled tick (shared, so tabs don't double up). */
const lastRunKey = (discordId: string) => `tpg_backup:last-run:${discordId}`;
const BACKUP_LOCK = 'tpg-host-backup';

/** Run `fn` holding the backup lock; `wait: false` skips when another tab has it. */
async function withBackupLock<T>(wait: boolean, fn: () => Promise<T>, skipped: T): Promise<T> {
  const locks = typeof navigator !== 'undefined' ? navigator.locks : undefined;
  if (!locks) return fn();
  return locks.request(BACKUP_LOCK, { ifAvailable: !wait }, async (lock) => (lock ? fn() : skipped));
}

let started = false;
let uploading = false;
let soonHandle: number | null = null;

/** "Chrome · Windows" — stamped into manifests so the backup list can say
 *  where each one came from. Generated once per browser profile. */
export function deviceLabel(): string {
  try {
    const stored = localStorage.getItem(DEVICE_KEY);
    if (stored) return stored;
    const ua = navigator.userAgent;
    const browser = /edg\//i.test(ua) ? 'Edge' : /firefox/i.test(ua) ? 'Firefox' : /chrome/i.test(ua) ? 'Chrome' : /safari/i.test(ua) ? 'Safari' : 'Browser';
    const os = /windows/i.test(ua)
      ? 'Windows'
      : /mac os/i.test(ua)
        ? 'macOS'
        : /android/i.test(ua)
          ? 'Android'
          : /iphone|ipad/i.test(ua)
            ? 'iOS'
            : /linux/i.test(ua)
              ? 'Linux'
              : 'Unknown';
    const label = `${browser} · ${os}`;
    localStorage.setItem(DEVICE_KEY, label);
    return label;
  } catch {
    return 'Browser';
  }
}

/** Start the periodic backup loop. Idempotent — Host.tsx calls it on mount. */
export function startBackupScheduler(): void {
  if (started) return;
  started = true;
  window.setTimeout(() => void runTick(), FIRST_TICK_DELAY_MS);
  window.setInterval(() => void runTick(), BACKUP_INTERVAL_MS);
}

/** Nudge the scheduler after a high-value event (e.g. locking a round).
 *  Debounced; the dirty check makes spurious calls free. */
export function requestBackupSoon(): void {
  if (!started) return;
  if (soonHandle !== null) window.clearTimeout(soonHandle);
  soonHandle = window.setTimeout(() => {
    soonHandle = null;
    soonPending = true;
    void runTick();
  }, SOON_DEBOUNCE_MS);
}

/**
 * Back up now (an explicit click: waits for another tab's tick rather than
 * skipping). Backs up the context this tab shows, or `ctxId`.
 * `ok: true` means the cloud is up to date (uploaded OR already current).
 */
export function backupNow(ctxId?: string): Promise<BackupResult> {
  const id = ctxId ?? activeContextId();
  return withBackupLock(true, () => performBackup(id, { manual: true }), { ok: false });
}

/** A scheduled tick: one tab at a time, at most once per interval, silent. */
async function runTick(): Promise<void> {
  if (!isAuthenticated() || hostOutdated()) return;
  const who = currentUser()?.discord_id;
  if (!who) return;
  await withBackupLock(
    false,
    async () => {
      const lastRun = await kvGet<number>(lastRunKey(who));
      // Another tab ran one recently (a requestBackupSoon nudge may run early).
      if (lastRun && Date.now() - lastRun < BACKUP_INTERVAL_MS - SOON_DEBOUNCE_MS && !soonPending) return;
      soonPending = false;
      await kvSet(lastRunKey(who), Date.now());
      for (const { id } of contextRevisions()) {
        const res = await performBackup(id, { manual: false });
        if (!res.ok && !res.rateLimited && backupStatus() === 'error') break;
      }
    },
    undefined,
  );
}

let soonPending = false;

async function performBackup(ctxId: string, opts: { manual: boolean }): Promise<BackupResult> {
  if (uploading) return { ok: false };
  // A newer build owns this browser's host data now; this tab is stale.
  if (hostOutdated()) return { ok: false };
  if (!isAuthenticated()) return { ok: false };
  const who = currentUser()?.discord_id;
  if (!who) return { ok: false };

  // D64: the revision as saved, which this tab's own edits move too (its view's doesn't).
  const rev = (await committedRevisions()).find((r) => r.id === ctxId);
  if (!rev) return { ok: false };
  const last = await kvGet<LastUploadRecord>(lastUploadKey(who, ctxId));
  // Cheap check first: the same saved revision was already uploaded.
  if (!opts.manual && last && last.epoch === rev.epoch && last.rev === rev.rev) return { ok: true };

  uploading = true;
  const statusBefore = backupStatus();
  setBackupStatus('syncing');
  try {
    const saved = await committedContext(ctxId);
    if (!saved) {
      setBackupStatus(statusBefore === 'syncing' ? 'idle' : statusBefore);
      return { ok: false };
    }
    const ctx = saved.config;
    const { manifest, blobs } = await buildManifest(ctx, saved.players, deviceLabel());

    if (last?.contentHash === manifest.contentHash) {
      await kvSet(lastUploadKey(who, ctx.id), { ...last, epoch: saved.epoch, rev: saved.rev } satisfies LastUploadRecord);
      setBackupStatus('ok');
      setBackupError(null);
      return { ok: true };
    }

    const ok = await siteApi().withAuth(async (token) => {
      let res = await siteApi().backups.putManifest(token, manifest);
      if (!res.ok) {
        // Blobs-first protocol: the worker told us which are missing.
        const missing = res.missingBlobs;
        for (let i = 0; i < missing.length; i += BLOB_UPLOAD_WIDTH) {
          await Promise.all(
            missing.slice(i, i + BLOB_UPLOAD_WIDTH).map((hash) => {
              const content = blobs.get(hash);
              if (content === undefined) {
                throw new BackupApiError(`Server wants unknown blob ${hash.slice(0, 8)}…`);
              }
              return siteApi().backups.putBlob(token, hash, content);
            }),
          );
        }
        res = await siteApi().backups.putManifest(token, manifest);
      }
      return res.ok;
    });

    if (!ok) {
      setBackupStatus('error');
      setBackupError('Backup upload was rejected — will retry.');
      return { ok: false };
    }

    await kvSet(lastUploadKey(who, ctx.id), {
      contentHash: manifest.contentHash,
      uploadedAt: Date.now(),
      epoch: saved.epoch,
      rev: saved.rev,
    } satisfies LastUploadRecord);
    setLastBackupAt(Date.now());
    setBackupStatus('ok');
    setBackupError(null);
    return { ok: true };
  } catch (e) {
    // The per-context rate limit is politeness, not failure: the change is
    // safe locally and the next tick (well past the 60 s window) uploads it.
    // Don't scare the status line red over it.
    if (e instanceof BackupApiError && e.status === 429) {
      setBackupStatus(statusBefore === 'syncing' ? 'idle' : statusBefore);
      return {
        ok: false,
        rateLimited: true,
        retryAfterSec: Math.max(1, Math.ceil((e.retryAfterMs ?? 60_000) / 1000)),
      };
    }
    console.warn('[backup] failed:', e);
    setBackupStatus('error');
    setBackupError(e instanceof Error ? e.message : String(e));
    return { ok: false };
  } finally {
    uploading = false;
  }
}
