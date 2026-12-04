// The Host tool's cloud backups (backup/*.ts): who may do what, and the limits. backup/list.test.ts,
// beside it, tests the list; the contract suite covers the protocol's happy path, the 409, one 429
// and the 401. This pins the rest on the handlers
// with an in-memory bucket: every route is the caller's own namespace and nobody else's, the rate
// limit reads R2's own upload time (never the client's updatedAt), and each cap holds.
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { handleGetBlob, handleHeadBlob, handlePutBlob } from '../src/backup/blob';
import { handleDeleteBackup } from '../src/backup/delete';
import { handleGetBackupManifest } from '../src/backup/get-manifest';
import { handleListBackups } from '../src/backup/list';
import { handlePutBackupManifest } from '../src/backup/put-manifest';
import type { BackupManifest, Env } from '../src/types';

vi.mock('../src/lib/auth', () => ({
  extractBearer: (request: Request) => request.headers.get('Authorization')?.replace(/^Bearer\s+/i, '') ?? null,
  validateBearer: async (token: string | null) =>
    token === 'token-a' || token === 'token-b' ? { discord_id: token.slice(-1), username: token, global_name: null, avatar: null } : null,
}));

const enc = new TextEncoder();
const MIB = 1024 * 1024;

/** An in-memory R2 bucket: R2 stamps `uploaded` itself, on the clock, as a put lands. */
function memoryBucket() {
  const objects = new Map<string, { value: string; size: number; uploaded: Date }>();
  const writes: string[] = [];
  const meta = (key: string) => {
    const o = objects.get(key)!;
    return { key, size: o.size, uploaded: o.uploaded };
  };
  return {
    objects,
    writes,
    /** An object of `size` bytes whose content doesn't matter (the quota reads sizes only). */
    seed(key: string, value: string, size = enc.encode(value).length, uploaded = new Date(0)) {
      objects.set(key, { value, size, uploaded });
    },
    async head(key: string) {
      return objects.has(key) ? meta(key) : null;
    },
    async get(key: string, options?: { range?: { offset: number; length: number } }) {
      const o = objects.get(key);
      if (!o) return null;
      const r = options?.range;
      const bytes = enc.encode(o.value);
      const text = new TextDecoder().decode(r ? bytes.slice(r.offset, r.offset + r.length) : bytes);
      return { ...meta(key), body: text, text: async () => text, json: async () => JSON.parse(text) };
    },
    async list({ prefix, delimiter }: { prefix: string; delimiter?: string; cursor?: string }) {
      const keys = [...objects.keys()].filter((k) => k.startsWith(prefix)).sort();
      if (!delimiter) return { objects: keys.map(meta), delimitedPrefixes: [], truncated: false };
      const prefixes = new Set<string>();
      for (const k of keys) {
        const cut = k.slice(prefix.length).indexOf(delimiter);
        if (cut >= 0) prefixes.add(k.slice(0, prefix.length + cut + 1));
      }
      return { objects: [], delimitedPrefixes: [...prefixes], truncated: false };
    },
    async put(key: string, value: string) {
      writes.push(`put ${key}`);
      objects.set(key, { value, size: enc.encode(value).length, uploaded: new Date(Date.now()) });
      return meta(key);
    },
    async delete(keys: string | string[]) {
      for (const k of [keys].flat()) {
        writes.push(`delete ${k}`);
        objects.delete(k);
      }
    },
  };
}

let bucket: ReturnType<typeof memoryBucket>;
let env: Env;
const T0 = Date.UTC(2030, 0, 1);

beforeEach(() => {
  vi.useFakeTimers({ toFake: ['Date'] });
  vi.setSystemTime(T0);
  bucket = memoryBucket();
  env = { CSV_BUCKET: bucket } as unknown as Env;
});
afterEach(() => {
  vi.useRealTimers();
});

async function sha256(text: string): Promise<string> {
  const digest = await crypto.subtle.digest('SHA-256', enc.encode(text));
  return [...new Uint8Array(digest)].map((b) => b.toString(16).padStart(2, '0')).join('');
}

function manifest(ctx: string, updatedAt: number, blobs: Record<string, number> = {}, yaml = 'k: v'): BackupManifest {
  return {
    schemaVersion: 1,
    contextId: ctx,
    name: `Context ${ctx}`,
    updatedAt,
    deviceLabel: 'A browser',
    stats: { rounds: 1, lockedRounds: 0, submissions: 2, players: 3, teams: 0, hasPublished: false },
    contentHash: 'c'.repeat(64),
    blobs,
    yaml,
  } as BackupManifest;
}

const req = (token: string | null, method = 'GET', body?: string) =>
  new Request('https://api.example.invalid/backups/me', {
    method,
    headers: token ? { Authorization: `Bearer ${token}` } : {},
    ...(body === undefined ? {} : { body }),
  });
