// @vitest-environment jsdom
// The offline verifier against its golden (D44): every case in offline.cases.test-utils.tsx, played
// on the verifier, must record exactly what the golden holds (__fixtures__/offline-goldens.json): the
// same <body> after every step, and the same requests.
//
// Set up as the file runs: Date frozen at CLOCK; the boundaries loader main.tsx installs; a stored
// draw read from the case's world (stored-draws.ts's getContract).
//
// Three cases are pinned on their own below too. Two v5 contracts (two points anywhere; three over land,
// with the real Natural Earth file baked in) verify, with the targets @tpg-kit/fairdraw draws
// (packages/fairdraw README). And D62's: pasted by hand, another round's page is refused, saying which
// round the draw needs (ManualBeacon, @tpg-kit/widgets).
import { readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { bytesToHex, contractRounds, type FairDrawContract, hexToBytes, runContract, sha256 } from '@tpg-kit/fairdraw';
import { setBoundariesLoader } from '@tpg-kit/targets';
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
import goldenFile from './__fixtures__/offline-goldens.json';
import { loadBoundaries } from './boundaries';
import { ALGO_DRAWS, BORDER_DRAWS, CLOCK, cases, DRAW, grouped, injectJson, type Kit, OUTLINE, signature, type World } from './offline.cases.test-utils';
import { fill, placeholderText } from './offline.proofs.test-utils';
import { OfflineVerify } from './OfflineVerify';

// Vite rewrites new URL(…, import.meta.url) in jsdom, so files are read by path.
const SRC = dirname(fileURLToPath(import.meta.url));

const holder = vi.hoisted(() => ({ world: null as World | null }));
vi.mock('./stored-draws', () => ({ getContract: (code: string) => holder.world!.getContract(code) }));

const kit: Kit = {
  OfflineVerify,
  Provide: (p) => {
    holder.world = p.world;
    return p.children;
  },
};
const goldens = goldenFile as unknown as Goldens;
const all = cases(kit);
const recorder = goldenRecorder(import.meta.url, './__fixtures__/offline-goldens.json', { ids: all.map((c) => c.id), format: RUNS });

beforeAll(() => {
  vi.useFakeTimers({ toFake: ['Date'] });
  vi.setSystemTime(CLOCK);
  setBoundariesLoader(loadBoundaries);
});
afterAll(() => {
  vi.useRealTimers();
  setBoundariesLoader(null);
});

/** A frame's text, its text nodes run together (a coordinate's number and its comma are separate nodes). */
const textOf = (dom: string) =>
  dom
    .split('\n')
    .filter((l) => /^\s*"/.test(l))
    .map((l) => l.trim().slice(1, -1))
    .join('');
/** A case's frame after `step` in the goldens. */
const goldenFrame = (id: string, step: string) => fromGoldens(goldens, id)!.frames.find((f) => f.step === step)!.dom;
/** The randomness the fake relays give for a draw's rounds. */
const randomnessOf = (draw: FairDrawContract) => contractRounds(draw).map((r) => bytesToHex(sha256(hexToBytes(signature(r)))));

describe.skipIf(recording())('the goldens', () => {
  it('carry their source and the versions they were recorded with', () => {
    expectSource(goldens.source);
    expect(goldens.recordedWith).toEqual({
      'solid-js': '1.9.10',
      jsdom: '25.0.1',
      'vite-plugin-solid': '2.11.10',
      vitest: '4.0.16',
      'babel-preset-solid': '1.9.10',
    });
  });

  it('hold one recording per case, no more and no fewer', () => {
    expect(Object.keys(goldens.cases)).toEqual(all.map((c) => c.id));
  });

  it('show the map in every frame but the last, its land the path this app’s world-outline.ts holds (folded, OUTLINE)', () => {
    const frames = Object.values(goldens.cases).flatMap((c) => c.frames.filter(([step]) => step !== 'dispose').map(([, i]) => goldens.frames[i]));
    for (const f of frames) expect(f.split(OUTLINE)).toHaveLength(2);
    // and nowhere a path the fold left: no other outline
    for (const f of goldens.frames) expect(f).not.toMatch(/ d="M[^"]{1000}/);
  });

  it('pin the verdicts: v1 to v5 verify, an unknown id is refused; the boundaries draws verify', () => {
    const verdict = (id: string) => {
      const dom = goldenFrame(id, 'the file settles');
      return dom.includes('"Verified fair"') ? 'verified' : dom.includes('"Something doesn\'t add up"') ? 'refused' : 'neither';
    };
    expect(Object.fromEntries(Object.keys(ALGO_DRAWS).map((algo) => [algo, verdict(`a downloaded draw, ${algo}`)]))).toEqual({
      'tpg-gen.v1': 'verified',
      'tpg-gen.v2': 'verified',
      'tpg-gen.v3': 'verified',
      'tpg-gen.v4': 'verified',
      'tpg-gen.v5': 'verified',
      'tpg-gen.v9': 'refused',
    });
    expect(Object.fromEntries(Object.keys(BORDER_DRAWS).map((name) => [name, verdict(`a downloaded draw with its dataset baked in: ${name}`)]))).toEqual({
      'borders v4': 'verified',
      'land v4': 'verified',
      'land v5': 'verified',
    });
    expect(textOf(goldenFrame('a downloaded draw, tpg-gen.v9', 'the file settles'))).toContain(
      'This contract pins generation algorithm "tpg-gen.v9", which this verifier doesn\'t know',
    );
  });

  it('pin the requests: opened offline, the file asks for nothing; with its dataset baked in, it fetches none; else only drand and the Worker', () => {
    const log = (id: string) => fromGoldens(goldens, id)!.log;
    expect(log('opened offline: airgap mode, every round by hand, then back online')).toEqual([]);
    expect(log('before the draw: the countdown, then an example draw')).toEqual([]);
    // the first boundaries case is the one that reads the dataset (targets keeps it)
    const first = Object.keys(goldens.cases).find((id) => id.startsWith('a downloaded draw with its dataset baked in'))!;
    expect(first).toBe('a downloaded draw with its dataset baked in: borders v4');
    expect(log(first).filter((l) => !l.startsWith('fetch https://'))).toEqual([]);
    for (const [id, c] of Object.entries(goldens.cases))
      for (const l of c.log)
        expect(l, id).toMatch(
          /^(fetch https:\/\/(api\.drand\.sh|api2\.drand\.sh|api3\.drand\.sh|drand\.cloudflare\.com)\/v2\/chains\/[0-9a-f]+\/rounds\/\d+|GET \/fairdraw\/\w+)$/,
        );
  });
});

describe('the verifier records what the golden holds', () => {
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

describe.skipIf(recording())('the v5 draws', () => {
  const v5 = [
    ['a downloaded draw, tpg-gen.v5', 'a downloaded draw, tpg-gen.v4', ALGO_DRAWS['tpg-gen.v5'], 2],
    ['a downloaded draw with its dataset baked in: land v5', 'a downloaded draw with its dataset baked in: land v4', BORDER_DRAWS['land v5'], 3],
  ] as const;

  for (const [id, v4, draw, count] of v5) {
    it(`${id}: verifies, with the targets @tpg-kit/fairdraw draws, from the same requests as the v4 draw`, async () => {
      const dom = goldenFrame(id, 'the file settles');
      expect(dom).toContain('"Verified fair"');
      const targets = await runContract(draw, randomnessOf(draw));
      expect(targets).toHaveLength(count);
      targets.forEach((t, i) => expect(textOf(dom)).toContain(`${i + 1}. ${t.coord.lat.toFixed(5)}, ${t.coord.lng.toFixed(5)}map ↗`));
      expect(fromGoldens(goldens, id)!.log).toEqual(fromGoldens(goldens, v4)!.log);
    });
  }
});

describe.skipIf(recording())('a Fair Draw paste from another round (D62)', () => {
  const id = "drand unreachable: another round's page pasted";
  const step = 'paste the wrong round';
  const needed = contractRounds(DRAW)[0];
  /** The manual entry's part of a frame: from "Step 2" to its button's label. */
  const entry = (run: Run) => {
    const lines = run.frames.find((f) => f.step === step)!.dom.split('\n');
    const from = lines.findIndex((l) => l.includes('"Step 2 — paste what you see"'));
    const to = lines.findIndex((l, i) => i > from && l.includes('"Verify with this randomness"'));
    return lines.slice(from, to + 1).join('\n');
  };
  const enabled = (part: string) => !/<button class="[^"]*" disabled="">\n\s+"Verify with this randomness"/.test(part);

  it('is refused, saying which round the draw needs, and verify stays off', () => {
    const part = entry(fromGoldens(goldens, id)!);
    expect(part).not.toContain('"✓ Got "');
    expect(textOf(part)).toContain(`This draw needs round ${needed}, not round ${needed + 1}. Open round ${needed} above and paste that one.`);
    expect(enabled(part)).toBe(false);
  });
});

describe("the cases' download is the verify page's", () => {
  it("injectJson is tools/verify's Verify.tsx's, word for word", () => {
    const page = readFileSync(join(SRC, '../../../tools/verify/src/Verify.tsx'), 'utf8');
    // The function's text, from its name to its closing brace, its whitespace folded (the page's sits in a component).
    const body = (text: string) => text.match(/function injectJson\([\s\S]*?\n {0,2}\}\n/)![0].replace(/\s+/g, ' ');
    const ours = readFileSync(join(SRC, 'offline.proofs.test-utils.ts'), 'utf8');
    expect(body(ours)).toBe(body(page));
    expect(injectJson('<script id="x" type="application/json">null</script>', 'x', '"</script>"')).toBe(
      '<script id="x" type="application/json">"\\u003c/script>"</script>',
    );
  });

  it("puts a payload in as written, its $ patterns too: a draw's note with $& doesn't corrupt the file", () => {
    const note = JSON.stringify({ note: "a $& and a $' and a $` and $$ and $1, $<x>" });
    const written = note.replace(/</g, '\\u003c'); // the payload <-escaped, as ever
    const placeholder = '<p>a</p><script id="x" type="application/json">null</script><p>b</p>';
    expect(injectJson(placeholder, 'x', note)).toBe(`<p>a</p><script id="x" type="application/json">${written}</script><p>b</p>`);
    // an older file, without the placeholder: the payload goes in before the app root, as written
    expect(injectJson('<body><div id="root"></div></body>', 'x', note)).toBe(
      `<body><script id="x" type="application/json">${written}</script><div id="root"></div></body>`,
    );
    // and the whole download: the host's note (the draw's seed) reads back exactly from the file
    const c: FairDrawContract = { ...DRAW, seed: 'Round 1 $& friends' };
    expect(JSON.parse(placeholderText(fill(c), 'fairdraw-contract')!).seed).toBe('Round 1 $& friends');
  });
});
