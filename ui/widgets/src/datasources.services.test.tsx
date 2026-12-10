// The data-source widgets' seams to the services (D45), which the equivalence goldens can't isolate
// (there the services' storage IS localStorage, as the shell passes it):
// - the stored format: DataSourcePicker keeps its selection under `tpg_selection_<key>`, in the JSON
//   browsers already hold, each kind written out below as a literal. The goldens hold exactly these,
//   and the picker writes, reads and removes them in
//   `services.storage`, never in localStorage itself;
// - which widgets need a provider: the picker, UserSearch and the notice do; PolygonFilter doesn't,
//   and reads only the filter it's given (it was a store: one per page);
// - the entry's exports.
import { mounting } from './throws.test-utils';
import { routed } from './router.test-utils';
import { render } from '@solidjs/web';
import { flush } from 'solid-js';
import { afterEach, describe, expect, it } from 'vitest';
import { recording } from '../../../tooling/vitest/goldens.test-utils';
import goldenFile from './__fixtures__/datasources-goldens.json';
import type { Goldens } from './equiv.test-utils';
import { DataSourcePicker, PolygonFilter, type PolygonFilterWidgetState, ServicesProvider, TrackerPausedNotice, UserSearch } from './index';
import { createMockServices } from './mock';
import type { Services } from './services';

const goldens = goldenFile as unknown as Goldens;

afterEach(() => {
  document.body.innerHTML = '';
  localStorage.clear();
});

const settle = (ms = 30) => new Promise<void>((r) => setTimeout(r, ms));
const mount = (view: () => unknown) => {
  const root = document.createElement('div');
  document.body.append(root);
  // biome-ignore lint/suspicious/noExplicitAny: a test view returns whatever JSX it builds.
  return render(view as any, root);
};
const NO_PROVIDER = /<ServicesProvider> provides them; .* has no provider above this read/;
const row = (name: string) =>
  [...document.querySelectorAll('.z-\\[9999\\] button')].find((b) => b.querySelector('span.text-sm')?.textContent === name) as HTMLElement | undefined;
// By its property, not an attribute selector: jsdom 29's selector engine finds nothing for this value.
const field = () => [...document.querySelectorAll('input')].find((input) => input.placeholder === 'Search players, community & files…') ?? null;

/** The selection each kind of source leaves, as the picker stores it (its JSON, in this key order). */
const SELECTIONS = {
  user: '{"mode":"user","discordId":"tracker:player-a","userName":"player-a"}',
  community: '{"mode":"community","communityId":"100000000000000001","communityName":"Player A"}',
  editor: '{"mode":"csv","csvSourceType":"editor","editorFileId":"dataset-2","filename":"Harbours"}',
  /** A file restored by an old editor id keeps that id, with the dataset's current name. */
  editorOldId: '{"mode":"csv","csvSourceType":"editor","editorFileId":"legacy-7","filename":"European landmarks"}',
  upload: '{"mode":"csv","csvSourceType":"upload","filename":"mine.csv"}',
  largeUpload: '{"mode":"csv","csvSourceType":"upload","filename":"huge.csv"}',
};

