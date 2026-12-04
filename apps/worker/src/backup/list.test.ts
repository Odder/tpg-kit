import { describe, expect, it, vi } from 'vitest';
import type { BackupManifest, Env } from '../types';

// The backup list reads only the front of each manifest: a host with a few
// full seasons ran the Worker out of CPU parsing every YAML just to show
// names and dates.

vi.mock('../lib/auth', () => ({
  extractBearer: (request: Request) => request.headers.get('Authorization')?.replace(/^Bearer\s+/i, '') ?? null,
  validateBearer: async (token: string | null) => (token === 'u1' ? { discord_id: 'u1', username: 'u1', global_name: null, avatar: null } : null),
}));

const enc = new TextEncoder();

/** An in-memory R2 bucket: enough of get (with range) and list (with delimiter). */
function bucket(objects: Record<string, string>) {
  const reads: { key: string; ranged: boolean }[] = [];
  const body = (bytes: Uint8Array, size: number) => ({
    size,
    text: async () => new TextDecoder().decode(bytes),
    json: async () => JSON.parse(new TextDecoder().decode(bytes)),
  });
  const b = {
    reads,
    async get(key: string, opts?: { range?: { offset: number; length: number } }) {
      if (!(key in objects)) return null;
      const all = enc.encode(objects[key]);
      reads.push({ key, ranged: !!opts?.range });
      const r = opts?.range;
      return body(r ? all.slice(r.offset, r.offset + r.length) : all, all.length);
    },
    async list({ prefix, delimiter }: { prefix: string; delimiter?: string }) {
      const keys = Object.keys(objects).filter((k) => k.startsWith(prefix));
      if (!delimiter) return { objects: keys.map((key) => ({ key })), delimitedPrefixes: [] };
      const prefixes = new Set<string>();
      for (const k of keys) {
        const rest = k.slice(prefix.length);
        const cut = rest.indexOf(delimiter);
        if (cut >= 0) prefixes.add(prefix + rest.slice(0, cut + 1));
      }
      return { objects: [], delimitedPrefixes: [...prefixes] };
    },
  };
  return b;
}

function manifest(id: string, name: string, updatedAt: number, yaml: string): BackupManifest {
  // Field order as the client's buildManifest writes it: yaml last.
  return {
    schemaVersion: 1,
    contextId: id,
    name,
    updatedAt,
    deviceLabel: 'Chrome on Windows',
    stats: { rounds: 30, lockedRounds: 29, submissions: 1200, players: 130, teams: 0, hasPublished: true },
    contentHash: 'h-' + id,
    blobs: { ['a'.repeat(64)]: 1234 },
    yaml,
  };
}

const latest = (id: string) => `backups/u1/contexts/${id}/latest.json`;

async function list(objects: Record<string, string>) {
  const { handleListBackups } = await import('./list');
  const b = bucket(objects);
  const res = await handleListBackups(new Request('https://api.test/backups/me/contexts', { headers: { Authorization: 'Bearer u1' } }), {
    CSV_BUCKET: b,
  } as unknown as Env);
  return { res, rows: res.ok ? ((await res.json()) as Record<string, unknown>[]) : [], reads: b.reads };
}

describe('backup list', () => {
  it('reads each manifest’s front only, however big its YAML', async () => {
    const big = 'round: x\n'.repeat(400_000); // ~3.6 MB
    const m = manifest('gauntlet', 'Decreasing Lines Gauntlet S1', 2000, big);
    const json = JSON.stringify(m);
    const { rows, reads } = await list({
      [latest('gauntlet')]: json,
      'backups/u1/contexts/gauntlet/v/2000.json': json,
    });
    const { yaml: _yaml, schemaVersion: _v, blobs: _b, ...expected } = m;
    expect(rows).toEqual([{ ...expected, sizeBytes: enc.encode(json).length }]);
    expect(reads).toEqual([{ key: latest('gauntlet'), ranged: true }]);
  });

  it('lists every context newest first, skipping a context with no latest', async () => {
    const { rows } = await list({
      [latest('a')]: JSON.stringify(manifest('a', 'Old', 1000, 'a: 1')),
      [latest('b')]: JSON.stringify(manifest('b', 'New', 3000, 'b: 1')),
      'backups/u1/contexts/c/v/5.json': JSON.stringify(manifest('c', 'Orphan', 5, 'c: 1')),
      [`backups/u2/contexts/x/latest.json`]: JSON.stringify(manifest('x', 'Someone else', 9000, 'x: 1')),
    });
    expect(rows.map((r) => r.name)).toEqual(['New', 'Old']);
  });

  it('is not fooled by a name that spells the yaml key', async () => {
    const name = 'Tricky ","yaml":"} name \\';
    const { rows } = await list({ [latest('t')]: JSON.stringify(manifest('t', name, 1, 'k: v')) });
    expect(rows.map((r) => r.name)).toEqual([name]);
  });

  it('reads a manifest whole when its YAML is not last', async () => {
    const { yaml, ...rest } = manifest('odd', 'Odd order', 7, 'k: v');
    const json = JSON.stringify({ yaml, ...rest });
    const { rows, reads } = await list({ [latest('odd')]: json });
    expect(rows.map((r) => r.name)).toEqual(['Odd order']);
    expect(reads.map((r) => r.ranged)).toEqual([true, false]);
  });

  it('refuses a request without a session', async () => {
    const { handleListBackups } = await import('./list');
    const res = await handleListBackups(new Request('https://api.test/backups/me/contexts'), {
      CSV_BUCKET: bucket({}),
    } as unknown as Env);
    expect(res.status).toBe(401);
  });
});
