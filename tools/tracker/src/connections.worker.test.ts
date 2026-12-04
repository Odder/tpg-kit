// @vitest-environment node
// The Connections engine's Worker entry (src/connections/connections.worker.ts) and the page's client
// (src/connections/client.ts) against the recorded worker and client (D37, D60): the same messages
// give the same replies, and the same calls the same Workers, messages, results, progress and
// warnings, bit for bit. The recording is the digests @tpg-kit/connections' worker.golden.test.ts and
// client.golden.test.ts pin the package's handler and client to (its golden.test-utils.ts says how
// they were made). Here the same scripts run through this tool's own
// entry and client, over the same synthetic people (a generated tracker index: players
// player-<letters>, aliases folded in):
// - the entry, evaluated afresh with `self` a Worker's scope: the worker script (errors before a
//   load, the people loaded, graphs built, meetings, distance statistics, a connectors stream in full,
//   one cancelled mid-stream, one stopped by a rebuild, one cancelled before it starts, an island
//   that isn't there, an unknown op), each message in through `self.onmessage` on its own macrotask
//   as a Worker's arrive, each reply out through `self.postMessage`;
// - the client, made afresh for each of the client scripts with the global Worker the script's
//   (behind it, @tpg-kit/connections' handler, as this tool's entry runs it): through a Worker, and
//   where none can be made (the engine on the calling thread).
// It runs in the node environment, where the package recorded and replays these scripts
// (vitest.config.ts says how the package sets that up).
import { readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import type { ConnectionsRequest, ConnectionsResponse } from '@tpg-kit/connections';
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';
import { FakeWorker, pinLocale, runClientScript, runWorkerScript, ThrowingWorker } from '../../../packages/connections/src/golden.test-utils';

const M = await import('@tpg-kit/connections');
/** The ops that end with a reply of their own (a result or an error). */
const REPLIED = new Set(['load', 'build', 'meetings', 'stats', 'connectors']);

/** The worker body's: worker.golden.test.ts's GOLDEN (packages/connections/src/__fixtures__/worker.digests.json). */
const WORKER_GOLDEN =
  '1:E 2:E 3:R 4:E 5:R 6:R 7:R 8:R 9:R 10:P0 10:P 10:P 10:P 10:P 10:R 11:P0 11:P 11:P 11:R 13:P0 13:P 14:R 13:R 16:P0 16:R 17:P0 17:P 17:R 18:P0 18:P 18:R | iphhmlflkpipnefgecohcmdmjpneljmhcdepkfllfhdnkamahjoociieaobijaad';
/** The client's: client.golden.test.ts's GOLDEN (packages/connections/src/__fixtures__/client.digests.json). */
const CLIENT_GOLDEN: Record<'worker' | 'no-worker', string> = {
  worker: '31 mhhhmhdfednehfpnjmkmjdkeipcdjpgfkoindplfkkdbjflooilmmkflonmgpdjh',
  'no-worker': '19 nfafinbejknicfcobigojhifoohmbnmjdljbnkcekkfekiempnbiekkjnchpoian',
};

let unpin = () => {};
beforeAll(() => {
  unpin = pinLocale();
});
afterAll(() => {
  unpin();
  vi.unstubAllGlobals();
});

describe('the digests', () => {
  it("are the package's, the recorded worker's and client's", () => {
    const at = (f: string) =>
      JSON.parse(readFileSync(join(dirname(fileURLToPath(import.meta.url)), '../../../packages/connections/src/__fixtures__', f), 'utf8'));
    expect(at('worker.digests.json').GOLDEN).toBe(WORKER_GOLDEN);
    expect(at('client.digests.json').GOLDEN).toEqual(CLIENT_GOLDEN);
  });
});

describe('the Worker entry, against the recorded worker body', () => {
  it('posts the recorded replies', async () => {
    // A Worker's scope: the entry sets its onmessage and replies through its postMessage.
    const scope: { onmessage: ((e: { data: ConnectionsRequest }) => void) | null; postMessage: (m: ConnectionsResponse) => void } = {
      onmessage: null,
      postMessage: () => {
        throw new Error('no script yet');
      },
    };
    vi.stubGlobal('self', scope);
    try {
      vi.resetModules();
      await import('./connections/connections.worker');
      expect(typeof scope.onmessage).toBe('function');
      const got = await runWorkerScript(M, (post) => {
        // The entry's onmessage hands each message to the handler and returns at once, as a Worker's
        // listener does; the script, as the package's, sends the next once this one is done: when
        // its last reply is out (a result or an error), or at once for a cancel or an unknown op,
        // which have none.
        const last = new Map<number, () => void>();
        scope.postMessage = (msg) => {
          post(msg);
          if (!('progress' in msg)) last.get(msg.id)?.();
        };
        return (req) => {
          const { id, op } = req as { id: number; op: string };
          const done = REPLIED.has(op) ? new Promise<void>((resolve) => last.set(id, resolve)) : Promise.resolve();
          scope.onmessage!({ data: req });
          return done;
        };
      });
      expect(got).toBe(WORKER_GOLDEN);
    } finally {
      vi.unstubAllGlobals();
    }
  });
});

describe("the page's client, against the recorded client", () => {
  const spawned: [string, unknown][] = [];
  async function freshClient(worker: () => unknown) {
    spawned.length = 0;
    vi.stubGlobal(
      'Worker',
      class {
        constructor(url: URL | string, options?: unknown) {
          spawned.push([String(url), options]);
          // the script's Worker (or its refusal) stands in for the one made
          // biome-ignore lint/correctness/noConstructorReturn: the stand-in returns the script's Worker.
          return worker() as object;
        }
      },
    );
    vi.resetModules();
    return import('./connections/client');
  }

  it('calls, posts, answers and streams as recorded, through the Worker', async () => {
    const client = await freshClient(() => new FakeWorker());
    const got = await runClientScript(
      M,
      () => client,
      (reply) => M.createConnectionsHandler(reply),
    );
    expect(got).toBe(CLIENT_GOLDEN.worker);
    // the module's own Worker entry, as an ES module (in the node environment Vite leaves the URL as
    // it is; the dev server adds `?worker_file&type=module`, and a build bundles it), made once
    expect(spawned).toHaveLength(1);
    expect(spawned[0][0]).toMatch(/^file:\/\/\/.*\/tools\/tracker\/src\/connections\/connections\.worker\.ts$/);
    expect(spawned[0][1]).toEqual({ type: 'module' });
    vi.unstubAllGlobals();
  });

  it('and where no Worker can be made, with the engine on the calling thread', async () => {
    const client = await freshClient(() => new ThrowingWorker());
    const got = await runClientScript(
      M,
      () => client,
      (reply) => M.createConnectionsHandler(reply),
    );
    expect(got).toBe(CLIENT_GOLDEN['no-worker']);
    expect(spawned).toHaveLength(1);
    vi.unstubAllGlobals();
  });
});
