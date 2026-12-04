// The CSV editor (`csv:editor`, D45) against its golden (D44, D60): every case in
// editor.cases.test-utils.tsx, played on the page, must record exactly what the golden holds
// (__fixtures__/editor-goldens.json): the same <body> after every step, the same calls into the site
// (the tracker, the places, WASM, the map), the same requests for the sheet (URL and init, byte for
// byte: on a Worker site siteFetch() is the global fetch), and the same saved state after every
// step: each IndexedDB record of the datasets store and each localStorage key, tpg_datasets_open and
// tpg_editor_files among them.
//
// Set up as when recorded: Date frozen at CLOCK, the default locale pinned, Math.random seeded per
// case, the site's modules the world's stand-ins and the probes (editor.mocks.test-utils.ts), the
// datasets stores real over fake-indexeddb (installed before they load), emptied before each case.
// Files from the old editor are copied over once per page load (@tpg-kit/browser's migrateLegacyFiles,
// one shared run): the runner runs it with nothing to copy before the cases, so every case opens on
// a page that already ran it, and the legacy case's copies are its own (the panel's).
import 'fake-indexeddb/auto';
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';
import { pinDefaultLocale } from '../../../packages/explorer/src/golden.test-utils';
import { firstDifference, fromGoldens, type Goldens, play, expectSource, goldenRecorder, recording, RUNS } from '../../../tooling/vitest/equiv.test-utils';
import goldenFile from './__fixtures__/editor-goldens.json';
import { CLOCK, grouped, type Kit } from './cases.test-utils';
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

const goldens = goldenFile as unknown as Goldens;
const unpin = pinDefaultLocale();
const { default: CsvEditor } = await import('./CsvEditor');
const { handToEditor } = await import('./handoff');
const { migrateLegacyFiles } = await import('@tpg-kit/browser/datasets');
const kit: Kit = { CsvEditor, handToEditor, Frame: portFrame };
const all = cases(kit);
const recorder = goldenRecorder(import.meta.url, './__fixtures__/editor-goldens.json', { ids: all.map((c) => c.id), format: RUNS });

beforeAll(async () => {
  installTestSite([TRACKER]);
  vi.useFakeTimers({ toFake: ['Date'] });
  vi.setSystemTime(CLOCK);
  localStorage.clear();
  expect(await migrateLegacyFiles()).toEqual({ files: 0, points: 0 });
});
afterAll(() => {
  vi.useRealTimers();
  vi.unstubAllGlobals();
  unpin();
});

const logOf = (id: string) => fromGoldens(goldens, id)!.log;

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

  it('hold no run of 17 digits or more (D24)', () => {
    expect(JSON.stringify(goldens)).not.toMatch(/\d{17}/);
  });
});

describe.skipIf(recording())('what the goldens hold', () => {
  it('read the sheet at its CSV export, with the recorded init', () => {
    const sheet = 'the sheet link: a dataset that follows the sheet, refreshed, unshared, unlinked';
    const asked = logOf(sheet).filter((l) => l.startsWith('fetch '));
    expect(asked.length).toBeGreaterThanOrEqual(4);
    for (const line of asked)
      expect(line).toBe('fetch https://docs.google.com/spreadsheets/d/mock-dataset-sheet/export?format=csv&gid=0 {"credentials":"omit","cache":"no-store"}');
  });

  it('saved datasets in IndexedDB and the open one under tpg_datasets_open', () => {
    const log = logOf('a CSV file and a pasted list imported, then the paste undone');
    expect(log.some((l) => /^saved: idb tpg_dataset:\w+ = /.test(l))).toBe(true);
    expect(log.some((l) => l.startsWith('saved: localStorage tpg_datasets_open = '))).toBe(true);
    expect(log.some((l) => /^saved: idb tpg_dataset:\w+ removed$/.test(l))).toBe(true);
  });

  it("left the old editor's files where they were, and recorded the copies", () => {
    const log = logOf('the old editor’s files: listed, copied, a copy deleted and copied again, more pasted in');
    // the seed, logged as the page opens, and never written again
    expect(log.filter((l) => l.startsWith('saved: localStorage tpg_editor_files'))).toHaveLength(1);
    expect(log.findIndex((l) => l.startsWith('saved: localStorage tpg_editor_files'))).toBeLessThan(
      log.findIndex((l) => l.startsWith('saved: localStorage tpg_datasets_legacy = ')),
    );
    expect(log.some((l) => l.startsWith('saved: localStorage tpg_datasets_legacy = '))).toBe(true);
  });

  it("titled the tab with the site's name", () => {
    expect(logOf('an empty editor: the welcome, then a player’s points picked')).toContain("document.title CSV Editor · Cellery's TPG Tools");
  });

  it('linked to the tracker’s Settings while the tracker was missing', () => {
    const frames = fromGoldens(goldens, 'the player link: no tracker yet, then player-a’s points kept in sync')!.frames;
    expect(frames.find((f) => f.step === 'tracker player…')!.dom).toContain('href="/tracker/settings"');
  });
});

describe('the page records what the golden holds', () => {
  for (const c of all)
    it(c.id, async () => {
      await clearSaved();
      const got = grouped(await play(c));
      if (recorder.record(c.id, got)) return;
      const want = fromGoldens(goldens, c.id);
      expect(want).toBeDefined();
      expect(firstDifference(want!, got)).toBeNull();
    });
});