const put = (token: string | null, ctx: string, m: unknown) =>
  handlePutBackupManifest(req(token, 'PUT', typeof m === 'string' ? m : JSON.stringify(m)), env, ctx);
const latest = (user: string, ctx: string) => `backups/${user}/contexts/${ctx}/latest.json`;

describe('who may do what', () => {
  it('refuses every route without a session Discord takes, and writes nothing', async () => {
    const hash = await sha256('blob');
    for (const token of [null, 'not-a-token', 'tpgsk_a-service-key']) {
      const answers = [
        await handleListBackups(req(token), env),
        await handleGetBackupManifest(req(token), env, 'ctx'),
        await put(token, 'ctx', manifest('ctx', 1)),
        await handleDeleteBackup(req(token, 'DELETE'), env, 'ctx'),
        await handleHeadBlob(req(token, 'HEAD'), env, hash),
        await handleGetBlob(req(token), env, hash),
        await handlePutBlob(req(token, 'PUT', 'blob'), env, hash),
      ];
      expect(answers.map((r) => r.status)).toEqual([401, 401, 401, 401, 401, 401, 401]);
    }
    expect(bucket.writes).toEqual([]);
  });

  it("keeps each caller to their own backups: someone else's are never seen, changed or deleted", async () => {
    const hash = await sha256('a blob');
    bucket.seed(latest('a', 'ctx'), JSON.stringify(manifest('ctx', 5)));
    bucket.seed(`backups/a/blobs/${hash}`, 'a blob');
    expect((await handleGetBackupManifest(req('token-b'), env, 'ctx')).status).toBe(404);
    expect((await handleHeadBlob(req('token-b', 'HEAD'), env, hash)).status).toBe(404);
    expect((await handleGetBlob(req('token-b'), env, hash)).status).toBe(404);
    expect(await (await handleListBackups(req('token-b'), env)).json()).toEqual([]);
    expect((await handleDeleteBackup(req('token-b', 'DELETE'), env, 'ctx')).status).toBe(204);
    expect((await handlePutBlob(req('token-b', 'PUT', 'a blob'), env, hash)).status).toBe(200);
    expect(bucket.writes).toEqual([`put backups/b/blobs/${hash}`]);
    expect((await handleGetBackupManifest(req('token-a'), env, 'ctx')).status).toBe(200);
    expect(((await (await handleListBackups(req('token-a'), env)).json()) as unknown[]).length).toBe(1);
  });

  it("refuses a context id the keys can't take", async () => {
    for (const ctx of ['a b', '../x', 'a/b', 'x'.repeat(65), '']) {
      const answers = [
        await handleGetBackupManifest(req('token-a'), env, ctx),
        await put('token-a', ctx, manifest(ctx, 1)),
        await handleDeleteBackup(req('token-a', 'DELETE'), env, ctx),
      ];
      expect([ctx, answers.map((r) => r.status)]).toEqual([ctx, [400, 400, 400]]);
    }
    expect(bucket.writes).toEqual([]);
  });
});

