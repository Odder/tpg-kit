// The tool's Worker entry (src/line-heat.worker.ts) and its client (src/client.ts) against the
// recorded worker and client (D37, D60): the same seeded inputs give the same replies and the same
// callbacks, bit for bit. The recording is the digests @tpg-kit/line-heat's worker.golden.test.ts and
// client.golden.test.ts pin the package's handler and client to (packages/line-heat/src/
// golden.test-utils.ts says how they were made). Here the same scripts run through this tool's own
// entry and client:
// - the entry, evaluated afresh for each worker case (a fresh Worker for each), with `self` a
//   Worker's scope: first the client's install message, the site's data folder, which installs the
//   geocoder's platform (the global fetch, here reading @tpg-kit/geodata's files off disk) and
//   targets' maps; then each request in through `self.onmessage`, each reply out through
//   `self.postMessage` with its transfer list;
// - the client, with the global Worker the package's FakeWorker and navigator.hardwareConcurrency
//   what the script sets (the client reads it at each run): the client script of runs, replies,
//   errors and cancels. Each Worker it makes is an ES module from the entry, and is told the data
//   folder first; past that message it sees what the recorded client sent.
import { readFileSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { europeanLines, type LineHeatRequest, type LineHeatResponse } from '@tpg-kit/line-heat';
import { installSite } from '@tpg-kit/shell';
import { setGeocoderPlatform } from '@tpg-kit/geocoder';
import { setOsmMaps } from '@tpg-kit/targets';
import { afterAll, afterEach, beforeAll, describe, expect, it, vi } from 'vitest';
import { clientScript, digest, endpoint, FakeWorker, seeded, WORKER_CASES, runWorkerCase } from '../../../packages/line-heat/src/golden.test-utils';
import type { LineHeatInstall } from './line-heat.worker';
import tool from './tool';

const SRC = dirname(fileURLToPath(import.meta.url));
/** The site's data folder (the client tells each Worker it), and the one the entry's cases are told: a page's maps never stand in for the entry's. */
const DATA = 'http://localhost/data/';
const WORKER_DATA = 'http://localhost/worker-data/';

/** The handler the entry made, wrapped so a case can wait for each request (the entry's onmessage returns nothing). */
const made = vi.hoisted(() => ({ last: null as Promise<void> | null }));
vi.mock('@tpg-kit/line-heat', async (importOriginal) => {
  const L = await importOriginal<typeof import('@tpg-kit/line-heat')>();
  return {
    ...L,
    createLineHeatHandler: (post: Parameters<typeof L.createLineHeatHandler>[0]) => {
      const handle = L.createLineHeatHandler(post);
      return (req: LineHeatRequest) => {
        made.last = handle(req);
        return made.last;
      };
    },
  };
});

/** The worker body's digests: worker.golden.test.ts's GOLDEN (packages/line-heat/src/__fixtures__/worker.digests.json). */
const WORKER_GOLDEN: Record<string, [string, string]> = {
  'pilot: world lines': ['1:pilot', 'fpkofagdpepjknekildmipmilgflgiodadfmogdmmbfmkioedndpjfmdhadnakmi'],
  'pilot, then run on its box (the whole world)': ['1:pilot 1:sums 1:sums(done)', 'flnjdoidajlhnoaifklpagofnncbkafnhpcgepdbhbpfpkipiimklaaonngadfjh'],
  'European Lines, 60 lines: pilot, then run on its box': ['1:pilot 1:sums(done)', 'glcdckdakakgmnjhjcigpgeommghbfikdehmnahecfcfdcdihlfaafhamiklcgld'],
  'European Lines, 12 lines, a small grid': ['1:sums×2 1:sums(done)', 'ilakkbocnehknkmjfonbgcaecgmkidmbpkkpidibbchloohonepbggimaloljiga'],
  'land lines, a wide grid': ['1:sums 1:sums(done)', 'ddobagoipkgfjmaljhkdbmakgmnbpgcjifdnoicogejeldmclajmmnhneejcdhkd'],
  'wrapped lines: pilot, then run on the whole world': ['1:pilot 1:sums 1:sums(done)', 'phgolhfljbncmpfjccbfpmmecocopfcflmocelbcdmfcacbeicjgbcoonlmnfebe'],
  'custom GeoJSON, kept within, no crossings: an odd grid': ['1:sums 1:sums(done)', 'dolokomfdcchooenbjbaiebpidenkbobabffphcmkgddcjlhnabfboajldplmiao'],
  'pairs anchoring, a coarse grid': ['1:sums 1:sums(done)', 'clmnnlcimhpbnipdkldldilahchpaklcfpegnckakmcfchgibjipoiahepkeheid'],
  'intersect anchoring: pilot, then run on its box': ['1:pilot 1:sums 1:sums(done)', 'glkgggjblhogbgjcnnaeoopjeapikkkhliamfgjccbnjeaeiibicjlgfpbhaklmi'],
  'points only (no lines): pilot, then run': ['1:pilot 1:sums(done)', 'idndpphdnleggonlhocklcdookolkippggfcffbecdlhlgafalbjfginkhahikap'],
  'zero rounds posts nothing': ['', 'odlameecjipmbmbejkplpemijjgpljcechkoeboegejljdemkejfjjblhifcliff'],
  'cancel after the first post': ['1:sums', 'pdcmlnkfnffkipaiokkjcffendacaeeimjnbncomfanlohmjolpjmeifhhhejnjl'],
  'a newer run supersedes the first': ['1:sums 2:sums 2:sums(done)', 'gocllnlhcbnjdgfnoopcgnfgajaeacehmcjoalnbofmfhdpccogkodddilehmbgd'],
  'a cancel, then a run': ['2:sums 2:sums(done)', 'dmedimdfdejafikmokmdnopdnkggcmogaimmheopfapnchkckhnficiidlkfhofb'],
  'two pilots at once: only the second answers': ['2:pilot', 'bjlphmbloiihhdmhglakampkinojihmkgblojmnoipamdngooeggafahmbdlbkfm'],
  'an error while preparing (no GeoJSON)': ['1:error 2:error', 'ikmpncppgfgakigphgghfamolllnoklmgcogmbjheejbabbeadmidnhgekahhjec'],
  'an error while drawing (pairs with one point)': ['1:error 2:error', 'hdncebaidpheilgjcakolikpjfdhadlpmgdgggilodlmlimoibfhdefgkhjncbbf'],
  'an error on a missing grid (a TypeError)': ['1:error', 'ooiihbjnllhdjeaadijmjndoajoiomceafomjpklnogcjkdoliiibfcnapkdfoll'],
  'an error after a cancel is dropped': ['', 'odlameecjipmbmbejkplpemijjgpljcechkoeboegejljdemkejfjjblhifcliff'],
  'one after another': ['1:pilot 1:sums 1:sums(done) 2:pilot 2:sums(done)', 'denlkablejbaeccbdekpalhdilddchaamdkcigbgiflbchjahcfklfgbnnhimdlj'],
};
/** The client's: client.golden.test.ts's GOLDEN (packages/line-heat/src/__fixtures__/client.digests.json: [events, digest of the log, Workers made]). */
const CLIENT_GOLDEN: [number, string, number] = [142, 'opgpfgncbbkchghgmanacnjghmpaggmeoabcbcoccajggnjgpboegbgdffgdmenk', 23];

/** @tpg-kit/geodata's files, served off disk at both folders, as the site serves its data folder. */
const GEODATA = resolve(SRC, '../node_modules/@tpg-kit/geodata');
const fetched: string[] = [];
const diskFetch = vi.fn(async (url: string) => {
  fetched.push(url);
  const path = decodeURIComponent(new URL(url).pathname).replace(/^\/worker-data\//, '/data/');
  const body = readFileSync(resolve(GEODATA, `.${path}`));
  return {
    ok: true,
    status: 200,
    json: async () => JSON.parse(body.toString('utf8')),
    arrayBuffer: async () => body.buffer.slice(body.byteOffset, body.byteOffset + body.byteLength),
  };
});

beforeAll(() => {
  vi.stubGlobal('fetch', diskFetch);
  installSite({
    name: "Cellery's TPG Tools",
    description: 'For the Line Heat tests.',
    home: '/analysis/lines',
    nav: [],
    tools: [tool],
    backend: { kind: 'worker', url: 'https://api.example.invalid', discordClientId: 'test-client-id' },
    platform: { dataUrl: DATA },
  });
});
afterAll(() => {
  vi.unstubAllGlobals();
});

describe('the digests', () => {
  it("are the package's, the recorded worker's and client's", () => {
    const pkg = (f: string) => JSON.parse(readFileSync(join(SRC, '../../../packages/line-heat/src/__fixtures__', f), 'utf8'));
    expect(pkg('worker.digests.json').GOLDEN).toEqual(WORKER_GOLDEN);
    expect(pkg('client.digests.json').GOLDEN).toEqual(CLIENT_GOLDEN);
    expect(Object.keys(WORKER_CASES).sort()).toEqual(Object.keys(WORKER_GOLDEN).sort());
  });
});

/** The scope a fresh entry runs in, and an endpoint wired to it, after the client's install message. */
let fresh = 0;
async function freshEntry(dataUrl: string | null) {
  // A Worker's scope: the entry sets its onmessage and replies through its postMessage.
  const scope: {
    onmessage: ((e: { data: LineHeatRequest | LineHeatInstall }) => void) | null;
    postMessage: (m: unknown, o?: { transfer?: ArrayBufferLike[] }) => void;
  } = {
    onmessage: null,
    postMessage: () => {
      throw new Error('no case yet');
    },
  };
  vi.stubGlobal('self', scope);
  // A thread of its own: nothing installed but what its install message brings (the site's own
  // install, on this thread in the test, put its maps in too).
  setGeocoderPlatform(null);
  setOsmMaps(null);
  // A fresh instance of the entry (a query makes it a module of its own), its packages shared.
  const entry = `./line-heat.worker.ts?worker=${++fresh}`;
  await import(/* @vite-ignore */ entry);
  expect(typeof scope.onmessage).toBe('function');
  const ep = endpoint();
  scope.postMessage = (m, o) => ep.post(m as LineHeatResponse, o?.transfer ?? []);
  made.last = null;
  scope.onmessage!({ data: { type: 'install', dataUrl } });
  expect(made.last).toBeNull();
  ep.send = (req) => {
    made.last = null;
    scope.onmessage!({ data: structuredClone(req) });
    const done = made.last ?? Promise.resolve();
    ep.pending.push(done);
    return done;
  };
  return ep;
}

describe('the Worker entry, against the recorded worker body', () => {
  afterEach(() => {
    vi.unstubAllGlobals();
    vi.stubGlobal('fetch', diskFetch);
  });

  // First, before any case has loaded the maps (the packages keep what they load).
  it('with no data folder installs nothing: a draw that needs the maps fails, as an unreachable fetch did', async () => {
    const ep = await freshEntry(null);
    const replies: LineHeatResponse[] = [];
    ep.onPost = (msg) => void replies.push(msg);
    await ep.send({ type: 'pilot', id: 1, settings: { ...europeanLines().settings, targetCount: 3 }, rounds: 2 });
    expect(replies).toEqual([{ type: 'error', id: 1, message: 'The OpenStreetMap maps are not installed (setOsmMaps).' }]);
  });

  for (const name of Object.keys(WORKER_GOLDEN))
    it(name, async () => {
      const ep = await freshEntry(WORKER_DATA);
      expect(await runWorkerCase(ep, name, { europeanLines })).toEqual(WORKER_GOLDEN[name]);
    });

  it('read the maps from the data folder it was told', () => {
    expect(fetched.length).toBeGreaterThan(0);
    for (const url of fetched) expect(url.startsWith(WORKER_DATA), url).toBe(true);
  });
});

describe("the page's client, against the recorded client", () => {
  it('runs the client script as recorded; each Worker an ES module from the entry, told the data folder first', async () => {
    const spawned: { url: string; options: unknown; installs: unknown[]; posts: number }[] = [];
    class Spawned extends FakeWorker {
      own: { url: string; options: unknown; installs: unknown[]; posts: number };
      constructor(url: URL | string, options?: unknown) {
        super();
        this.own = { url: String(url), options, installs: [], posts: 0 };
        spawned.push(this.own);
      }
      override postMessage(m: LineHeatRequest): void {
        const msg = m as LineHeatRequest | LineHeatInstall;
        if (msg.type === 'install') {
          if (this.own.posts > 0) throw new Error('an install after a request');
          this.own.installs.push(msg);
          return;
        }
        this.own.posts++;
        super.postMessage(m);
      }
    }
    FakeWorker.reset();
    vi.stubGlobal('Worker', Spawned);
    // A fresh instance of the client (its run ids start at 1), its packages shared.
    const fresh = './client.ts?client=1';
    const client = (await import(/* @vite-ignore */ fresh)) as typeof import('./client');
    expect(FakeWorker.made).toHaveLength(0);
    const setCores = (n: number | undefined) => Object.defineProperty(navigator, 'hardwareConcurrency', { configurable: true, value: n });
    const log = await seeded(1, 13, () => clientScript(client, setCores));
    expect([log.length, digest(log.join('\n')), FakeWorker.made.length]).toEqual(CLIENT_GOLDEN);
    expect(spawned).toHaveLength(CLIENT_GOLDEN[2]);
    for (const s of spawned) {
      // Vite sees a Worker's entry (`?worker_file&type=module` on the dev server; a build bundles it)
      expect(s.url).toMatch(/\/src\/line-heat\.worker\.ts\?worker_file&type=module$/);
      expect(s.options).toEqual({ type: 'module' });
      expect(s.installs).toEqual([{ type: 'install', dataUrl: DATA }]);
    }
  });
});
