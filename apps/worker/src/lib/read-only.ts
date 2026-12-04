// The preview's read-only gate (D69). The preview Worker reads the production bucket, so it is kept
// from writing by two layers, neither of which trusts the handlers:
//   - index.ts asks readOnlyRefusal() before routing: every method but GET, HEAD and OPTIONS is a
//     403 {"code":"read_only"}, except POST /auth/refresh, which writes nothing (it relays Discord's
//     token endpoint, and without the client secret it answers 503);
//   - the handlers get readOnlyBucket(): put, delete and the multipart uploads throw, so a read
//     that writes on the side (a cache, a migration) fails as a 500 instead of writing.
// A test runs every route and method against a seeded bucket and checks that its listing and etags
// are unchanged (test/read-only.test.ts).

import type { Env } from '../types';

/**
 * READ_ONLY is on when it's set to anything but the empty string ("1" in wrangler.toml's preview). It
 * fails closed: "false", "0", and the boolean or number a JSON var gives (`READ_ONLY = true`, `= 1`,
 * even `= false`) all turn it on. Only a var that's missing or empty leaves the Worker writable.
 */
export function isReadOnly(env: Pick<Env, 'READ_ONLY'>): boolean {
  return env.READ_ONLY !== undefined && env.READ_ONLY !== '';
}

/** The methods that never write. */
const READS = new Set(['GET', 'HEAD', 'OPTIONS']);

/** The 403 for a request that could write, or null for one that can't. */
export function readOnlyRefusal(request: Request): Response | null {
  if (READS.has(request.method)) return null;
  if (request.method === 'POST' && new URL(request.url).pathname === '/auth/refresh') return null;
  return new Response(JSON.stringify({ code: 'read_only' }), {
    status: 403,
    headers: { 'Content-Type': 'application/json', 'Cache-Control': 'no-store' },
  });
}

/** What a write to the read-only bucket throws. */
export class ReadOnlyBucketError extends Error {
  constructor(operation: string, key: string) {
    super(`The bucket is read only (READ_ONLY): ${operation} ${key} refused`);
    this.name = 'ReadOnlyBucketError';
  }
}

/**
 * The bucket with its writes taken away: head, get and list as they are; put, delete,
 * createMultipartUpload and resumeMultipartUpload throw at once, before anything reaches R2. An
 * R2Bucket method this list doesn't name fails to compile, so a new one gets a decision.
 */
export function readOnlyBucket(bucket: R2Bucket): R2Bucket {
  const refuse = (operation: string) => (key: string | string[]) => {
    throw new ReadOnlyBucketError(operation, Array.isArray(key) ? key.join(', ') : key);
  };
  const wrapped: R2Bucket = {
    head: (key) => bucket.head(key),
    get: bucket.get.bind(bucket),
    list: (options) => bucket.list(options),
    put: refuse('put'),
    delete: refuse('delete'),
    createMultipartUpload: refuse('createMultipartUpload'),
    resumeMultipartUpload: refuse('resumeMultipartUpload'),
  };
  return wrapped;
}
