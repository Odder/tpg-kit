// The CSV editor with Solid's attribution engine on: no Solid diagnostic.
//
// The engine reports what only a running graph shows (a list whose rows are built again for the same
// records). The dev server switches it on in a browser and vitest doesn't, so this file switches it on
// itself, before the page's modules load, and plays the cases that drew a diagnostic (set up as
// editor.equivalence.test.tsx sets its cases up). What it found here was two lists that kept a row by
// its object while the objects are made anew (UNSTABLE_LIST_IDENTITY), and what a revert brings back:
//
// - the Columns panel's rows: every change to the dataset makes them anew, and a row holds the
//   column's select and its rename box. A column is its place in the file, so a row is its place;
// - the points browser's chips (All, Unnamed, No location, Duplicates…): made anew whenever a
//   count changes. A chip is kept by its id. (The points themselves are not such a list: the
//   virtual list draws the rows in view, each from its place.)
//
// Each has one more test, on the rows themselves. The engine speaks only when most of a list's new rows
// equal the old ones, field for field; the rows staying is the thing itself.
import 'fake-indexeddb/auto';
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { pinDefaultLocale } from '../../../packages/explorer/src/golden.test-utils';
import { type Case, play } from '../../../tooling/vitest/equiv.test-utils';
import { CLOCK, type Kit, labelled } from './cases.test-utils';
import { cases } from './editor.cases.test-utils';
import { installTestSite, portFrame, TRACKER } from './editor.site.test-utils';
import { clearSaved } from './editor.world.test-utils';

vi.mock('@tpg-kit/shell/tracker', async () => (await import('./editor.mocks.test-utils')).trackerMock());
vi.mock('@tpg-kit/shell/sources', async () => (await import('./editor.mocks.test-utils')).sourcesMock());
vi.mock('@tpg-kit/shell/settings', async () => (await import('./editor.mocks.test-utils')).settingsMock());
vi.mock('@tpg-kit/import', async (o) => (await import('./editor.mocks.test-utils')).importMock(await o()));
vi.mock('@tpg-kit/geo-wasm', async (o) => (await import('./editor.mocks.test-utils')).wasmMock(await o()));
vi.mock('@tpg-kit/map', async (o) => (await import('./editor.mocks.test-utils')).mapMock(await o()));
vi.mock('@tpg-kit/widgets', async (o) => (await import('./editor.mocks.test-utils')).widgetsMock(await o()));
vi.mock('../../../ui/map/node_modules/maplibre-gl', async () => (await import('./editor.mocks.test-utils')).maplibreMock());

const unpin = pinDefaultLocale();
// The engine, as the dev server's plugin has it in a browser: no log of every re-run and no cost
// checks. What it finds arrives as diagnostics on console.warn. Then the page.
(await import('solid-js/attribution')).attribution.enable({ log: false, checks: false });
const { default: CsvEditor } = await import('./CsvEditor');
const { handToEditor } = await import('./handoff');
const { migrateLegacyFiles } = await import('@tpg-kit/browser/datasets');
const kit: Kit = { CsvEditor, handToEditor, Frame: portFrame };
const all = cases(kit);
const the = (id: string) => {
  const c = all.find((x) => x.id === id);
  if (!c) throw new Error(`no case "${id}"`);
  return c;
};

beforeAll(async () => {
  installTestSite([TRACKER]);
  vi.useFakeTimers({ toFake: ['Date'] });
  vi.setSystemTime(CLOCK);
  localStorage.clear();
  await migrateLegacyFiles();
});
afterAll(() => {
  vi.useRealTimers();
  vi.unstubAllGlobals();
  unpin();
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

beforeEach(async () => {
  await clearSaved();
  said = [];
  for (const level of ['warn', 'error'] as const)
    vi.spyOn(console, level).mockImplementation((...args: unknown[]) => void said.push(args.map(String).join(' ')));
});
afterEach(() => {
  vi.restoreAllMocks();
});

/** A case with one of its steps wrapped: `look` runs the step and looks before and after it. */
const around = (c: Case, name: string, look: (act: () => Promise<void>) => Promise<void>): Case => {
  if (!c.steps?.some((s) => s.name === name)) throw new Error(`"${c.id}" has no step "${name}"`);
  return { ...c, steps: c.steps.map((s) => (s.name === name ? { name, act: (log) => look(async () => void (await s.act(log))) } : s)) };
};

const COLUMNS = 'columns and roles edited, then another file’s rows added to the first';
const BROWSER = 'the points browser: filters, a search by name and by place, the order';

// Each test plays its whole case, the one that drew the diagnostic, and looks at the rows around one step.
describe('the Columns panel, with Solid’s attribution on', () => {
  /** A column's row, by the select that says what the column holds. */
  const rows = () => [...document.querySelectorAll('select[aria-label^="What "]')].map((select) => select.parentElement);

  it('draws no Solid diagnostic, and keeps its rows when a column is given a part: the same rows, and the focus stays on the select that was changed', async () => {
    let before: (Element | null)[] = [];
    let after: (Element | null)[] = [];
    let select: Element | null = null;
    let focused: Element | null = null;
    let focusedAfter: Element | null = null;
    let held = '';
    await play(
      around(the(COLUMNS), 'Notes as the name', async (act) => {
        before = rows();
        select = labelled('What Notes holds');
        (select as HTMLElement).focus();
        focused = document.activeElement;
        await act();
        after = rows();
        focusedAfter = document.activeElement;
        held = (labelled('What Notes holds') as unknown as HTMLSelectElement).value;
      }),
    );
    expect.soft(diagnostics()).toEqual([]);
    expect(before.length).toBeGreaterThanOrEqual(3);
    expect(after).toHaveLength(before.length);
    for (const [i, row] of before.entries()) expect(after[i], `column ${i + 1}`).toBe(row);
    expect(focused).toBe(select);
    expect(focusedAfter).toBe(select);
    // The change did land: the column is the name now.
    expect(held).toBe('name');
  });
});

describe('the points browser’s chips, with Solid’s attribution on', () => {
  /** The chips, by their words without the count. */
  const chips = () =>
    new Map(
      [...document.querySelectorAll('button.rounded-full')]
        .map((chip) => [(chip.firstChild?.textContent ?? '').trim(), chip] as const)
        .filter(([label]) => label !== ''),
    );

  it('draw no Solid diagnostic, and keep their buttons when the counts change: an extra copy removed leaves All, Unnamed and No location the buttons they were', async () => {
    let before = new Map<string, Element>();
    let after = new Map<string, Element>();
    let saidBefore = '';
    let saidAfter = '';
    await play(
      around(the(BROWSER), 'the extra copy removed', async (act) => {
        before = chips();
        saidBefore = before.get('All')?.textContent ?? '';
        await act();
        after = chips();
        saidAfter = after.get('All')?.textContent ?? '';
      }),
    );
    expect.soft(diagnostics()).toEqual([]);
    expect(before.has('Duplicates')).toBe(true);
    expect(after.has('Duplicates')).toBe(false);
    for (const label of ['All', 'Unnamed', 'No location']) {
      expect(before.has(label), label).toBe(true);
      expect(after.get(label), label).toBe(before.get(label));
    }
    // One point fewer: the chip says so, the button it was.
    expect(saidAfter).not.toBe(saidBefore);
  });
});
