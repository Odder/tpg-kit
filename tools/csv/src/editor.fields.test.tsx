// The editor's fields, where the goldens can't look: which field has the focus, and what a field
// holds while someone is typing in it (a value is a property, not in the recorded DOM).
//
// - The page asks a field to take the focus (csv-editor/editor.ts, focusTarget): a new point's name,
//   the add-point bar on P, the name on E. The field often only comes to be in the same flush as the
//   request (the point's editor mounts with the selection, the bar with the columns closing).
// - A box that's being typed in keeps what was typed when something beside it changes (the point
//   editor's two boxes and the dataset's name keep a draft), and a refused coordinate goes back to the
//   saved one.
import 'fake-indexeddb/auto';
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';
import { flush } from 'solid-js';
import { pinDefaultLocale } from '../../../packages/explorer/src/golden.test-utils';
import { type Case, play, type Run, type Step } from '../../../tooling/vitest/equiv.test-utils';
import { button, CLOCK, editorCase, grouped, type Kit, labelled, later, press, step, type, typeAndLeave, typeThenKey } from './cases.test-utils';
import { installTestSite, portFrame, TRACKER } from './editor.site.test-utils';
import { clearSaved } from './editor.world.test-utils';
import { menuAction } from './probes.test-utils';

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
const { migrateLegacyFiles } = await import('@tpg-kit/browser/datasets');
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

