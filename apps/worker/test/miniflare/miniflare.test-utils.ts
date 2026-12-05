// One Worker on Miniflare 5 (workerd, the real runtime; D72), with its bucket seeded and every
// request it makes of its own answered by a function: a fresh instance per scenario costs about a
// tenth of a second (apps/worker/README.md). Two Workers run in it, and a third that seeds and lists
// the bucket for the tests (BUCKET):
//   - the Worker under test, its CSV_BUCKET an in-memory R2 bucket, its vars and secrets the
//     bindings given;
//   - `outbound`, which every fetch the Worker makes goes to: it hands the request to `outbound`
//     (Node) and returns the answer. A network failure there (the function throws) reaches the
//     Worker as one: Miniflare would turn a throw into a 500, so `outbound` answers with a marker and
//     the router fetches a closed port instead, which rejects the Worker's fetch as a lost
//     connection does.

import { convertV4MiniflareOptions, Miniflare, type Request as MiniflareRequest, Response as MiniflareResponse } from 'miniflare';
import type { MockR2Object } from '@tpg-kit/client/mock';

const NETWORK_FAILURE = 'x-tpg-network-failure';

const ROUTER = `export default {
  async fetch(request, env) {
    const answer = await env.NODE.fetch(request);
    if (answer.headers.has(${JSON.stringify(NETWORK_FAILURE)})) return env.CLOSED.fetch('http://closed.invalid/');
    return answer;
  },
};`;

// The bucket seeded (POST, the objects as JSON) and listed (GET, every page, as one JSON answer)
// inside workerd, reached with a plain request on its own host. Through Miniflare's Node proxy
// (getR2Bucket) both block Node's event loop, and every other instance's requests with it: the proxy
// takes about 200 ms to set up, synchronously, and each field of each listed object is a
// synchronous round trip (about 14 ms), so listing 60 objects took 3.5 s.
const BUCKET_HOST = 'bucket.test.invalid';
const BUCKET = `export default {
  async fetch(request, env) {
    if (request.method === 'POST') {
      const objects = await request.json();
      await Promise.all(objects.map((o) => env.CSV_BUCKET.put(o.key, o.body, o.contentType ? { httpMetadata: { contentType: o.contentType } } : undefined)));
      return new Response(null, { status: 204 });
    }
    const out = [];
    let cursor;
    do {
      const page = await env.CSV_BUCKET.list({ cursor, limit: 1000 });
      for (const o of page.objects) out.push({ key: o.key, etag: o.etag, size: o.size, uploaded: o.uploaded.getTime() });
      cursor = page.truncated ? page.cursor : undefined;
    } while (cursor);
    return Response.json(out);
  },
};`;

export interface StartOptions {
  /** The bundled Worker (build.test-utils.ts). */
  script: string;
  compatibilityDate: string;
  compatibilityFlags?: string[];
  /** Vars and secrets, by name. */
  bindings: Record<string, string>;
  /** What the bucket holds at the start. */
  objects: MockR2Object[];
  /** Every request the Worker makes; throw for a network failure. */
  outbound(request: Request): Promise<Response>;
}

export interface RunningWorker {
  /** A request to the Worker, answered as a Node Response. */
  fetch(request: Request): Promise<Response>;
  /** The bucket, as the Worker sees it. */
  bucket(): Promise<R2BucketLike>;
  /** Every object in the bucket (listAll). */
  objects(): Promise<StoredObject[]>;
  dispose(): Promise<void>;
}

/** The part of Miniflare's R2 bucket the tests use. */
export interface R2BucketLike {
  put(key: string, value: string, options?: { httpMetadata?: { contentType?: string } }): Promise<unknown>;
}

/** An object in the bucket: its key, etag, size and when it was written. */
export interface StoredObject {
  key: string;
  etag: string;
  size: number;
  uploaded: number;
}

/** No body for these. */
const bodiless = (method: string, status: number) => method === 'HEAD' || status === 101 || status === 204 || status === 205 || status === 304;

