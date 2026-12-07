// The Proximity pages with Solid's attribution engine on: no Solid diagnostic.
//
// The engine reports what only a running graph shows (state relayed through an effect a flush late, a
// list whose rows are built again for the same records). The dev server switches it on in a browser and
// vitest doesn't, so this file switches it on itself, before each family of pages loads, and plays the
// golden cases that drew a diagnostic, set up as the four equivalence tests set them up.
//
// The four families (Analysis, the Hashed TPG, the classic Closest and the classic Midpoint) stand in
// for the same modules with different probes, so each gets a module registry of its own: its mocks
// declared with vi.doMock from its `mocks`, the engine switched on, then its kit and its cases.
//
// What the engine found here, and what a revert brings back:
//
// - state set from an effect, shown a flush behind what it was worked out from (EFFECT_RELAY_TEAR): the
//   deadzones' line in their layer row, the radius layer's "drawing…", the roster's "matching…", the
//   spots near the photos, the map's flight to a new target, the panels and the sheet opening by
//   themselves, and the classic Midpoint pages' results emptied while they aren't ready. Each is now read
//   off its sources (a memo, or a derived signal that keeps what it was worked out for);
// - lists that kept a row by its object while the objects are worked out anew at every change
//   (UNSTABLE_LIST_IDENTITY): the standings and rankings of every page, and the classic Closest map's
//   markers. A row is now kept by its record's id, or by its place where a row is a place in a ranking.
//
// The engine speaks of a list only when most of its new rows equal the old ones, field for field, so the
// last tests look at the rows themselves: the same elements after the ranking is worked out anew.
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import type { Case, Run, Step } from '../../../tooling/vitest/equiv.test-utils';

type Factory = (original: <T = object>() => Promise<T>) => Promise<object>;

/** A family of pages, loaded in a module registry of its own. */
interface Family {
  /** The golden case whose id starts with `prefix`, with `change` applied to it, played. */
  play(prefix: string, change?: (c: Case) => Case): Promise<Run>;
  /** Takes the test site down. */
  undo(): void;
}

const mocked = new Set<string>();
/** A fresh module registry with this family's mocks and the engine on: what every loader starts with. */
async function registry(mocks: Record<string, Factory>): Promise<void> {
  vi.resetModules();
  for (const id of mocked) vi.doUnmock(id);
  mocked.clear();
  for (const [id, factory] of Object.entries(mocks)) {
    vi.doMock(id, factory);
    mocked.add(id);
  }
  // The engine, as the dev server's plugin has it in a browser: no log of every re-run and no cost
  // checks. What it finds arrives as diagnostics on console.warn.
  (await import('solid-js/attribution')).attribution.enable({ log: false, checks: false });
}
const found = (cases: Case[], prefix: string): Case => {
  const c = cases.find((x) => x.id.startsWith(prefix));
  if (!c) throw new Error(`no case "${prefix}…"`);
  return c;
};

const FAMILIES: Record<string, () => Promise<Family>> = {
  analysis: async () => {
    await registry((await import('./analysis.mocks.test-utils')).mocks);
    const { kit, installTestSite } = await import('./analysis.kit.test-utils');
    const { cases, playCase } = await import('./analysis.cases.test-utils');
    const undo = installTestSite();
    return {
      undo,
      play: (prefix, change = (c) => c) => {
        const k = kit();
        return playCase(k, change(found(cases(k), prefix)));
      },
    };
  },
  hash: async () => {
    await registry((await import('./hash.mocks.test-utils')).mocks);
    const { kit, installTestSite } = await import('./hash.kit.test-utils');
    const { cases, playCase } = await import('./hash.cases.test-utils');
    const undo = installTestSite();
    return {
      undo,
      play: (prefix, change = (c) => c) => {
        const k = kit();
        return playCase(k, change(found(cases(k), prefix)));
      },
    };
  },
  closest: async () => {
    await registry((await import('./closest.mocks.test-utils')).mocks);
    const { kit, installTestSite } = await import('./closest.kit.test-utils');
    const { cases, playCase } = await import('./closest.cases.test-utils');
    const undo = installTestSite();
    return { undo, play: (prefix, change = (c) => c) => playCase(kit, change(found(cases(kit), prefix))) };
  },
  midpoint: async () => {
    await registry((await import('./midpoint.mocks.test-utils')).mocks);
    const { kit, installTestSite } = await import('./midpoint.kit.test-utils');
    const { cases } = await import('./midpoint.cases.test-utils');
    const { play } = await import('../../../tooling/vitest/equiv.test-utils');
    const undo = installTestSite();
    return { undo, play: (prefix, change = (c) => c) => play(change(found(cases(kit), prefix))) };
  },
};

