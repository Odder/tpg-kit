// Shared cloud-restore pipeline, used by the Contexts page (CloudBackupCard)
// and the fresh-user onboarding splash. All-or-nothing: the manifest and
// EVERY blob download before anything local is touched.

import { siteApi } from '@tpg-kit/shell/api';
import { replaceContextFromBackup } from '../../stores/host';
import type { HostConfig, HostPlayer } from '@tpg-kit/scoring';
import { manifestToContext } from './manifest';
import type { BackupManifest } from '@tpg-kit/client';

/** A fully-downloaded restore, ready to apply (or to show in a diff dialog). */
export interface RestoreCandidate {
  manifest: BackupManifest;
  ctx: HostConfig;
  players: HostPlayer[];
}

/**
 * Download a backup's manifest + all blobs and reassemble the context.
 * Returns null when there's no recoverable session; throws on missing data.
 */
export async function fetchRestoreCandidate(ctxId: string): Promise<RestoreCandidate | null> {
  return siteApi().withAuth(async (token) => {
    const manifest = await siteApi().backups.getManifest(token, ctxId);
    if (!manifest) throw new Error('Backup no longer exists');
    const hashes = Object.keys(manifest.blobs);
    const contents = await Promise.all(hashes.map((h) => siteApi().backups.getBlob(token, h)));
    const blobText = new Map<string, string>();
    hashes.forEach((h, i) => {
      if (contents[i] === null) throw new Error(`Backup is missing a data blob (${h.slice(0, 8)}…)`);
      blobText.set(h, contents[i]!);
    });
    const { ctx, players } = manifestToContext(manifest, (h) => {
      const text = blobText.get(h);
      if (text === undefined) throw new Error(`Backup is missing a data blob (${h.slice(0, 8)}…)`);
      return text;
    });
    return { manifest, ctx, players };
  });
}

/**
 * Apply a downloaded restore: overwrite/create the context by id and merge the
 * embedded players, in one save. Every tab drops its unsaved edits to the
 * replaced copy (with a notice) rather than replaying them onto the restore.
 * Returns the replaced local context (for Undo), or null if none existed.
 */
export async function applyRestore(candidate: RestoreCandidate): Promise<HostConfig | null> {
  return replaceContextFromBackup(candidate.ctx, candidate.players);
}
