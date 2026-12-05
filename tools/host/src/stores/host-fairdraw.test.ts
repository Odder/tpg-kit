/**
 * A Fair Draw commitment is a public promise. The host generates at algorithm v5; a round committed at
 * v4, an older algorithm, that hasn't drawn yet arrives with a v4 commitment. The drift check and the
 * draw build the contract at the algorithm the
 * commitment pinned, so that round still draws as committed; a new commitment (a re-commit too) takes
 * today's algorithm. The platform is host-land's: one fake-indexeddb, Map-backed storages, a fresh copy
 * of the store, and the site's contract store a stand-in that keeps what it was handed.
 */
import { IDBFactory, IDBKeyRange } from 'fake-indexeddb';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { ALGO_VERSION, contractAnchorRound, contractHash, type FairDrawContract } from '@tpg-kit/fairdraw';

type Host = typeof import('./host');

const stored: FairDrawContract[] = [];
vi.mock('@tpg-kit/shell/api', async (importOriginal) => {
  const { contractHash: hash } = await import('@tpg-kit/fairdraw');
  const real = await importOriginal<typeof import('@tpg-kit/shell/api')>();
  const fairdraw = {
    put: async (contract: FairDrawContract) => {
      stored.push(contract);
      const code = `draw-${stored.length}`;
      return { code, specHash: hash(contract).hex, url: `https://mock.invalid/verify?c=${code}` };
    },
    get: async () => null,
  };
  return { ...real, siteApi: () => ({ fairdraw }) };
});

const storage = (map: Map<string, string>) => ({
  get length() {
    return map.size;
  },
  key: (i: number) => [...map.keys()][i] ?? null,
  getItem: (k: string) => (map.has(k) ? (map.get(k) as string) : null),
  setItem: (k: string, v: string) => void map.set(k, String(v)),
  removeItem: (k: string) => void map.delete(k),
  clear: () => map.clear(),
});

const g = globalThis as Record<string, unknown>;

beforeEach(() => {
  g.indexedDB = new IDBFactory();
  g.IDBKeyRange = IDBKeyRange;
  Object.defineProperty(g, 'localStorage', { configurable: true, writable: true, value: storage(new Map([['tpg_host_v2', '1']])) });
  Object.defineProperty(g, 'sessionStorage', { configurable: true, writable: true, value: storage(new Map()) });
  stored.length = 0;
});

/** The older algorithm, as its commitments name it. */
const PINNED_ALGO = 'tpg-gen.v4';

/** A context on screen with Fair Draw on: a draw time and a seed, nothing committed yet. */
async function fairRound(): Promise<Host> {
  vi.resetModules();
  const host: Host = await import('./host');
  await host.startHostStore();
  const { id } = host.createContext('Fair');
  await host.flushHost();
  host.switchContext(id);
  host.setFairDraw({ enabled: true, drawTimeUtc: '2030-01-01T18:00:00.000Z', seed: 'Fair — Round 1' });
  await host.flushHost();
  return host;
}

/** What a round committed at v4 stores: the commitment to `contract`. */
const commitmentTo = (contract: FairDrawContract) => ({
  code: 'draw-old',
  specHash: contractHash(contract).hex,
  url: 'https://mock.invalid/verify?c=draw-old',
  roundNumber: contractAnchorRound(contract),
  roundCount: contract.target.roundCount,
  drawTimeUtc: contract.target.drawTimeUtc,
  algo: contract.algo,
});

describe('a Fair Draw commitment draws at the algorithm it pinned', () => {
  it('before any commitment, the contract is at today’s algorithm', async () => {
    const host = await fairRound();
    expect(ALGO_VERSION).not.toBe(PINNED_ALGO);
    expect(host.buildFairDrawContract().algo).toBe(ALGO_VERSION);
  });

  it('an undrawn v4 commitment: the same contract, so no drift, and the draw runs v4', async () => {
    const host = await fairRound();
    const old = { ...host.buildFairDrawContract(), algo: PINNED_ALGO };
    const committed = commitmentTo(old);
    host.setFairDraw({ committed });
    await host.flushHost();
    // The drift check compares this hash with the commitment's; the draw runs this contract (runContract
    // hands its algo to the generator), so the targets are the ones the commitment promised.
    expect(host.buildFairDrawContract()).toEqual(old);
    expect(contractHash(host.buildFairDrawContract()).hex).toBe(committed.specHash);
  });

  it('settings changed since a v4 commitment still drift', async () => {
    const host = await fairRound();
    host.setFairDraw({ committed: commitmentTo({ ...host.buildFairDrawContract(), algo: PINNED_ALGO }) });
    host.setFairDraw({ seed: 'Fair — Round 1, again' });
    await host.flushHost();
    expect(host.buildFairDrawContract().algo).toBe(PINNED_ALGO);
    expect(contractHash(host.buildFairDrawContract()).hex).not.toBe(host.fairDrawState().committed?.specHash);
  });

  it('a re-commit over a v4 commitment takes today’s algorithm', async () => {
    const host = await fairRound();
    host.setFairDraw({ committed: commitmentTo({ ...host.buildFairDrawContract(), algo: PINNED_ALGO }) });
    await host.flushHost();
    const commitment = await host.commitFairDraw();
    expect(stored.map((c) => c.algo)).toEqual([ALGO_VERSION]);
    expect(commitment).toMatchObject({ code: 'draw-1', algo: ALGO_VERSION, specHash: contractHash(stored[0]).hex });
    expect(host.buildFairDrawContract()).toEqual(stored[0]);
  });
});
