// The widgets with Solid's attribution engine on: no Solid diagnostic.
//
// The engine reports what only a running graph shows (a list whose rows are built again for the same
// records, an effect that runs again for its own write). The dev server switches it on in a browser
// and vitest doesn't, so this file switches it on itself, before the components load, and plays the
// cases that drew a diagnostic (set up as their equivalence tests set them up). What it found here,
// and what a revert brings back:
//
// - PublishFromEditorPicker's datasets: the list is read anew from the index, and it kept a row by
//   its object (UNSTABLE_LIST_IDENTITY). A dataset is kept by its id;
// - UserSearch's results: worked out anew at every keystroke, each wrapped in a new object, and the
//   list kept a row by that object (the same). A row is its place in the list, as the highlight is;
// - DataSourcePicker's requested user: the effect that loads the player followed the page's request,
//   which it has the page take away again, so it ran a second time for that (EFFECT_WRITES_OWN_SOURCE).
//   It follows a memo that keeps the last request;
// - TargetCard's round: the effect that has the page forget a cleared card's round followed that
//   round (the same). The card shows no round once it has no target, and the effect follows a memo
//   that keeps the round it had the page forget.
//
// The lists have a test on the rows themselves: the engine speaks only when most of a list's new rows
// equal the old ones field for field, and the rows staying is the thing itself.
import { MOCK_EPOCH } from '@tpg-kit/client/mock';
import { loadGeocoder, setGeocoderPlatform } from '@tpg-kit/geocoder';
import { setUiPlatform } from '@tpg-kit/ui';
import { flush } from 'solid-js';
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { cases as cardCases } from './cards.cases.test-utils';
import { cases as rosterCases } from './datasets.cases.test-utils';
import { cases as sourceCases } from './datasources.cases.test-utils';
import { $, $$, type Case, play } from './equiv.test-utils';
import { DATA_URL, geodataFetch } from './geodata.test-utils';
import { cases as targetCases } from './targets.cases.test-utils';

// The engine, as the dev server's plugin has it in a browser: no log of every re-run and no cost
// checks. What it finds arrives as diagnostics on console.warn. Then the components.
(await import('solid-js/attribution')).attribution.enable({ log: false, checks: false });
const all = [
  ...cardCases((await import('./cards.kit.test-utils')).kit),
  ...rosterCases((await import('./datasets.kit.test-utils')).kit),
  ...sourceCases((await import('./datasources.kit.test-utils')).kit),
  ...targetCases((await import('./targets.kit.test-utils')).kit),
];
const the = (id: string) => {
  const c = all.find((x) => x.id === id);
  if (!c) throw new Error(`no case "${id}"`);
  return c;
};

beforeAll(async () => {
  setUiPlatform({ storage: localStorage });
  setGeocoderPlatform({ baseUrl: DATA_URL, fetch: geodataFetch() });
  expect(await loadGeocoder()).toBe(true);
  vi.useFakeTimers({ toFake: ['Date'] });
  vi.setSystemTime(MOCK_EPOCH);
});
afterAll(() => {
  vi.useRealTimers();
  setUiPlatform(null);
  setGeocoderPlatform(null);
});

/**
 * What the console said since the test began, and Solid's diagnostics in it: an entry that starts with a
 * code in capitals, in brackets. The first entry of a code carries, on lines of its own, where to read
 * about it, so an entry is judged by its first line; said alone, those lines are no diagnostic.
 */
let said: string[] = [];
const isDiagnostic = (line: string) => /\[[A-Z][A-Z_]{7,}\]/.test(line) && !/^\[[A-Z_]+\] (what it means|agent repair guide|deeper evidence)/.test(line);
/** Where Solid says an entry is: its "at" line, without the test server's address. */
const where = (entry: string) => /\n\s+at (?:https?:\/\/[^/]+\/)?(\S+)/.exec(entry)?.[1] ?? 'nowhere it names';
const diagnostics = () =>
  said.filter((entry) => isDiagnostic(entry.split('\n')[0])).map((entry) => `${entry.split('\n')[0].slice(0, 110)}… at ${where(entry)}`);

beforeEach(() => {
  said = [];
  for (const level of ['warn', 'error'] as const)
    vi.spyOn(console, level).mockImplementation((...args: unknown[]) => void said.push(args.map(String).join(' ')));
});
afterEach(() => {
  vi.restoreAllMocks();
});

/** A case with its step at `index` wrapped: `look` runs the step and looks before and after it. */
const around = (c: Case, index: number, look: (act: () => Promise<void>) => Promise<void>): Case => {
  const step = c.steps?.[index];
  if (!step) throw new Error(`"${c.id}" has no step ${index + 1}`);
  return { ...c, steps: c.steps?.map((s, i) => (i === index ? { name: s.name, act: (log) => look(async () => void (await s.act(log))) } : s)) };
};

