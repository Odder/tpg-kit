// The verify page against its golden (D44): every case in verify.cases.test-utils.tsx, played on the
// page, must record exactly what the golden holds (__fixtures__/verify-goldens.json): the same <body>
// after every step, and the same requests, clipboard writes and downloads.
//
// Set up as when recorded: Date frozen at CLOCK; the map and its layers are the cases' probe
// (@tpg-kit/map's three, the rest of the package as it is); the site's backend reads the case's world
// (siteApi().fairdraw.get) and the site's data folder is /data/.
//
// Two cases are pinned on their own below too. A v5 contract verifies, with the targets
// @tpg-kit/fairdraw draws for it (packages/fairdraw README). And one step of one case, D62's: pasted by
// hand, another round's page is refused, saying which round the draw needs (ManualBeacon,
// @tpg-kit/widgets).
import { bytesToHex, contractRounds, hexToBytes, runContract, sha256 } from '@tpg-kit/fairdraw';
import { COUNTRIES_VERSION } from '@tpg-kit/targets';
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';
import {
  firstDifference,
  fromGoldens,
  type Goldens,
  play,
  type Run,
  expectSource,
  goldenRecorder,
  recording,
  RUNS,
} from '../../../tooling/vitest/equiv.test-utils';
import goldenFile from './__fixtures__/verify-goldens.json';
import { Verify } from './Verify';
import { ALGO_DRAWS, CLOCK, cases, DRAW, grouped, type Kit, signature, type World } from './verify.cases.test-utils';

// The site's fetch is a Worker site's, the global one (the case's world) looked up at each call,
// unless a test puts its own in.
const holder = vi.hoisted(() => ({
  world: null as World | null,
  dataUrl: '/data/' as string | undefined,
  siteFetch: null as ((url: string) => Promise<Response>) | null,
  boundariesUrlFor: null as ((site: { platform?: { dataUrl?: string } }) => string | null) | null,
}));
vi.mock('@tpg-kit/shell/api', () => ({
  siteApi: () => ({ fairdraw: { get: (code: string) => holder.world!.getContract(code) } }),
  siteFetch: () => holder.siteFetch ?? ((url: string) => globalThis.fetch(url)),
}));
// The boundaries URL is the shell's own builder, unless a test moves it.
vi.mock('@tpg-kit/shell', async (importOriginal) => {
  const { boundariesUrlFor } = await importOriginal<typeof import('@tpg-kit/shell')>();
  return {
    installedSite: () => ({ platform: { dataUrl: holder.dataUrl } }),
    boundariesUrlFor: (site: Parameters<typeof boundariesUrlFor>[0]) => (holder.boundariesUrlFor ?? boundariesUrlFor)(site),
  };
});
vi.mock('@tpg-kit/map', async (importOriginal) => ({ ...(await importOriginal<object>()), ...(await import('./map-probe.test-utils')) }));

const kit: Kit = {
  Verify,
  Provide: (p) => {
    holder.world = p.world;
    return p.children;
  },
};
const goldens = goldenFile as unknown as Goldens;
const all = cases(kit);
const recorder = goldenRecorder(import.meta.url, './__fixtures__/verify-goldens.json', { ids: all.map((c) => c.id), format: RUNS });

beforeAll(() => {
  vi.useFakeTimers({ toFake: ['Date'] });
  vi.setSystemTime(CLOCK);
});
afterAll(() => {
  vi.useRealTimers();
});

describe.skipIf(recording())('the goldens', () => {
  it('carry their source and the versions they were recorded with', () => {
    expectSource(goldens.source);
    expect(goldens.recordedWith).toEqual({
      'solid-js': '1.9.10',
      jsdom: '25.0.1',
      'vite-plugin-solid': '2.11.10',
      vitest: '4.0.16',
      'babel-preset-solid': '1.9.10',
      '@solidjs/router': '0.15.4',
    });
  });

  it('hold one recording per case, no more and no fewer', () => {
    expect(Object.keys(goldens.cases)).toEqual(all.map((c) => c.id));
  });

  it('pin the verdicts: v1 to v5 verify, an unknown id is refused, an edited draw fails its fingerprint', () => {
    const verdict = (id: string) => {
      const frames = fromGoldens(goldens, id)!.frames;
      const dom = frames.find((f) => f.step === 'the draw loads')!.dom;
      return dom.includes('"Verified fair"') ? 'verified' : dom.includes('"Something doesn\'t add up"') ? 'refused' : 'neither';
    };
    expect(Object.fromEntries(Object.keys(ALGO_DRAWS).map((algo) => [algo, verdict(`contract ${algo}`)]))).toEqual({
      'tpg-gen.v1': 'verified',
      'tpg-gen.v2': 'verified',
      'tpg-gen.v3': 'verified',
      'tpg-gen.v4': 'verified',
      'tpg-gen.v5': 'verified',
      'tpg-gen.v9': 'refused',
    });
    expect(verdict('a draw that verifies, with its fingerprint: the proof, then copy it')).toBe('verified');
    expect(verdict('tampered: the stored draw is not the fingerprinted one; try again')).toBe('refused');
    const tampered = fromGoldens(goldens, 'tampered: the stored draw is not the fingerprinted one; try again')!.frames[1].dom;
    expect(tampered).toContain('"Commitment does NOT match — contract was altered"');
    expect(tampered).toContain('"The contract does not match the committed fingerprint."');
  });
});

describe('the page records what the golden holds', () => {
  for (const c of all) {
    it(c.id, async () => {
      const got = grouped(await play(c));
      if (recorder.record(c.id, got)) return;
      const want = fromGoldens(goldens, c.id);
      expect(want).toBeDefined();
      expect(firstDifference(want!, got)).toBeNull();
    });
  }
});

