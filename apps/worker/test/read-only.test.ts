// The preview's read-only gate (D69, src/lib/read-only.ts), its parts on their own. The Worker with
// READ_ONLY set, every route with every method on a seeded bucket, is miniflare/read-only.test.ts.
import { describe, expect, it } from 'vitest';
import { isReadOnly, ReadOnlyBucketError, readOnlyBucket, readOnlyRefusal } from '../src/lib/read-only';

const BASE = 'https://api.example.invalid';
/** The one write the gate lets through: it stores nothing (routes/auth-refresh.ts). */
const isRefresh = (method: string, path: string) => method === 'POST' && path === '/auth/refresh';

describe('isReadOnly', () => {
  it('is on for any value but the empty string, off unset', () => {
    expect([isReadOnly({ READ_ONLY: '1' }), isReadOnly({ READ_ONLY: 'true' }), isReadOnly({ READ_ONLY: '0' })]).toEqual([true, true, true]);
    expect([isReadOnly({ READ_ONLY: '' }), isReadOnly({})]).toEqual([false, false]);
  });

  it('fails closed: "false", and a JSON var’s boolean or number, are on', () => {
    for (const value of ['false', 'off', ' ', true, 1, false, 0]) expect(isReadOnly({ READ_ONLY: value }), JSON.stringify(value)).toBe(true);
    // what wrangler hands the Worker for `READ_ONLY = true` or `= 1` in wrangler.toml: not a string
    expect(isReadOnly(JSON.parse('{"READ_ONLY":true}'))).toBe(true);
    expect(isReadOnly(JSON.parse('{"READ_ONLY":1}'))).toBe(true);
  });
});

describe('readOnlyRefusal', () => {
  it('lets GET, HEAD and OPTIONS through, and POST /auth/refresh', () => {
    for (const method of ['GET', 'HEAD', 'OPTIONS']) expect(readOnlyRefusal(new Request(`${BASE}/csvs/me`, { method }))).toBeNull();
    expect(readOnlyRefusal(new Request(`${BASE}/auth/refresh`, { method: 'POST' }))).toBeNull();
  });

  it('refuses every other method, anywhere, with a 403 no-store {"code":"read_only"}', async () => {
    for (const method of ['POST', 'PUT', 'PATCH', 'DELETE', 'PROPFIND']) {
      for (const path of ['/csvs/me', '/s', '/auth/refresh/', '/auth/refreshed', '/']) {
        if (isRefresh(method, path)) continue;
        const res = readOnlyRefusal(new Request(`${BASE}${path}`, { method }));
        expect(res?.status, `${method} ${path}`).toBe(403);
        expect(res?.headers.get('Content-Type')).toBe('application/json');
        expect(res?.headers.get('Cache-Control')).toBe('no-store');
        expect(await res?.json()).toEqual({ code: 'read_only' });
      }
    }
    // POST /auth/refresh only: another method there is a write like any other.
    expect(readOnlyRefusal(new Request(`${BASE}/auth/refresh`, { method: 'PUT' }))?.status).toBe(403);
  });
});

describe('readOnlyBucket', () => {
  /** A bucket that records what reaches it. */
  function recording() {
    const calls: string[] = [];
    const note =
      (name: string) =>
      (...args: unknown[]) => {
        calls.push(`${name} ${JSON.stringify(args[0])}`);
        return Promise.resolve(null);
      };
    const bucket = {
      head: note('head'),
      get: note('get'),
      list: note('list'),
      put: note('put'),
      delete: note('delete'),
      createMultipartUpload: note('createMultipartUpload'),
      resumeMultipartUpload: note('resumeMultipartUpload'),
    } as unknown as R2Bucket;
    return { bucket, calls };
  }

  it('hands head, get and list to the bucket', async () => {
    const { bucket, calls } = recording();
    const ro = readOnlyBucket(bucket);
    await ro.head('a');
    await ro.get('b');
    await ro.list({ prefix: 'c/' });
    expect(calls).toEqual(['head "a"', 'get "b"', 'list {"prefix":"c/"}']);
  });

  it('throws on put, delete and the multipart uploads at once, and nothing reaches the bucket', () => {
    const { bucket, calls } = recording();
    const ro = readOnlyBucket(bucket);
    expect(() => ro.put('csvs/x.csv', 'body')).toThrow(ReadOnlyBucketError);
    expect(() => ro.delete(['a', 'b'])).toThrow('delete a, b refused');
    expect(() => ro.createMultipartUpload('big')).toThrow(ReadOnlyBucketError);
    expect(() => ro.resumeMultipartUpload('big', 'upload-1')).toThrow(ReadOnlyBucketError);
    expect(calls).toEqual([]);
  });
});