describe('the lists, with Solid’s attribution on', () => {
  it('PublishFromEditorPicker draws no Solid diagnostic, and keeps its datasets when the list is read again: the same buttons, the focus where it was', async () => {
    const DATASETS = 'PublishFromEditorPicker: the datasets';
    const rows = () => $$('button');
    let before: Element[] = [];
    let after: Element[] = [];
    let focused: Element | null = null;
    const c = the(DATASETS);
    await play({
      ...c,
      // The picker reads the list again once the old editor files are copied in, a promise after it
      // mounts: this microtask was queued first, so it sees the rows as they were mounted.
      view: (log) => {
        queueMicrotask(() => {
          before = rows();
          (before[0] as HTMLElement | undefined)?.focus();
        });
        return c.view(log);
      },
      steps: [
        {
          name: 'look',
          act: () => {
            after = rows();
            focused = document.activeElement;
          },
        },
      ],
    });
    expect(before.length).toBeGreaterThanOrEqual(2);
    expect(after).toHaveLength(before.length);
    for (const [i, row] of before.entries()) expect(after[i], `dataset ${i + 1}`).toBe(row);
    expect(focused).toBe(before[0]);
    expect(diagnostics()).toEqual([]);
  });

  it('UserSearch draws none, and keeps its rows when a query gives the same results again: the same elements, saying the same, and a row more', async () => {
    const SEARCH = 'UserSearch: community CSVs under their players, and alone';
    const rows = () => [...($('.z-\\[9999\\]')?.querySelectorAll(':scope > div.cursor-pointer') ?? [])];
    let before: Element[] = [];
    let after: Element[] = [];
    let saidBefore: (string | null)[] = [];
    let saidAfter: (string | null)[] = [];
    // The second step types "player", which every player on the list matches: the same rows, worked out
    // anew, and after them a community CSV that only the query finds.
    await play(
      around(the(SEARCH), 1, async (act) => {
        before = rows();
        saidBefore = before.map((row) => row.textContent);
        await act();
        flush();
        after = rows();
        saidAfter = after.map((row) => row.textContent);
      }),
    );
    expect(before).toHaveLength(5);
    expect(after).toHaveLength(6);
    expect(saidAfter.slice(0, 5)).toEqual(saidBefore);
    for (const [i, row] of before.entries()) expect(after[i], `row ${i + 1}`).toBe(row);
    expect(diagnostics()).toEqual([]);
  });

  it.each([
    'UserSearch: no community CSVs given',
    'VisibilityPanel: adding people from the search',
    'PublishFromEditorPicker: the one arriving from the editor, first',
  ])('%s draws none', async (id) => {
    await play(the(id));
    expect(diagnostics()).toEqual([]);
  });
});

describe('the roster cards’ matching, with Solid’s attribution on', () => {
  // Each of these cases pastes one list into the card's field and waits for its matches. Here their
  // pastes are played one after another over the first one's card: the engine speaks of state an effect
  // writes a flush late only once it has seen it three times.
  const oneAfterAnother = (ids: string[]): Case => {
    const [first, ...rest] = ids.map(the);
    const [open, paste, wait] = first.steps ?? [];
    return { ...first, steps: [open, paste, wait, ...rest.flatMap((c) => (c.steps ?? []).slice(1, 3))] };
  };

  it('DatasetsPlayers draws no Solid diagnostic when four lists of names are pasted one after another', async () => {
    const run = await play(
      oneAfterAnother([
        'DatasetsPlayers paste: names, one unmatched; while matching, then added',
        'DatasetsPlayers paste: no name matches',
        'DatasetsPlayers paste: names over a roster, appended',
        'DatasetsPlayers paste: five names all matched (an alias too), over a roster, replacing it',
      ]),
    );
    expect(run.frames.filter((f) => f.step.startsWith('paste '))).toHaveLength(4);
    expect(diagnostics()).toEqual([]);
  });

  it('DatasetsTeams draws none when four lists of rows are pasted one after another', async () => {
    const run = await play(
      oneAfterAnother([
        'DatasetsTeams paste: two rows matched; while matching, then added',
        'DatasetsTeams paste: over teams, appended',
        'DatasetsTeams paste: four rows, one unmatched',
        'DatasetsTeams paste: four rows, all matched',
      ]),
    );
    expect(run.frames.filter((f) => f.step.startsWith('paste '))).toHaveLength(4);
    expect(diagnostics()).toEqual([]);
  });
});

describe('the effects, with Solid’s attribution on', () => {
  it.each(['DataSourcePicker userRequest: at mount', 'DataSourcePicker userRequest: over a restored selection, then another'])(
    '%s draws no Solid diagnostic, and each request is taken once',
    async (id) => {
      const run = await play(the(id));
      const loads = run.log.filter((entry) => entry.startsWith('dataLoaded user')).length;
      expect(loads).toBeGreaterThanOrEqual(1);
      expect(run.log.filter((entry) => entry === 'userRequestConsumed')).toHaveLength(id.endsWith('then another') ? 2 : 1);
      expect(diagnostics()).toEqual([]);
    },
  );

  it('TargetCard draws none when its last target goes, and shows no round from that flush on: the page is told once, the bar already gone', async () => {
    const CLEARED = 'TargetCard provenance: a cleared card forgets it';
    const bar = () => $('button[title="Switch round"]');
    const c = the(CLEARED);
    let barAtMount: Element | null = null;
    const barWhenTold: boolean[] = [];
    const run = await play({
      ...c,
      // The case's page logs each call the card makes: look at the card as the page is told to forget the round.
      view: (log) =>
        c.view((entry) => {
          if (entry === 'provenance null') barWhenTold.push(bar() !== null);
          log(entry);
        }),
      steps: [{ name: 'look', act: () => void (barAtMount = bar()) }, ...(c.steps ?? [])],
    });
    expect(barAtMount).not.toBeNull();
    expect(run.log.filter((entry) => entry === 'provenance null')).toHaveLength(1);
    expect(barWhenTold).toEqual([false]);
    expect(bar()).toBeNull();
    expect(diagnostics()).toEqual([]);
  });
});
