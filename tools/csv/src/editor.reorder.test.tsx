// A point moved up or down the file changes which row every point is. The duplicates are found by
// row, so they are looked for again after a move: the Duplicates filter lists the two copies, and
// "Remove 1 extra copy" removes a copy. With the rows as they were before the move, the filter listed
// the point that had taken the copy's row, and the button removed that point.
import 'fake-indexeddb/auto';
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';
import { pinDefaultLocale } from '../../../packages/explorer/src/golden.test-utils';
import { play, type Step } from '../../../tooling/vitest/equiv.test-utils';
import { button, CLOCK, editorCase, grouped, type Kit, later, press, step } from './cases.test-utils';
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

// Rows 0 and 2 are the same place: "Spot P again" is the extra copy.
const POINTS = [
  { lat: 48.8584, lng: 2.2945, description: 'Spot P' },
  { lat: 51.5007, lng: -0.1246, description: 'Spot Q' },
  { lat: 48.8584, lng: 2.2945, description: 'Spot P again' },
  { lat: 64.1, lng: -21.9, description: 'Spot R' },
];

const stored: Step = step('stored', async () => {
  const ds = datasetFromPoints('Spots with a copy', POINTS);
  Object.assign(ds, { id: 'stored-copy', createdAt: CLOCK - 2, modifiedAt: CLOCK - 1 });
  const positions = { lat: Float64Array.from(POINTS, (p) => p.lat), lng: Float64Array.from(POINTS, (p) => p.lng) };
  expect(await saveDataset(ds, POINTS.length, positions)).toBe(true);
  localStorage.setItem('tpg_datasets_open', 'stored-copy');
});

const rows = () => [...document.querySelectorAll('[data-virtual-list] button')].map((b) => (b.textContent ?? '').replace(/\s+/g, ' ').trim());
const named = (name: string) => rows().filter((r) => r.includes(name)).length;
const row = (text: string) => {
  const all = [...document.querySelectorAll('[data-virtual-list] button')].filter((b) => (b.textContent ?? '').includes(text));
  if (all.length !== 1) throw new Error(`${all.length} rows with ${JSON.stringify(text)}`);
  return all[0] as HTMLElement;
};
/** Which of the four points the list shows, in the list's order. */
const listed = () =>
  rows()
    .map((r) => ['Spot P again', 'Spot P', 'Spot Q', 'Spot R'].find((n) => r.includes(n)))
    .filter((n): n is string => !!n);

describe('the duplicates after a point is moved in the file', () => {
  it('are the copies, not the points that took their rows: the filter lists them, and removing the extra removes a copy', async () => {
    await clearSaved();
    const seen: Record<string, string[]> = {};
    const see = (name: string): Step => step(name, () => void (seen[name] = listed()));
    // the dataset is stored before the case's own first step opens the page
    const c = editorCase(kit, 'a dataset with a copy, a point moved, the extra removed', { url: '/csv/editor', seed: 41 }, [
      later('a while'),
      see('as stored'),
      step('Spot Q picked', () => row('Spot Q').click()),
      // Alt+ArrowDown: Spot Q takes the copy's row, and the copy takes Spot Q's
      step('moved down', () => press('ArrowDown', { alt: true })),
      later('moved'),
      see('after the move'),
      step('the duplicates', () => button('Duplicates', { prefix: true }).click()),
      later('filtered'),
      see('the duplicates listed'),
      step('the extra removed', () => button('Remove 1 extra copy').click()),
      later('removed'),
      see('after removing'),
    ]);
    const run = grouped(await play({ ...c, steps: [stored, ...(c.steps ?? [])] }));
    expect(run.frames.length).toBeGreaterThan(0);
    expect(seen['as stored']).toEqual(['Spot P', 'Spot Q', 'Spot P again', 'Spot R']);
    expect(seen['after the move']).toEqual(['Spot P', 'Spot P again', 'Spot Q', 'Spot R']);
    // the two copies, and neither of the others
    expect(seen['the duplicates listed']).toEqual(['Spot P', 'Spot P again']);
    // one copy gone; Spot Q, which had taken the copy's old row, is still there
    expect(seen['after removing']).toHaveLength(3);
    expect(seen['after removing']).toContain('Spot Q');
    expect(seen['after removing']).toContain('Spot R');
    expect(seen['after removing'].filter((n) => n.startsWith('Spot P'))).toHaveLength(1);
    expect(named('Spot Q')).toBe(0); // the page is gone with the case: nothing is listed any more
  });
});
