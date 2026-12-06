// The editor and what's already saved. Datasets live in this browser (IndexedDB, with their index and
// the one that's open in localStorage), and the editor reads them as it opens and saves what's edited.
// Opening it must write nothing: not the datasets it finds, not the one it opens, not the index. The
// first write is the first edit's, to the dataset that was edited, with every row it had. Leaving
// writes nothing either, when nothing waits to be saved.
//
// The cases store datasets as the editor saves them, before the page opens, then log every IndexedDB
// record and localStorage key that changes after each step (the cases' `saved:` lines).
import 'fake-indexeddb/auto';
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';
import { pinDefaultLocale } from '../../../packages/explorer/src/golden.test-utils';
import { type Case, play, type Run, type Step } from '../../../tooling/vitest/equiv.test-utils';
import { CLOCK, editorCase, grouped, type Kit, labelled, later, leave, step, typeAndLeave } from './cases.test-utils';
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
const { default: CsvEditor } = await import('./CsvEditor');
const { handToEditor } = await import('./handoff');
const { datasetFromPoints, migrateLegacyFiles, saveDataset } = await import('@tpg-kit/browser/datasets');
const kit: Kit = { CsvEditor, handToEditor, Frame: portFrame };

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

const DAY = 86_400_000;
const FIRST = {
  id: 'stored-1',
  name: 'First spots',
  points: [
    { lat: 48.8584, lng: 2.2945, description: 'Spot A' },
    { lat: 51.5007, lng: -0.1246, description: 'Spot B' },
  ],
};
const SECOND = {
  id: 'stored-2',
  name: 'Second spots',
  points: [
    { lat: 47.1, lng: 8.2, description: 'Spot K' },
    { lat: -20.5, lng: 57.5, description: 'Spot L' },
    { lat: 64.1, lng: -21.9, description: 'Spot M' },
  ],
};

/** Datasets saved as the editor saves them, edited a day ago; `open` is the one it last had open. */
const stored = (open?: string): Step =>
  step('stored', async () => {
    for (const d of [FIRST, SECOND]) {
      const ds = datasetFromPoints(d.name, d.points);
      Object.assign(ds, { id: d.id, createdAt: CLOCK - 2 * DAY, modifiedAt: CLOCK - DAY });
      const positions = { lat: Float64Array.from(d.points, (p) => p.lat), lng: Float64Array.from(d.points, (p) => p.lng) };
      expect(await saveDataset(ds, d.points.length, positions)).toBe(true);
    }
    if (open) localStorage.setItem('tpg_datasets_open', open);
  });
/** A line in the log between two steps. */
const mark = (name: string): Step => ({ name, act: (log) => log(`--- ${name}`) });
/** The case with the datasets stored before its "open". */
const over = (c: Case, open?: string): Case => ({ ...c, steps: [stored(open), mark('stored'), ...(c.steps ?? [])] });
const playing = async (c: Case): Promise<Run> => {
  await clearSaved();
  return grouped(await play(c));
};
/** The `saved:` lines logged between two marks. */
const savedBetween = (run: Run, from: string, to: string): string[] => {
  const a = run.log.indexOf(`--- ${from}`);
  const b = run.log.indexOf(`--- ${to}`);
  expect(a).toBeGreaterThanOrEqual(0);
  expect(b).toBeGreaterThan(a);
  return run.log.slice(a + 1, b).filter((l) => l.startsWith('saved: '));
};
const dom = (run: Run, name: string) => run.frames.find((f) => f.step === name)?.dom ?? '';
const row = (text: string) => {
  const all = [...document.querySelectorAll('[data-virtual-list] button')].filter((b) => (b.textContent ?? '').includes(text));
  if (all.length !== 1) throw new Error(`${all.length} rows with ${JSON.stringify(text)}`);
  return all[0] as HTMLElement;
};

describe('the editor over stored datasets', () => {
  it('opens the one it last had open and writes nothing; the first edit saves that dataset, whole; leaving writes nothing more', async () => {
    const run = await playing(
      over(
        editorCase(kit, 'stored datasets, the second one open', { url: '/csv/editor', seed: 31 }, [
          later('a while'),
          mark('opened'),
          step('a point', () => row('Spot L').click()),
          step('renamed', () => typeAndLeave(labelled('Point name') as HTMLInputElement, 'Spot L, renamed')),
          later('saved'),
          mark('edited'),
          leave(),
          later('gone'),
          mark('left'),
        ]),
        SECOND.id,
      ),
    );
    // both were stored, and the editor shows the one it had open, with its rows
    const before = run.log.slice(0, run.log.indexOf('--- stored')).filter((l) => l.startsWith('saved: idb '));
    expect(before.map((l) => l.split(' = ')[0])).toEqual([`saved: idb tpg_dataset:${FIRST.id}`, `saved: idb tpg_dataset:${SECOND.id}`]);
    expect(dom(run, 'a while')).toContain('"Second spots"');
    for (const name of ['Spot K', 'Spot L', 'Spot M']) expect(dom(run, 'a while')).toContain(`"${name}"`);
    expect(dom(run, 'a while')).toContain('"3 points · 3 columns · Saved"');

    // opening it, and every timer it held: nothing written
    expect(savedBetween(run, 'stored', 'opened')).toEqual([]);

    // the edit: that dataset's record, with the new name and every other cell as it was, and the index
    const edited = savedBetween(run, 'opened', 'edited');
    expect(edited.map((l) => l.split(' = ')[0])).toEqual([`saved: idb tpg_dataset:${SECOND.id}`, 'saved: localStorage tpg_datasets_index']);
    const was = JSON.parse(before[1].split(' = ')[1]);
    const is = JSON.parse(edited[0].split(' = ')[1]);
    expect(is.rows).toBe(3);
    expect(is.cols[0]).toBe(was.cols[0].replace('Spot L', 'Spot L, renamed'));
    expect({ ...is, cols: [was.cols[0], ...is.cols.slice(1)], modifiedAt: was.modifiedAt }).toEqual(was);

    // leaving: nothing waits, nothing is written
    expect(savedBetween(run, 'edited', 'left')).toEqual([]);
  });

  it('with no dataset remembered: opens the one the index lists first, and writes only which one is open', async () => {
    const run = await playing(over(editorCase(kit, 'stored datasets, none remembered', { url: '/csv/editor', seed: 32 }, [later('a while'), mark('opened')])));
    const index = run.log.filter((l) => l.startsWith('saved: localStorage tpg_datasets_index = ')).at(-1);
    const first = (JSON.parse(index?.split(' = ')[1] ?? '[]') as { id: string; name: string; rows: number }[])[0];
    expect([FIRST.id, SECOND.id]).toContain(first.id);
    expect(dom(run, 'a while')).toContain(`"${first.name}"`);
    expect(dom(run, 'a while')).toContain(`"${first.rows} points · 3 columns · Saved"`);
    expect(savedBetween(run, 'stored', 'opened')).toEqual([`saved: localStorage tpg_datasets_open = ${first.id}`]);
  });

  it('at ?dataset=<id>: opens that one, and the stored datasets stay as they were', async () => {
    const run = await playing(
      over(
        editorCase(kit, 'stored datasets, one named in the address', { url: `/csv/editor?dataset=${FIRST.id}`, seed: 33 }, [later('a while'), mark('opened')]),
        SECOND.id,
      ),
    );
    expect(dom(run, 'a while')).toContain('"First spots"');
    expect(savedBetween(run, 'stored', 'opened')).toEqual([`saved: localStorage tpg_datasets_open = ${FIRST.id}`]);
  });
});
