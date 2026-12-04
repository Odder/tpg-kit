// Build / unpack cloud-backup manifests.
//
// buildManifest is deterministic for a given context + registry: the YAML is
// the exact context-yaml export (with big strings blob-extracted), and
// `contentHash` hashes that YAML — so "did anything change since the last
// backup" is a string compare, immune to clock skew.

import type { HostConfig, HostPlayer } from '@tpg-kit/scoring';
import { contextToYaml, contextFromYaml, contextPlayersFromYaml } from '@tpg-kit/scoring';
import { extractBlobs, injectBlobs, sha256Hex } from './blobs';
import type { BackupManifest, BackupStats } from '@tpg-kit/client';

const encoder = new TextEncoder();

export function computeStats(ctx: HostConfig, embeddedPlayers: number): BackupStats {
  const rounds = ctx.rounds ?? [];
  const snapshotMessages = rounds.reduce((sum, r) => sum + (r.snapshot?.threadMessages?.length ?? 0), 0);
  return {
    rounds: rounds.length,
    lockedRounds: rounds.filter((r) => r.status === 'locked').length,
    submissions: (ctx.threadMessages?.length ?? 0) + snapshotMessages,
    players: embeddedPlayers,
    teams: ctx.teams?.length ?? 0,
    hasPublished: !!ctx.published,
  };
}

export async function buildManifest(
  ctx: HostConfig,
  registry: readonly HostPlayer[],
  deviceLabel: string,
  updatedAt: number = Date.now(),
): Promise<{ manifest: BackupManifest; blobs: Map<string, string> }> {
  const { stripped, blobs } = await extractBlobs(ctx);
  const yaml = contextToYaml(stripped, registry);
  const contentHash = await sha256Hex(yaml);

  const blobSizes: Record<string, number> = {};
  for (const [hash, content] of blobs) blobSizes[hash] = encoder.encode(content).length;

  const manifest: BackupManifest = {
    schemaVersion: 1,
    contextId: ctx.id,
    name: ctx.name,
    updatedAt,
    deviceLabel,
    stats: computeStats(ctx, contextPlayersFromYaml(yaml).length),
    contentHash,
    blobs: blobSizes,
    yaml,
  };
  return { manifest, blobs };
}

/**
 * Reassemble a HostConfig from a manifest + its blobs. Restores the ORIGINAL
 * context id (a context is one logical thing across devices) and keeps
 * `published` — a cloud restore is the same user reclaiming their own state,
 * unlike a manual file import. Throws if the YAML is unparseable or `blobText`
 * cannot produce a referenced blob.
 */
export function manifestToContext(m: BackupManifest, blobText: (hash: string) => string): { ctx: HostConfig; players: HostPlayer[] } {
  const parsed = contextFromYaml(m.yaml);
  if (!parsed) throw new Error('Backup manifest contains no readable context');
  const known = new Set(Object.keys(m.blobs));
  const ctx = injectBlobs({ ...parsed, id: m.contextId }, known, blobText);
  return { ctx, players: contextPlayersFromYaml(m.yaml) };
}