describe.skipIf(recording())('a Fair Draw paste from another round (D62)', () => {
  const c = all.find((x) => x.id === 'drand unreachable: the randomness by hand')!;
  const step = 'paste the wrong round';
  const needed = contractRounds(DRAW)[0];
  /** The manual entry's part of a frame: from "Step 2" to its button's label. */
  const entry = (run: Run) => {
    const lines = run.frames.find((f) => f.step === step)!.dom.split('\n');
    const from = lines.findIndex((l) => l.includes('"Step 2 — paste what you see"'));
    const to = lines.findIndex((l, i) => i > from && l.includes('"Verify with this randomness"'));
    return lines.slice(from, to + 1).join('\n');
  };
  const notes = (part: string) => part.split('\n').filter((l) => /^\s*<p class=/.test(l));
  const enabled = (part: string) => !/<button class="[^"]*" disabled="">\n\s+"Verify with this randomness"/.test(part);

  it('is refused, saying which round the draw needs, and verify stays off', () => {
    const part = entry(fromGoldens(goldens, c.id)!);
    expect(part).not.toContain('"✓ Got "');
    expect(part).not.toContain('not needed for this draw');
    expect(notes(part)).toHaveLength(1);
    const text = part
      .split('\n')
      .filter((l) => /^\s*"/.test(l))
      .map((l) => l.trim().slice(1, -1))
      .join('');
    expect(text).toContain(`This draw needs round ${needed}, not round ${needed + 1}. Open round ${needed} above and paste that one.`);
    expect(enabled(part)).toBe(false);
  });

  it('the right round then verifies it', () => {
    expect(fromGoldens(goldens, c.id)!.frames.find((f) => f.step === 'verify with it')!.dom).toContain('"Verified fair"');
  });
});

describe.skipIf(recording())('a v5 draw', () => {
  const c = all.find((x) => x.id === 'contract tpg-gen.v5')!;

  it('verifies: the targets @tpg-kit/fairdraw draws from the relays’ randomness', async () => {
    const run = fromGoldens(goldens, c.id)!;
    const dom = run.frames.find((f) => f.step === 'the draw loads')!.dom;
    expect(dom).toContain('"Verified fair"');
    const draw = ALGO_DRAWS['tpg-gen.v5'];
    const randomness = contractRounds(draw).map((r) => bytesToHex(sha256(hexToBytes(signature(r)))));
    const targets = await runContract(draw, randomness);
    expect(targets).toHaveLength(2);
    // The page's text, its text nodes run together (a coordinate's number and its comma are separate nodes).
    const text = dom
      .split('\n')
      .filter((l) => /^\s*"/.test(l))
      .map((l) => l.trim().slice(1, -1))
      .join('');
    targets.forEach((t, i) => expect(text).toContain(`${i + 1}. ${t.coord.lat.toFixed(5)}, ${t.coord.lng.toFixed(5)}map ↗`));
    // The same requests as for the same draw under v4.
    expect(run.log).toEqual(fromGoldens(goldens, 'contract tpg-gen.v4')!.log.map((l) => l.replace('Drawv4', 'Drawv5')));
  });
});

describe.skipIf(recording())("the relays, through the site's fetch", () => {
  it('are asked with siteFetch(), every one and nothing else, not with the global fetch', async () => {
    const asked: string[] = [];
    holder.siteFetch = (url) => {
      asked.push(url);
      return globalThis.fetch(url);
    };
    try {
      const run = await play(all.find((x) => x.id === 'a draw that verifies, with its fingerprint: the proof, then copy it')!);
      // the world's fetch logs every request it gets: the relays' are the site fetch's, one for one
      const relays = run.log.filter((l) => /^fetch https:\/\/[^/]+\/v2\/chains\//.test(l)).map((l) => l.slice('fetch '.length));
      expect(relays.length).toBeGreaterThanOrEqual(2);
      expect(asked).toEqual(relays);
    } finally {
      holder.siteFetch = null;
    }
  });
});

describe.skipIf(recording())("the offline verifier's dataset is the shell's URL", () => {
  const c = () => all.find((x) => x.id === 'offline verifier: a draw inside borders, in an older file')!;
  const datasetFetches = (log: string[]) => log.filter((l) => l.startsWith('fetch /data/countries-10m'));

  it("the one the shell's boundaries loader reads", async () => {
    expect(datasetFetches((await play(c())).log)).toEqual([`fetch /data/countries-10m.geojson?v=${COUNTRIES_VERSION}`]);
  });

  it('follows the shell when its URL moves', async () => {
    holder.boundariesUrlFor = (site) => `${site.platform?.dataUrl}countries-10m.geojson?v=moved-by-the-shell`;
    try {
      expect(datasetFetches((await play(c())).log)).toEqual(['fetch /data/countries-10m.geojson?v=moved-by-the-shell']);
    } finally {
      holder.boundariesUrlFor = null;
    }
  });
});

describe.skipIf(recording())('the offline verifier on a site without a data folder', () => {
  it("can't fetch a boundaries draw's dataset, and says so", async () => {
    holder.dataUrl = undefined;
    try {
      const c = all.find((x) => x.id === 'offline verifier: a draw inside borders, in an older file')!;
      const run = grouped(await play(c));
      expect(run.frames.at(-2)!.dom).toContain(
        `"Couldn't prepare the offline verifier: couldn't fetch the boundaries dataset (this site serves no data folder)"`,
      );
      expect(run.log.some((l) => l.startsWith('download '))).toBe(false);
    } finally {
      holder.dataUrl = '/data/';
    }
  });
});
