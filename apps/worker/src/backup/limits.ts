// Hard limits for the context-backup endpoints. Generous for real hosting
// (a season YAML with geojson extracted is usually well under 1 MB) while
// keeping a hostile client from turning the bucket into free object storage.

/** Manifest JSON body cap (post-extraction YAML + metadata). */
export const MAX_MANIFEST_BYTES = 4 * 1024 * 1024;

/** Single blob cap (one geojson dataset). */
export const MAX_BLOB_BYTES = 8 * 1024 * 1024;

/** Distinct backed-up contexts per user. */
export const MAX_CONTEXTS = 20;

/** Version history kept per context (latest.json + the last N snapshots). */
export const KEEP_VERSIONS = 10;

/** Blob references a single manifest may carry. */
export const MAX_BLOB_REFS = 300;

/** Total blob bytes per user across all contexts/versions. */
export const MAX_TOTAL_BLOB_BYTES = 200 * 1024 * 1024;

/** Minimum interval between manifest PUTs per context (the client backs up
 *  at most every 15 min; 60 s stops a runaway loop, not a real user). */
export const MIN_PUT_INTERVAL_MS = 60 * 1000;

// ─── R2 key layout ───────────────────────────────────────────
// backups/<discord_id>/contexts/<ctxId>/latest.json
// backups/<discord_id>/contexts/<ctxId>/v/<updatedAt>.json
// backups/<discord_id>/blobs/<sha256hex>
//
// Blobs are per-user on purpose: cross-user dedup would leak content
// existence between users, and the dedup that matters (the same geojson in
// every round snapshot) is entirely within one user's data.

export const contextsPrefix = (discordId: string) => `backups/${discordId}/contexts/`;
export const contextPrefix = (discordId: string, ctxId: string) => `backups/${discordId}/contexts/${ctxId}/`;
export const latestKey = (discordId: string, ctxId: string) => `backups/${discordId}/contexts/${ctxId}/latest.json`;
export const versionKey = (discordId: string, ctxId: string, updatedAt: number) => `backups/${discordId}/contexts/${ctxId}/v/${updatedAt}.json`;
export const versionsPrefix = (discordId: string, ctxId: string) => `backups/${discordId}/contexts/${ctxId}/v/`;
export const blobsPrefix = (discordId: string) => `backups/${discordId}/blobs/`;
export const blobKey = (discordId: string, hash: string) => `backups/${discordId}/blobs/${hash}`;