describe('the limits', () => {
  it("rate-limits a context by when R2 stored its latest manifest, never by the client's updatedAt", async () => {
    expect((await put('token-a', 'ctx', manifest('ctx', 1000))).status).toBe(200);
    vi.setSystemTime(T0 + 30_000);
    // An updatedAt from long ago (or the future) changes nothing: the server's clock decides.
    for (const updatedAt of [1, T0 - 86_400_000, T0 + 86_400_000]) {
      const res = await put('token-a', 'ctx', manifest('ctx', updatedAt));
      expect([res.status, res.headers.get('Retry-After')]).toEqual([429, '30']);
    }
    vi.setSystemTime(T0 + 59_500);
    expect((await put('token-a', 'ctx', manifest('ctx', 2000))).headers.get('Retry-After')).toBe('1');
    vi.setSystemTime(T0 + 60_000);
    expect((await put('token-a', 'ctx', manifest('ctx', 2000))).status).toBe(200);
    // Another context, or another user, isn't held up.
    expect((await put('token-a', 'other', manifest('other', 1))).status).toBe(200);
    expect((await put('token-b', 'ctx', manifest('ctx', 1))).status).toBe(200);
  });

  it('holds a user to 20 contexts; one they have can still be updated', async () => {
    for (let i = 0; i < 20; i++) bucket.seed(latest('a', `ctx-${i}`), JSON.stringify(manifest(`ctx-${i}`, 1)));
    expect(await (await put('token-a', 'ctx-new', manifest('ctx-new', 1))).text()).toBe('Backup limit reached (20 contexts)');
    expect((await put('token-a', 'ctx-3', manifest('ctx-3', 2))).status).toBe(200);
    expect((await put('token-b', 'ctx-new', manifest('ctx-new', 1))).status).toBe(200);
  });

  it('writes no manifest whose blobs are not all up, and says which are missing', async () => {
    const have = await sha256('have');
    const missing = await sha256('missing');
    bucket.seed(`backups/a/blobs/${have}`, 'have');
    const res = await put('token-a', 'ctx', manifest('ctx', 1, { [have]: 4, [missing]: 7 }));
    expect([res.status, await res.json()]).toEqual([409, { missingBlobs: [missing] }]);
    expect(bucket.writes).toEqual([]);
  });

  it('caps a manifest at 4 MiB of UTF-8, not of characters', async () => {
    const yaml = 'ø'.repeat(2 * MIB + 10); // 2 MiB of characters, 4 MiB and more of bytes
    expect((await put('token-a', 'ctx', manifest('ctx', 1, {}, yaml))).status).toBe(413);
    expect((await put('token-a', 'ctx', manifest('ctx', 1, {}, 'ø'.repeat(MIB)))).status).toBe(200);
  });

  it('keeps the latest and the ten newest versions', async () => {
    for (let i = 1; i <= 12; i++) {
      vi.setSystemTime(T0 + i * 60_000);
      expect((await put('token-a', 'ctx', manifest('ctx', 1000 + i))).status).toBe(200);
    }
    const versions = [...bucket.objects.keys()].filter((k) => k.includes('/v/'));
    expect(versions.sort()).toEqual(Array.from({ length: 10 }, (_, i) => `backups/a/contexts/ctx/v/${1003 + i}.json`));
    expect(JSON.parse(bucket.objects.get(latest('a', 'ctx'))!.value).updatedAt).toBe(1012);
  });

  it("stores a blob only under its content's own hash, at most 8 MiB, within 200 MiB a user", async () => {
    expect(await (await handlePutBlob(req('token-a', 'PUT', 'not that'), env, 'ab'.repeat(32))).text()).toBe('Hash mismatch');
    const big = 'x'.repeat(8 * MIB + 1);
    expect((await handlePutBlob(req('token-a', 'PUT', big), env, await sha256(big))).status).toBe(413);
    bucket.seed('backups/a/blobs/'.concat('0'.repeat(64)), '', 200 * MIB - 3);
    const four = 'four';
    expect(await (await handlePutBlob(req('token-a', 'PUT', four), env, await sha256(four))).text()).toBe('Backup storage quota exceeded');
    expect((await handlePutBlob(req('token-b', 'PUT', four), env, await sha256(four))).status).toBe(200);
    expect(bucket.writes).toEqual([`put backups/b/blobs/${await sha256(four)}`]);
  });

  it('takes a blob it has again as a success, without writing it', async () => {
    const hash = await sha256('same');
    bucket.seed(`backups/a/blobs/${hash}`, 'same');
    const res = await handlePutBlob(req('token-a', 'PUT', 'whatever the body'), env, hash);
    expect([res.status, await res.json()]).toEqual([200, { ok: true }]);
    expect(bucket.writes).toEqual([]);
  });

  it("deletes a context's manifest and versions, never its blobs", async () => {
    const hash = await sha256('kept');
    expect((await handlePutBlob(req('token-a', 'PUT', 'kept'), env, hash)).status).toBe(200);
    expect((await put('token-a', 'ctx', manifest('ctx', 7, { [hash]: 4 }))).status).toBe(200);
    expect((await handleDeleteBackup(req('token-a', 'DELETE'), env, 'ctx')).status).toBe(204);
    expect([...bucket.objects.keys()]).toEqual([`backups/a/blobs/${hash}`]);
  });

  it("deletes the one context it's asked to, and none of the caller's others, a name it starts included", async () => {
    for (const ctx of ['ctx', 'ctx2', 'ctx-b', 'other']) {
      expect((await put('token-a', ctx, manifest(ctx, 7))).status, ctx).toBe(200);
      vi.setSystemTime(Date.now() + 61_000);
      expect((await put('token-a', ctx, manifest(ctx, 8))).status, ctx).toBe(200);
    }
    const before = [...bucket.objects.keys()].sort();
    expect(before.filter((k) => k.startsWith('backups/a/contexts/ctx/')).length).toBe(3); // latest and two versions
    expect((await handleDeleteBackup(req('token-a', 'DELETE'), env, 'ctx')).status).toBe(204);
    expect([...bucket.objects.keys()].sort()).toEqual(before.filter((k) => !k.startsWith('backups/a/contexts/ctx/')));
    for (const ctx of ['ctx2', 'ctx-b', 'other']) expect((await handleGetBackupManifest(req('token-a'), env, ctx)).status, ctx).toBe(200);
    expect((await handleGetBackupManifest(req('token-a'), env, 'ctx')).status).toBe(404);
  });
});