/** A Node Response with Miniflare's answer in it (the client and the fakes use Node's classes). */
async function toNode(res: { status: number; statusText: string; headers: Iterable<[string, string]>; arrayBuffer(): Promise<ArrayBuffer> }, method: string) {
  const body = bodiless(method, res.status) ? null : await res.arrayBuffer();
  return new Response(body, { status: res.status, statusText: res.statusText, headers: [...res.headers] });
}

export async function startWorker(options: StartOptions): Promise<RunningWorker> {
  const mf = new Miniflare(
    convertV4MiniflareOptions({
      workers: [
        {
          name: 'worker',
          modules: true,
          script: options.script,
          compatibilityDate: options.compatibilityDate,
          compatibilityFlags: options.compatibilityFlags,
          r2Buckets: ['CSV_BUCKET'],
          bindings: options.bindings,
          outboundService: 'outbound',
        },
        {
          name: 'outbound',
          modules: true,
          script: ROUTER,
          compatibilityDate: options.compatibilityDate,
          serviceBindings: {
            NODE: async (request: MiniflareRequest) => {
              try {
                const init: RequestInit = { method: request.method, headers: [...request.headers] };
                if (request.method !== 'GET' && request.method !== 'HEAD') init.body = await request.arrayBuffer();
                const res = await options.outbound(new Request(request.url, init));
                const body = bodiless(request.method, res.status) ? null : await res.arrayBuffer();
                return new MiniflareResponse(body, { status: res.status, statusText: res.statusText, headers: [...res.headers] });
              } catch {
                return new MiniflareResponse(null, { status: 204, headers: { [NETWORK_FAILURE]: '1' } });
              }
            },
            CLOSED: { external: { address: '127.0.0.1:1', http: {} } },
          },
        },
        // The same bucket (its id is its name). Requests to any other host go to the first Worker.
        {
          name: 'bucket',
          modules: true,
          script: BUCKET,
          compatibilityDate: options.compatibilityDate,
          r2Buckets: ['CSV_BUCKET'],
          routes: [`${BUCKET_HOST}/*`],
        },
      ],
      // workerd reports the closed port's refused connection on stderr: expected, so not shown.
      handleStructuredLogs({ level, message }) {
        if (!/refused|ConnectEx|jsgInternalError|stack: /.test(message))
          (level === 'error' || level === 'warn' ? process.stderr : process.stdout).write(`${message}
`);
      },
    }),
  );
  await mf.ready;
  const seeded = await mf.dispatchFetch(`http://${BUCKET_HOST}/`, { method: 'POST', body: JSON.stringify(options.objects) });
  if (seeded.status !== 204) throw new Error(`seeding the bucket: ${seeded.status} ${await seeded.text()}`);
  // Miniflare's proxy, for the tests that put and get by hand: set up only when one asks.
  let bucket: Promise<R2BucketLike> | undefined;
  return {
    async fetch(request) {
      // credentials 'omit': with credentials, Node's fetch (undici) follows the Fetch standard's
      // 401 step for a browser asking its user, and fails a 401 to a request whose body was a
      // stream as a network error (PUT /csvs/me with a dead token). A browser shows the 401.
      const init: Record<string, unknown> = { method: request.method, headers: [...request.headers], redirect: 'manual', credentials: 'omit' };
      if (request.method !== 'GET' && request.method !== 'HEAD') init.body = await request.arrayBuffer();
      return toNode(await mf.dispatchFetch(request.url, init), request.method);
    },
    bucket: () => (bucket ??= mf.getR2Bucket('CSV_BUCKET') as unknown as Promise<R2BucketLike>),
    async objects() {
      const res = await mf.dispatchFetch(`http://${BUCKET_HOST}/`);
      if (res.status !== 200) throw new Error(`listing the bucket: ${res.status} ${await res.text()}`);
      return (await res.json()) as StoredObject[];
    },
    dispose: () => mf.dispose(),
  };
}

/** Every object in the Worker's bucket: its key, etag, size and when it was written. */
export function listAll(worker: Pick<RunningWorker, 'objects'>): Promise<StoredObject[]> {
  return worker.objects();
}
