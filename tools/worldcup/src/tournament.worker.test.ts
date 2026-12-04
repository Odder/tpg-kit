// The Tournament's Worker entry (src/bracket.worker.ts) and its client (src/bracket-client.ts)
// against the recorded worker and client (D37, D60): the same inputs give the same replies and the
// same settled jobs, bit for bit. The recording is the digests @tpg-kit/bracket's
// worker.golden.test.ts and client.golden.test.ts pin the package's handler and client to
// (packages/bracket/src/golden.test-utils.ts says how they were made). Here the same scripts run
// through this tool's own entry and client:
// - the entry, evaluated afresh for each script with `self` a Worker's scope: the five worker
//   scripts (the pairwise round-robin, the draw-luck lottery, a cancel mid-run, two jobs at once, an
//   error, the default redraws, a cancel before its job); each message goes in through
//   `self.onmessage`, each reply out through `self.postMessage`;
// - the client (the page's two jobs), with the global Worker the
//   package's FakeWorker: the client script of jobs, supersedes, stale replies, an error and crashes.
import { readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import type { BracketWorkerRequest } from '@tpg-kit/bracket';
import * as B from '@tpg-kit/bracket';
import { pairwiseStrength } from '@tpg-kit/worldcup';
import { afterAll, describe, expect, it, vi } from 'vitest';
import { clientScript, digest, FakeWorker, runWorkerScript, WORKER_SCRIPTS } from '../../../packages/bracket/src/golden.test-utils';

/** The handler the entry made, wrapped so a script can wait for each job (the entry's onmessage returns nothing). */
const made = vi.hoisted(() => ({ last: null as Promise<void> | null }));
vi.mock('@tpg-kit/bracket', async (importOriginal) => {
  const P = await importOriginal<typeof import('@tpg-kit/bracket')>();
  return {
    ...P,
    createBracketHandler: (post: Parameters<typeof P.createBracketHandler>[0]) => {
      const handle = P.createBracketHandler(post);
      return (msg: BracketWorkerRequest) => {
        made.last = handle(msg);
        return made.last;
      };
    },
  };
});

/** The worker body's digests: worker.golden.test.ts's GOLDEN (packages/bracket/src/__fixtures__/worker.digests.json). */
const WORKER_GOLDEN: Record<string, [string, string]> = {
  'script 1: 2 entrants, none played': [
    '1:result 2:progress×4 2:result 3:progress×2 4:progress 5:result 4:progress 4:result 6:error 7:progress×40 7:result',
    'iafaanjekgokobihabcnmbcdooljeolmbimecmhbjllnfnmakddgibncagenjeap',
  ],
  'script 2: 23 entrants, none played': [
    '1:result 2:progress×4 2:result 3:progress×2 4:progress 5:result 4:progress 4:result 6:error 7:progress×40 7:result',
    'bjbdfhienodaifpmgbfkgbofgdbhgkagonlciidlcadomajfkleecgkeahikihhp',
  ],
  'script 3: 81 entrants, none played': [
    '1:result 2:progress×4 2:result 3:progress×2 4:progress 5:result 4:progress 4:result 6:error',
    'gplokodbbapggbpdmddplhhicjikhgahhcehkbeejbdmfcognlbnjmdeckdjdiag',
  ],
  'script 4: 86 entrants, 30% played, the next open': [
    '1:result 2:progress×4 2:result 3:progress×2 4:progress 5:result 4:progress 4:result 6:error',
    'pahaabofnmckpjgoncbldgaedfnckjiligcbkchdijjahhaoimalmehkffjjedba',
  ],
  'script 5: 86 entrants, all played': [
    '1:result 2:progress×4 2:result 3:progress×2 4:progress 5:result 4:progress 4:result 6:error',
    'pjeaddjlcfmejffabpdgnbionlbofcgodibjdokidkbfbdecghodjkhpigifehpi',
  ],
};
/** The client's: client.golden.test.ts's GOLDEN (packages/bracket/src/__fixtures__/client.digests.json: [events, digest of the log, Workers made]). */
const CLIENT_GOLDEN: [number, string, number] = [35, 'jmkolifbbfcekmbjgfnkhpmmplcenhggjneefaccnfeahnckajegiknjcaknclbh', 1];

afterAll(() => {
  vi.unstubAllGlobals();
});

describe('the digests', () => {
  it("are the package's, the recorded worker's and client's", () => {
    const pkg = (f: string) => JSON.parse(readFileSync(join(dirname(fileURLToPath(import.meta.url)), '../../../packages/bracket/src/__fixtures__', f), 'utf8'));
    expect(pkg('worker.digests.json').GOLDEN).toEqual(WORKER_GOLDEN);
    expect(pkg('client.digests.json').GOLDEN).toEqual(CLIENT_GOLDEN);
    expect(Object.keys(WORKER_SCRIPTS).sort()).toEqual(Object.keys(WORKER_GOLDEN).sort());
  });
});

describe('the Worker entry, against the recorded worker body', () => {
  for (const name of Object.keys(WORKER_GOLDEN))
    it(name, async () => {
      // A Worker's scope: the entry sets its onmessage and replies through its postMessage.
      const scope: { onmessage: ((e: { data: BracketWorkerRequest }) => void) | null; postMessage: (m: unknown) => void } = {
        onmessage: null,
        postMessage: () => {
          throw new Error('no script yet');
        },
      };
      vi.stubGlobal('self', scope);
      try {
        vi.resetModules();
        await import('./bracket.worker');
        expect(typeof scope.onmessage).toBe('function');
        const got = await runWorkerScript(
          B,
          pairwiseStrength,
          (post) => {
            scope.postMessage = post as (m: unknown) => void;
            return (msg) => {
              made.last = null;
              scope.onmessage!({ data: msg });
              return made.last ?? Promise.resolve();
            };
          },
          name,
        );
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
    const client = await import('./bracket-client');
    expect(FakeWorker.made).toHaveLength(0);
    const log = await clientScript(B, pairwiseStrength, client);
    expect([log.length, digest(log.join('\n')), FakeWorker.made.length]).toEqual(CLIENT_GOLDEN);
    expect(spawned).toHaveLength(1);
    // Vite sees a Worker's entry (`?worker_file&type=module` on the dev server; a build bundles it)
    expect(spawned[0][0]).toMatch(/\/src\/bracket\.worker\.ts\?worker_file&type=module$/);
    expect(spawned[0][1]).toEqual({ type: 'module' });
  });
});