const NAME = 'Point name';
const COORDS = 'Coordinates';
const ADD = 'Add a point from coordinates';
const input = (label: string) => labelled(label) as HTMLInputElement;
/** A step that logs which field has the focus (its label), after the step before it has settled. */
const focus = (name: string): Step => ({
  name,
  act: (log) => log(`${name}: ${document.activeElement?.getAttribute('aria-label') ?? document.activeElement?.tagName}`),
});
/** A step that logs what a field holds. */
const holds = (name: string, label: string): Step => ({ name, act: (log) => log(`${name}: ${JSON.stringify(input(label).value)}`) });
const playing = async (c: Case): Promise<Run> => {
  await clearSaved();
  return grouped(await play(c));
};
/** The lines the focus and holds steps logged, in order. */
const said = (run: Run) => run.log.filter((l) => /^[a-z][a-z ,']+: /.test(l) && !/^(map|saved|fetch|console\.warn|document\.title|location)/.test(l));
/** An empty dataset with one named point, its editor open. */
const onePoint: Step[] = [
  step('start empty', () => button('Start empty').click()),
  step('the name left as it is', () => typeThenKey(input('Dataset name'), 'Untitled dataset', 'Escape')),
  step('a coordinate typed', () => typeThenKey(input(ADD), '48.8584, 2.2945', 'Enter')),
];

describe('the focus the page asks for', () => {
  it("a point added from the bar: its name, in the editor that came with it; E brings it back; P goes to the bar, through the columns' closing too", async () => {
    const run = await playing(
      editorCase(kit, 'the focus', { url: '/csv/editor', seed: 35 }, [
        ...onePoint,
        focus('after the point was added'),
        step('named', () => typeAndLeave(input(NAME), 'Spot A')),
        step('elsewhere', () => (document.activeElement as HTMLElement | null)?.blur()),
        focus('after leaving the name'),
        step('E', () => press('e')),
        focus('after e'),
        step('elsewhere again', () => (document.activeElement as HTMLElement | null)?.blur()),
        step('P', () => press('p')),
        focus('after p'),
        step('elsewhere once more', () => (document.activeElement as HTMLElement | null)?.blur()),
        step('the columns', () => {
          labelled('More').click();
          flush();
          button('Columns…').click();
        }),
        step('P, the columns open', () => press('p')),
        focus('after p with the columns open'),
      ]),
    );
    expect(said(run)).toEqual([
      `after the point was added: ${NAME}`,
      'after leaving the name: BODY',
      `after e: ${NAME}`,
      `after p: ${ADD}`,
      `after p with the columns open: ${ADD}`,
    ]);
    // the columns closed for the bar
    expect(run.frames.find((f) => f.step === 'the columns')?.dom).not.toContain(`aria-label="${ADD}"`);
    expect(run.frames.find((f) => f.step === 'P, the columns open')?.dom).toContain(`aria-label="${ADD}"`);
  });
});

describe('a field being typed in', () => {
  it('keeps what was typed when something beside it changes, with no warning from Solid; a refused coordinate goes back to the saved one', async () => {
    const warn = vi.spyOn(console, 'warn');
    try {
      const run = await playing(
        editorCase(kit, 'half-typed fields', { url: '/csv/editor', seed: 36 }, [
          ...onePoint,
          holds('the coordinates as saved', COORDS),
          // refused: the box goes back, and its red edge is on a timer
          step('a bad coordinate', () => typeAndLeave(input(COORDS), 'nowhere')),
          holds('the coordinates after a refusal', COORDS),
          // typed into both boxes while that timer runs out (the red edge goes: the strip's template re-runs)
          step('half a name and half a coordinate', () => {
            type(input(NAME), 'Half a na');
            type(input(COORDS), '51.5');
          }),
          later('the red border gone'),
          holds('the name after the border went', NAME),
          holds('the coordinates after the border went', COORDS),
          // another point from the map (a change to the dataset, the selection moves on): the boxes start over
          step('the name finished', () => typeAndLeave(input(NAME), 'Half a name')),
          holds('the name once saved', NAME),
          step('the coordinates finished', () => typeAndLeave(input(COORDS), '51.5007, -0.1246')),
          holds('the coordinates once saved', COORDS),
        ]),
      );
      expect(said(run)).toEqual([
        'the coordinates as saved: "48.858400, 2.294500"',
        'the coordinates after a refusal: "48.858400, 2.294500"',
        'the name after the border went: "Half a na"',
        'the coordinates after the border went: "51.5"',
        'the name once saved: "Half a name"',
        'the coordinates once saved: "51.500700, -0.124600"',
      ]);
      expect(warn.mock.calls.map((c) => String(c[0])).filter((m) => /^\[[A-Z_]+\]/.test(m))).toEqual([]);
    } finally {
      warn.mockRestore();
    }
  });

  it("a half-typed name stays when the same point's position is saved anew: each box starts over only with what it shows", async () => {
    const run = await playing(
      editorCase(kit, 'a half-typed name, the point moved', { url: '/csv/editor', seed: 38 }, [
        ...onePoint,
        step('named', () => typeAndLeave(input(NAME), 'Spot A')),
        step('half another name', () => type(input(NAME), 'Spot A, by the riv')),
        // moved from the map's menu: the point's saved position changes, and the focus stays where it is
        step('moved from the map', () => menuAction('Move selected point here', { lat: 40.6892, lng: -74.0445 })),
        holds('the name after the move', NAME),
        holds('the coordinates after the move', COORDS),
        // then the name is finished, and saved as typed
        step('the name finished', () => typeAndLeave(input(NAME), 'Spot A, by the river')),
        holds('the name once saved', NAME),
      ]),
    );
    expect(said(run)).toEqual([
      'the name after the move: "Spot A, by the riv"',
      'the coordinates after the move: "40.689200, -74.044500"',
      'the name once saved: "Spot A, by the river"',
    ]);
    // the move was saved while the name was half typed, under the name as it was
    expect(run.log.some((l) => l.startsWith('saved: idb ') && l.includes('"cols":["Spot A","40.6892","-74.0445"]'))).toBe(true);
  });

  it("the dataset's name being typed stays through a change to the dataset, and is the name once entered", async () => {
    const run = await playing(
      editorCase(kit, 'a half-typed dataset name', { url: '/csv/editor', seed: 37 }, [
        step('start empty', () => button('Start empty').click()),
        step('the name left as it is', () => typeThenKey(input('Dataset name'), 'Untitled dataset', 'Escape')),
        step('a point from the map', () => menuAction('Add a point to', { lat: 48.8584, lng: 2.2945 })),
        step('rename', () => {
          labelled('More').click();
          flush();
          button('Rename').click();
        }),
        step('half a name', () => type(input('Dataset name'), 'My sp')),
        // the point taken back while the name is half typed: the dataset changes, the focus stays
        step('undo', () => press('z', { ctrl: true })),
        holds('the name after the undo', 'Dataset name'),
        step('entered', () => typeThenKey(input('Dataset name'), 'My spots', 'Enter')),
      ]),
    );
    expect(run.frames.find((f) => f.step === 'half a name')?.dom).toContain('"1 point · 3 columns · Saved"');
    expect(run.frames.find((f) => f.step === 'undo')?.dom).toContain('"0 points · 3 columns · Saved"');
    expect(said(run)).toEqual(['the name after the undo: "My sp"']);
    expect(run.frames.find((f) => f.step === 'entered')?.dom).toContain('"My spots"');
    expect(run.log.some((l) => l.startsWith('saved: idb ') && l.includes('"name":"My spots"'))).toBe(true);
  });
});
