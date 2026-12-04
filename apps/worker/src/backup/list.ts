// GET /backups/me/contexts — the caller's backed-up contexts, newest first.
//
// One row per context: its latest manifest minus the payload. A manifest is
// up to MAX_MANIFEST_BYTES, almost all of it the YAML, and reading every one
// whole to show names and dates ran the Worker out of CPU on a host with a
// few full seasons (the browser saw a CORS error: the platform's error page
// carries no CORS headers). So each row reads only the manifest's head: the
// client writes `yaml` LAST, and everything before it is a few KB. A manifest
// whose head doesn't end that way is read whole, as before.

import { extractBearer, validateBearer } from '../lib/auth';
import { contextsPrefix } from './limits';
import type { BackupListEntry, BackupManifest, Env } from '../types';

/** Bytes read from the front of each latest.json: room for the blob table
 *  (MAX_BLOB_REFS hashes) and the metadata, far short of any YAML. */
export const HEAD_BYTES = 64 * 1024;

const YAML_KEY = ',"yaml":';

type ManifestHead = Omit<BackupManifest, 'yaml'>;

/**
 * The manifest's fields before `yaml`, from the front of its JSON. A quote
 * inside a JSON string is always escaped, so the first `,"yaml":` is a key;
 * null when it isn't in `head` or what precedes it doesn't parse.
 */
export function manifestHead(head: string): ManifestHead | null {
  const at = head.indexOf(YAML_KEY);
  if (at < 0) return null;
  try {
    const parsed = JSON.parse(head.slice(0, at) + '}') as unknown;
    return parsed && typeof parsed === 'object' ? (parsed as ManifestHead) : null;
  } catch {
    return null;
  }
}

function row(m: ManifestHead, sizeBytes: number): BackupListEntry | null {
  if (typeof m.contextId !== 'string' || typeof m.updatedAt !== 'number') return null;
  return {
    contextId: m.contextId,
    name: m.name,
    updatedAt: m.updatedAt,
    deviceLabel: m.deviceLabel,
    stats: m.stats,
    contentHash: m.contentHash,
    sizeBytes,
  };
}

async function readRow(env: Env, key: string): Promise<BackupListEntry | null> {
  const front = await env.CSV_BUCKET.get(key, { range: { offset: 0, length: HEAD_BYTES } });
  if (!front) return null;
  const head = manifestHead(await front.text());
  if (head) return row(head, front.size);
  // Not the usual shape: the whole manifest, as the list always did.
  const whole = await env.CSV_BUCKET.get(key);
  if (!whole) return null;
  return row((await whole.json()) as BackupManifest, whole.size);
}

export async function handleListBackups(request: Request, env: Env): Promise<Response> {
  const auth = await validateBearer(extractBearer(request));
  if (!auth) return new Response('Unauthorized', { status: 401 });

  // One prefix per context (the version history under each isn't listed).
  const listing = await env.CSV_BUCKET.list({
    prefix: contextsPrefix(auth.discord_id),
    delimiter: '/',
  });

  const entries = await Promise.all(
    listing.delimitedPrefixes.map(async (prefix): Promise<BackupListEntry | null> => {
      const key = `${prefix}latest.json`;
      try {
        return await readRow(env, key);
      } catch (e) {
        // Skip unreadable entries rather than failing the whole list.
        console.warn('[backup] unreadable manifest', key, e);
        return null;
      }
    }),
  );

  const rows = entries.filter((e): e is BackupListEntry => e !== null).sort((a, b) => b.updatedAt - a.updatedAt);
  return new Response(JSON.stringify(rows), {
    status: 200,
    headers: { 'Content-Type': 'application/json' },
  });
}