/**
 * What the console said since the test began, and Solid's diagnostics in it and in a run's log (the
 * Midpoint world writes the console there): an entry that starts with a code in capitals, in brackets.
 * The first entry of a code carries, on lines of its own, where to read about it, so an entry is judged
 * by its first line; said alone, those lines are no diagnostic.
 */
let said: string[] = [];
const diagnostics = (run?: Run) =>
  [...said, ...(run?.log ?? []).filter((l) => l.startsWith('console.')).map((l) => l.replace(/^console\.\w+ /, ''))]
    .map((entry) => entry.split('\n')[0])
    .filter((line) => /\[[A-Z][A-Z_]{7,}\]/.test(line) && !/^\[[A-Z_]+\] (what it means|agent repair guide|deeper evidence)/.test(line))
    .map((line) => line.slice(0, 220));

beforeEach(() => {
  said = [];
  for (const level of ['warn', 'error'] as const)
    vi.spyOn(console, level).mockImplementation((...args: unknown[]) => void said.push(args.map(String).join(' ')));
});
afterEach(() => {
  vi.restoreAllMocks();
});

/** A family's describe: loaded before its tests, its site taken down after them. */
function family(name: keyof typeof FAMILIES, title: string, tests: (f: () => Family) => void): void {
  describe(title, () => {
    let loaded: Family | null = null;
    beforeAll(async () => {
      loaded = await FAMILIES[name]();
    }, 120_000);
    afterAll(() => loaded?.undo());
    tests(() => {
      if (!loaded) throw new Error(`the ${name} pages didn't load`);
      return loaded;
    });
  });
}
/** The cases that drew a diagnostic, each played and expected to draw none. */
const quiet = (f: () => Family, prefixes: string[]) => {
  for (const prefix of prefixes)
    it(prefix, async () => {
      expect(diagnostics(await f().play(prefix))).toEqual([]);
    }, 60_000);
};
/** A case with one of its steps wrapped: `look` runs the step and looks before and after it. */
const around =
  (name: string, look: (act: () => Promise<void>) => Promise<void>) =>
  (c: Case): Case => {
    if (!c.steps?.some((s) => s.name === name)) throw new Error(`"${c.id}" has no step "${name}" (${c.steps?.map((s) => s.name).join(' | ')})`);
    return { ...c, steps: c.steps.map((s): Step => (s.name === name ? { name, act: (log) => look(async () => void (await s.act(log))) } : s)) };
  };
const words = (e: Element | null | undefined) => (e?.textContent ?? '').replace(/\s+/g, ' ').trim();