describe('the stored selection: tpg_selection_<key>, in the JSON browsers already hold', () => {
  it.skipIf(recording())('is what the goldens recorded', () => {
    const stored = (id: string, key: string) => goldens.cases[id]?.storage[`tpg_selection_${key}`];
    expect(stored('DataSourcePicker loads: a player, kept and remembered', 'a')).toBe(SELECTIONS.user);
    expect(stored('DataSourcePicker loads: a community CSV, kept and remembered', 'a')).toBe(SELECTIONS.community);
    expect(stored('DataSourcePicker loads: a CSV-page file, linked', 'a')).toBe(SELECTIONS.editor);
    expect(stored('DataSourcePicker restores: a CSV-page file by its old id, kept as it was saved', 'r')).toBe(SELECTIONS.editorOldId);
    expect(stored('DataSourcePicker upload: a small file, kept for the next visit', 'up')).toBe(SELECTIONS.upload);
    expect(stored('DataSourcePicker upload: a large file, streamed, not kept, not merged', 'up')).toBe(SELECTIONS.largeUpload);
    // and cleared: gone
    expect(goldens.cases['DataSourcePicker chip: cleared']?.storage).toEqual({});
  });

  /** The picker over the mock's in-memory storage (its default): localStorage must stay empty. */
  function picker(services: Services, loaded: string[] = []) {
    return mount(() =>
      routed(() => (
        <ServicesProvider services={services}>
          <DataSourcePicker
            storageKey="k"
            onDataLoaded={(points: unknown[], source: string, name: string) => loaded.push(`${source} ${name} ${points.length}`)}
          />
        </ServicesProvider>
      )),
    );
  }
  const pick = async (name: string) => {
    field()!.focus();
    await settle();
    row(name)!.click();
    await settle();
  };

  it('is written to services.storage, in each kind', async () => {
    const { services, control } = createMockServices();
    const dispose = picker(services);
    await settle();
    for (const [name, want] of [
      ['player-a', SELECTIONS.user],
      ['Player A', SELECTIONS.community],
      ['Harbours', SELECTIONS.editor],
    ] as const) {
      // the chip hides the field: clear the last pick first (that removes the key, below)
      document.querySelector<HTMLElement>('button[aria-label="Clear dataset"]')?.click();
      await settle();
      await pick(name);
      expect(control.storage().tpg_selection_k, name).toBe(want);
    }
    const input = document.querySelector('input[type="file"]') as HTMLInputElement;
    for (const [file, size, want] of [
      ['mine.csv', 40, SELECTIONS.upload],
      ['huge.csv', 25 * 1024 * 1024, SELECTIONS.largeUpload],
    ] as const) {
      const text = 'lat,lng\n48.8584,2.2945\n41.8902,12.4922\n';
      Object.defineProperty(input, 'files', {
        configurable: true,
        value: [{ name: file, size, text: async () => text, stream: () => new Response(text).body }],
      });
      input.dispatchEvent(new Event('change'));
      await settle();
      expect(control.storage().tpg_selection_k, file).toBe(want);
    }
    expect(localStorage.length).toBe(0);
    dispose();
  });

  it('is read from services.storage, not localStorage, under its key', async () => {
    const { services } = createMockServices({ storage: { tpg_selection_k: SELECTIONS.editor } });
    localStorage.setItem('tpg_selection_k', SELECTIONS.user);
    const loaded: string[] = [];
    const dispose = picker(services, loaded);
    await settle();
    expect(loaded).toEqual(['csv Harbours 2']);
    dispose();
    // another key isn't read
    const other = createMockServices({ storage: { tpg_selection_other: SELECTIONS.user } });
    const none: string[] = [];
    const d2 = picker(other.services, none);
    await settle();
    expect(none).toEqual([]);
    d2();
  });

  it('restoring an old editor id writes the old id back; clearing removes the key from services.storage', async () => {
    const { services, control } = createMockServices({
      storage: { tpg_selection_k: '{"mode":"csv","csvSourceType":"editor","editorFileId":"legacy-7","filename":"Old landmarks"}' },
      legacyIds: { 'legacy-7': 'dataset-1' },
    });
    const loaded: string[] = [];
    const dispose = picker(services, loaded);
    await settle();
    expect(loaded).toEqual(['csv European landmarks 3']);
    expect(control.storage().tpg_selection_k).toBe(SELECTIONS.editorOldId);
    document.querySelector<HTMLElement>('button[aria-label="Clear dataset"]')!.click();
    expect(control.storage()).not.toHaveProperty('tpg_selection_k');
    expect(loaded.at(-1)).toBe('csv  0');
    expect(localStorage.length).toBe(0);
    dispose();
  });
});

/** A page's polygon filter, plain values: what PolygonFilter reads of it. */
function filter(fileName: string | null, polygons: number): PolygonFilterWidgetState & { calls: string[] } {
  const calls: string[] = [];
  const data = fileName
    ? {
        type: 'FeatureCollection' as const,
        features: Array.from({ length: polygons }, () => ({
          type: 'Feature' as const,
          properties: {},
          geometry: { type: 'Point' as const, coordinates: [0, 0] },
        })),
      }
    : null;
  return {
    calls,
    polygonFilterData: () => data,
    polygonFilterFileName: () => fileName,
    polygonFilterVisible: () => true,
    setPolygonFilterVisible: () => calls.push('visible'),
    polygonFilterLoading: () => false,
    polygonFilterActive: () => !!fileName,
    polygonFilterMode: () => 'inside',
    setPolygonFilterMode: (m) => calls.push(`mode ${m}`),
    promptPolygonFilterUpload: () => calls.push('upload'),
    clearPolygonFilter: () => calls.push('clear'),
    loadPolygonFilterFromMyMaps: async (url) => void calls.push(`my maps ${url}`),
  };
}

describe('what needs the services', () => {
  it('the picker, UserSearch and the notice throw without a provider', () => {
    expect(mounting(() => routed(() => <DataSourcePicker onDataLoaded={() => {}} />))).toThrow(NO_PROVIDER);
    expect(mounting(() => routed(() => <UserSearch onSelect={() => {}} />))).toThrow(NO_PROVIDER);
    expect(mounting(() => <TrackerPausedNotice />)).toThrow(NO_PROVIDER);
  });

  it('PolygonFilter needs none, and reads only the filter it is given', () => {
    const a = filter('a.geojson', 2);
    const b = filter(null, 0);
    const dispose = mount(() => (
      <>
        <PolygonFilter filter={a} />
        <PolygonFilter filter={b} />
      </>
    ));
    const [rowA, rowB] = [...document.querySelectorAll('div.rounded-lg > button')] as HTMLElement[];
    expect(rowA.textContent).toContain('inside 2 polygons');
    expect(rowB.textContent).toContain('off');
    rowA.click();
    flush(); // the row opens at the flush, and its buttons are in it
    [...document.querySelectorAll('button')].find((e) => e.textContent === 'Keep outside')!.click();
    [...document.querySelectorAll('button')].find((e) => e.textContent === 'Clear')!.click();
    expect(a.calls).toEqual(['mode outside', 'clear']);
    expect(b.calls).toEqual([]);
    dispose();
  });
});

describe('the entry', () => {
  it('@tpg-kit/widgets exports the data-source widgets', async () => {
    const widgets = await import('./index');
    for (const name of ['DataSourcePicker', 'UserSearch', 'TrackerPausedNotice', 'PolygonFilter'])
      expect(typeof (widgets as Record<string, unknown>)[name], name).toBe('function');
  });
});
