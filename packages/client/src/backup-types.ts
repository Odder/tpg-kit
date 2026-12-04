// Cloud backup wire format.
//
// A backup is one small JSON manifest wrapping the context YAML (the exact
// export format from lib/host/context-yaml) plus a set of content-addressed
// blobs. Large strings — custom geojsons, exclusion geojsons, including the
// copies frozen into every round snapshot — are pulled out of the YAML and
// replaced by "tpgblob:sha256:<hex>" placeholders, so identical geojson is
// uploaded exactly once no matter how many rounds reference it.

/** Everything shown in a backup list row + the restore diff. */
export interface BackupStats {
  rounds: number;
  lockedRounds: number;
  /** Message count: live thread + every round snapshot's thread. */
  submissions: number;
  /** Embedded (referenced) player-registry rows. */
  players: number;
  teams: number;
  hasPublished: boolean;
}

export interface BackupManifest {
  schemaVersion: 1;
  /** === HostConfig.id — the identity of a context across devices. */
  contextId: string;
  name: string;
  /** Epoch ms at capture. Client clock — display/version-naming only; the
   *  dirty check is `contentHash`. */
  updatedAt: number;
  /** "Chrome · Windows" — where this backup was taken. */
  deviceLabel: string;
  stats: BackupStats;
  /** sha256 hex of `yaml` (post-extraction) — THE change detector. */
  contentHash: string;
  /** Every blob hash `yaml` references → its UTF-8 byte size. */
  blobs: Record<string, number>;
  /** contextToYaml(strippedCtx, registry). */
  yaml: string;
}

/** GET /backups/me/contexts rows — a manifest minus its payload. */
export interface BackupListEntry {
  contextId: string;
  name: string;
  updatedAt: number;
  deviceLabel: string;
  stats: BackupStats;
  contentHash: string;
  /** Manifest object size in R2 (payload; excludes blobs). */
  sizeBytes: number;
}
