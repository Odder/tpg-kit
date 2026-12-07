// The Data Lab with Solid's attribution engine on: no Solid diagnostic.
//
// The engine reports what only a running graph shows (a list whose rows are built again for the same
// records). The dev server switches it on in a browser and vitest doesn't, so this file switches it on
// itself, before the page's modules load, and plays the case that drew a diagnostic (set up as
// data-lab.equivalence.test.tsx sets its cases up). What it found here, and what a revert brings back:
//
// - the map's layer menu. The page wrote the menu's three layers as a list of new objects, made anew
//   whenever one was switched, and the menu keeps a row by the object it's handed (ui/map's own does,
//   as the cases' stand-in for it does): every row was built again at each switch, the one just
//   pressed among them (UNSTABLE_LIST_IDENTITY). The page makes the three once, and each reads its
//   own switch.
//
// The test looks at the rows themselves too: the engine speaks only when most of a list's new rows
// equal the old ones, field for field; the rows staying is the thing itself.
import { installSite } from '@tpg-kit/shell';
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { type Case, play } from '../../../tooling/vitest/equiv.test-utils';
import { cases } from './data-lab.cases.test-utils';
import { pinLocale } from './data-lab.world.test-utils';
import tool from './tool';

// What the console is told, for the whole file, and from before any module loads: the cases' world
// (data-lab.world.test-utils.ts) keeps the console's own warn as it loads, and hands Solid's
// diagnostics on to that one, past anything a test puts on console.warn later.
const heard = vi.hoisted(() => {
  const said: string[] = [];
  for (const level of ['warn', 'error'] as const) console[level] = (...args: unknown[]) => void said.push(args.map(String).join(' '));
  return { said };
});

vi.mock('@tpg-kit/shell/api', async () => {
  const world = await import('./data-lab.world.test-utils');
  return { siteApi: () => ({ games: world.games }) };
});
vi.mock('@tpg-kit/shell/settings', async () => ({ formatDistance: (await import('./data-lab.world.test-utils')).formatDistance }));
vi.mock('@tpg-kit/map', () => import('./map-probe.test-utils'));

// The engine, as the dev server's plugin has it in a browser: no log of every re-run and no cost
// checks. What it finds arrives as diagnostics on console.warn. Then the page.
(await import('solid-js/attribution')).attribution.enable({ log: false, checks: false });
const all = cases({ DataLab: (await import('./DataLab')).DataLab });
const the = (id: string) => {
  const c = all.find((x) => x.id === id);
  if (!c) throw new Error(`no case "${id}"`);
  return c;
};

let unpin = () => {};
beforeAll(() => {
  unpin = pinLocale();
  vi.stubGlobal(
    'fetch',
    vi.fn(() => Promise.resolve(new Response('', { status: 503 }))),
  );
  installSite({
    name: "Cellery's TPG Tools",
    description: 'For the Data Lab tests.',
    home: '/labs/data',
    nav: [],
    tools: [tool],
    backend: { kind: 'worker', url: 'https://api.example.invalid', discordClientId: 'test-client-id' },
  });
});
afterAll(() => {
  unpin();
  vi.unstubAllGlobals();
});

/**
 * Solid's diagnostics in what the console said since the test began: an entry that starts with a code
 * in capitals, in brackets. The first entry of a code carries, on lines of its own, where to read about
 * it, so an entry is judged by its first line; said alone, those lines are no diagnostic.
 */
const isDiagnostic = (line: string) => /\[[A-Z][A-Z_]{7,}\]/.test(line) && !/^\[[A-Z_]+\] (what it means|agent repair guide|deeper evidence)/.test(line);
/** Where Solid says an entry is: its "at" line, without the test server's address. */
const where = (entry: string) => /\n\s+at (?:https?:\/\/[^/]+\/)?(\S+)/.exec(entry)?.[1] ?? 'nowhere it names';
const diagnostics = () =>
  heard.said.filter((entry) => isDiagnostic(entry.split('\n')[0])).map((entry) => `${entry.split('\n')[0].slice(0, 110)}… at ${where(entry)}`);

beforeEach(() => {
  heard.said.length = 0;
});

/** A case with one of its steps wrapped: `look` runs the step and looks before and after it. */
const around = (c: Case, name: string, look: (act: () => Promise<void>) => Promise<void>): Case => {
  if (!c.steps?.some((s) => s.name === name)) throw new Error(`"${c.id}" has no step "${name}"`);
  let seen = false;
  // The first step of that name (the case switches a layer more than once).
  return {
    ...c,
    steps: c.steps.map((s) => {
      if (s.name !== name || seen) return s;
      seen = true;
      return { name, act: (log) => look(async () => void (await s.act(log))) };
    }),
  };
};

const LAYERS = 'a continent focused, the order and the tint, a round clicked and closed, the setup folded';

describe('the Data Lab, with Solid’s attribution on', () => {
  /** The layer menu's rows, as the cases' stand-in for the menu draws them: one a layer, by its id. */
  const rows = () => [...document.querySelectorAll('[data-probe-layer]')];
  const checked = (row: Element | undefined) => JSON.parse(row?.getAttribute('data-props') ?? '{}').checked;

  it('draws no Solid diagnostic, and hands the layer menu the same three layers at every switch: the rows stay, and the one switched says so', async () => {
    let before: Element[] = [];
    let after: Element[] = [];
    let was: unknown;
    let is: unknown;
    await play(
      around(the(LAYERS), 'the order layer', async (act) => {
        before = rows();
        was = checked(before[1]);
        await act();
        after = rows();
        is = checked(after[1]);
      }),
    );
    expect.soft(diagnostics()).toEqual([]);
    expect(before.map((row) => row.getAttribute('data-probe-layer'))).toEqual(['targets', 'order', 'tint']);
    expect(after).toHaveLength(3);
    for (const [i, row] of before.entries()) expect(after[i], row.getAttribute('data-probe-layer') ?? '').toBe(row);
    expect([was, is]).toEqual([false, true]);
  });
});
