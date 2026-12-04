// The tool's Worker entry (src/worldcup.worker.ts) and its client (src/client.ts) against the
// recorded worker and client (D37, D60): the same inputs give the same replies and the same settled
// jobs, bit for bit. The recording is the digests @tpg-kit/worldcup's worker.golden.test.ts and
// client.golden.test.ts pin the package's handler and client to (packages/worldcup/src/
// golden.test-utils.ts says how they were made). Here the same scripts run through this tool's own
// entry and client:
// - the entry, evaluated afresh for each script with `self` a Worker's scope: the three worker
//   scripts (a simulation, a lottery, the analytics, a cancel mid-run, a broken input, two at once);
//   each message goes in through `self.onmessage`, each reply out through `self.postMessage`;
// - the client (the page's three jobs), with the global Worker the
//   package's FakeWorker: the client script of jobs, supersedes, stale replies, an error and crashes.
import { readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import type { WorkerRequest } from '@tpg-kit/worldcup';
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';
import { clientScript, digest, FakeWorker, pinLocale, runWorkerScript, WORKER_SCRIPTS } from '../../../packages/worldcup/src/golden.test-utils';

/** The handler the entry made, wrapped so a script can wait for each job (the entry's onmessage returns nothing). */
const made = vi.hoisted(() => ({ last: null as Promise<void> | null }));
vi.mock('@tpg-kit/worldcup', async (importOriginal) => {
  const W = await importOriginal<typeof import('@tpg-kit/worldcup')>();
  return {
    ...W,
    createWorldCupHandler: (post: Parameters<typeof W.createWorldCupHandler>[0]) => {
      const handle = W.createWorldCupHandler(post);
      return (msg: WorkerRequest) => {
        made.last = handle(msg);
        return made.last;
      };
    },
  };
});

/** The worker body's digests: worker.golden.test.ts's GOLDEN (packages/worldcup/src/__fixtures__/worker.digests.json). */
const WORKER_GOLDEN: Record<string, [string, string]> = {
  'script 1: nothing played': [
    '1:progress×3 1:result 2:progress×3 2:result 3:result 4:progress×2 5:error 6:result 7:progress 8:result 7:progress 7:result',
    'fjejplfbdldfjodbhehfcfjhkaicpfeeameflhclgjdepecfkgpcnmkfnaannhae',
  ],
  'script 2: the groups played, half the knockouts': [
    '1:progress×3 1:result 2:progress×3 2:result 3:result 4:progress×2 5:error 6:result 7:progress 8:result 7:progress 7:result',
    'flcnohlibiefkllkoaikjabloghfmbedacnebgikmoddmhkinhigjmlpoanoccoi',
  ],
  'script 3: coarse ties everywhere': [
    '1:progress×3 1:result 2:progress×3 2:result 3:result 4:progress×2 5:error 6:result 7:progress 8:result 7:progress 7:result',
    'pfjdidikdlibabigenjgfmklkfgmfkfpacclfglpnenamagklecipdabijgicbai',
  ],
};
/** The client's: client.golden.test.ts's GOLDEN (packages/worldcup/src/__fixtures__/client.digests.json: [events, digest of the log, Workers made]). */
const CLIENT_GOLDEN: [number, string, number] = [36, 'fellilhpoembimnedeokpebpcennckefijdpldfkjaieekaifidbhgjakgmnpefb', 1];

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
    const pkg = (f: string) =>
      JSON.parse(readFileSync(join(dirname(fileURLToPath(import.meta.url)), '../../../packages/worldcup/src/__fixtures__', f), 'utf8'));
    expect(pkg('worker.digests.json').GOLDEN).toEqual(WORKER_GOLDEN);
    expect(pkg('client.digests.json').GOLDEN).toEqual(CLIENT_GOLDEN);
    expect(Object.keys(WORKER_SCRIPTS).sort()).toEqual(Object.keys(WORKER_GOLDEN).sort());
  });
});

describe('the Worker entry, against the recorded worker body', () => {
  for (const name of Object.keys(WORKER_GOLDEN))
    it(name, async () => {
      // A Worker's scope: the entry sets its onmessage and replies through its postMessage.
      const scope: { onmessage: ((e: { data: WorkerRequest }) => void) | null; postMessage: (m: unknown) => void } = {
        onmessage: null,
        postMessage: () => {
          throw new Error('no script yet');
        },
      };
      vi.stubGlobal('self', scope);
      try {
        vi.resetModules();
        await import('./worldcup.worker');
        expect(typeof scope.onmessage).toBe('function');
        const got = await runWorkerScript((post) => {
          scope.postMessage = post as (m: unknown) => void;
          return (msg) => {
            made.last = null;
            scope.onmessage!({ data: msg });
            return made.last ?? Promise.resolve();
          };
        }, name);
        expect(got).toEqual(WORKER_GOLDEN[name]);
      } finally {
        vi.unstubAllGlobals();
      }
    });
});

describe("the page's client, against the recorded client", () => {
  it('runs the client script as recorded, on one Worker made on the first job, as an ES module from the entry', async () => {
    const spawned: [string, unknown][] = [];
    class Spawned extends FakeWorker {
      constructor(url: URL | string, options?: unknown) {
        super();
        spawned.push([String(url), options]);
      }
    }
    FakeWorker.reset();
    vi.stubGlobal('Worker', Spawned);
    vi.resetModules();
    const client = await import('./client');
    expect(FakeWorker.made).toHaveLength(0);
    const log = await clientScript(client);
    expect([log.length, digest(log.join('\n')), FakeWorker.made.length]).toEqual(CLIENT_GOLDEN);
    expect(spawned).toHaveLength(1);
    // Vite sees a Worker's entry (`?worker_file&type=module` on the dev server; a build bundles it)
    expect(spawned[0][0]).toMatch(/\/src\/worldcup\.worker\.ts\?worker_file&type=module$/);
    expect(spawned[0][1]).toEqual({ type: 'module' });
  });
});