family('analysis', 'Analysis, with Solid’s attribution on, draws no Solid diagnostic', (f) => {
  quiet(f, [
    // the deadzones' line and the radius layer's, both in their layer rows
    'radius and deadzones in Closest:',
    'radius in Midpoint, each list and both',
    'deadzones: the points change again',
    // the roster's "matching…", and the radius layer's line again
    'roster pastes:',
    // the map's flight to a link's target
    'a classic target-only link through /analysis',
    // the ranking's rows
    'closest: a dataset against a point target',
    // the standings' rows, and the panels opening by themselves on a phone
    'roster: players found by the search',
    'on a phone, in miles',
  ]);

  it('keeps the ranking’s rows when the ranking is worked out anew: a point ignored, and every row above it is the element it was', async () => {
    const rows = () => [...document.body.querySelectorAll('div.rounded-lg.border > button.w-full.px-2')].map((b) => b.parentElement);
    let before: (Element | null)[] = [];
    let after: (Element | null)[] = [];
    const run = await f().play(
      'closest: a dataset against a point target',
      around('click "map: ignore the point"', async (act) => {
        before = rows();
        await act();
        after = rows();
      }),
    );
    // one point fewer, in rows that were there: a row is a place in the ranking
    expect(before.length).toBeGreaterThan(10);
    expect(after).toHaveLength(before.length - 1);
    for (const [i, row] of after.entries()) expect(row, `row ${i + 1}`).toBe(before[i]);
    expect(diagnostics(run)).toEqual([]);
  });

  it('keeps the standings’ rows by their player: one player renamed, and each row is still the element it was, with its new words', async () => {
    const rows = () => [...document.body.querySelectorAll('div.rounded-lg.border > button.w-full.px-2')].map((b) => b.parentElement as Element);
    let before: Element[] = [];
    let after: Element[] = [];
    let names: string[] = [];
    const run = await f().play(
      'roster: players found by the search',
      around('rename', async (act) => {
        before = rows();
        await act();
        after = rows();
        names = after.map((r) => words(r.querySelector('span.flex-1')));
      }),
    );
    expect(before).toHaveLength(4);
    expect(after).toEqual(before);
    expect(names).toContain('player-l2');
    expect(diagnostics(run)).toEqual([]);
  });
});

family('hash', 'the Hashed TPG, with Solid’s attribution on, draws no Solid diagnostic', (f) => {
  quiet(f, [
    // the spots near the photos, the sheet opening by itself, the standings' rows
    'on a phone, in miles',
    'reverse hashing:',
    // the roster's "matching…"
    'roster pastes:',
  ]);
});

family('closest', 'the classic Closest, with Solid’s attribution on, draws no Solid diagnostic', (f) => {
  quiet(f, ['single: a dataset against a point target', 'group: three teams from storage', 'multi:']);

  it('keeps the teams’ rows and their markers on the map when the ranking is worked out anew: a member disabled', async () => {
    const rows = () => new Map([...document.body.querySelectorAll('div.cursor-pointer.rounded-lg.px-2')].map((r) => [words(r).slice(0, 24), r]));
    const markers = () =>
      new Map(
        [...document.body.querySelectorAll('[data-probe="MarkerLayer"]')]
          .map((e) => [/"id":"(group-closest-[^"]+)"/.exec(e.getAttribute('data-props') ?? '')?.[1], e] as const)
          .filter((x): x is [string, Element] => !!x[0]),
      );
    let rowsBefore = new Map<string, Element>();
    let rowsAfter: Element[] = [];
    let markersBefore = new Map<string, Element>();
    let markersAfter = new Map<string, Element>();
    const run = await f().play(
      'group: three teams from storage',
      around('disable its first member', async (act) => {
        rowsBefore = rows();
        markersBefore = markers();
        await act();
        rowsAfter = [...rows().values()];
        markersAfter = markers();
      }),
    );
    expect(rowsBefore.size).toBe(3);
    // the same three elements, whatever order the new ranking puts them in
    expect(new Set(rowsAfter)).toEqual(new Set(rowsBefore.values()));
    expect(markersBefore.size).toBeGreaterThanOrEqual(2);
    for (const [id, marker] of markersAfter) if (markersBefore.has(id)) expect(marker, id).toBe(markersBefore.get(id));
    expect(diagnostics(run)).toEqual([]);
  });
});

family('midpoint', 'the classic Midpoint, with Solid’s attribution on, draws no Solid diagnostic', (f) => {
  quiet(f, ['Multi: stored teams and a target', 'Single: two lists and a target', 'Cities: a stored target']);
});
