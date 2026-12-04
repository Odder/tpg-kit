// The sheet link on a mock site (as the tracker's import): the editor reads the sheet through the
// site's fetch (siteFetch()), which on a mock site is the mock backend's network, and the mock answers
// the sheet the cases link (its MOCK_DATASET_SHEET, packages/client/src/mock/seed.ts) at Google's CSV
// export. Nothing reaches the global fetch. Up to the linked dataset, every frame is what the golden
// recorded on the global fetch (editor.equivalence.test.tsx plays the same case on the Worker site,
// where siteFetch() is the global fetch, and checks the request byte for byte).
import 'fake-indexeddb/auto';
import { MOCK_DATASET_SHEET } from '@tpg-kit/client/mock';
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';
import { pinDefaultLocale } from '../../../packages/explorer/src/golden.test-utils';
import { fromGoldens, type Goldens, play } from '../../../tooling/vitest/equiv.test-utils';
import { recording } from '../../../tooling/vitest/goldens.test-utils';
import goldenFile from './__fixtures__/editor-goldens.json';
import { CLOCK, grouped, type Kit } from './cases.test-utils';
import { cases } from './editor.cases.test-utils';
import { installTestSite, portFrame, TRACKER } from './editor.site.test-utils';
import { clearSaved, SHEET_CSV, SHEET_EXPORT, SHEET_TITLE, SHEET_URL } from './editor.world.test-utils';
// The shell's own handle on the mock backend (its control: the requests the network saw), which @tpg-kit/shell/api keeps to itself.
import { siteMockBackend } from '../../../ui/shell/src/api/site-api';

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
const SHEET = 'the sheet link: a dataset that follows the sheet, refreshed, unshared, unlinked';
/** The case up to the linked dataset and its first refresh. */
const UP_TO = ['open', 'google sheet…', 'not a sheet', 'the sheet', 'linked', 'refreshed, nothing new'];

beforeAll(async () => {
  installTestSite([TRACKER], { kind: 'mock' });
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

describe('on a mock site', () => {
  it("the cases' sheet is the mock's", () => {
    expect(MOCK_DATASET_SHEET).toMatchObject({ url: SHEET_URL, title: SHEET_TITLE, csv: SHEET_CSV });
  });

  it.skipIf(recording())("the sheet link reads the mock's sheet through the site's fetch, and the page is as recorded", async () => {
    const mock = await siteMockBackend()!;
    expect(mock).not.toBeNull();
    const whole = cases(kit).find((c) => c.id === SHEET)!;
    const steps = whole.steps!.filter((s) => UP_TO.includes(s.name));
    expect(steps.map((s) => s.name)).toEqual(UP_TO);
    await clearSaved();
    const got = grouped(await play({ ...whole, steps }));
    const want = fromGoldens(goldens, SHEET)!;
    // every frame up to there, as recorded
    expect(got.frames.slice(0, -1).map((f) => [f.step, f.dom])).toEqual(want.frames.slice(0, UP_TO.length + 1).map((f) => [f.step, f.dom]));
    expect(got.frames.find((f) => f.step === 'linked')!.dom).toContain('"Linked 4 rows from the sheet · left out 1 without a location"');
    // the global fetch never ran: the recorded log, less its requests, is the page's
    expect(got.log.filter((l) => l.startsWith('fetch '))).toEqual([]);
    const oldLog = want.log.slice(
      0,
      want.log.findIndex((l) => l.startsWith('window.open')),
    );
    expect(oldLog.filter((l) => l.startsWith('fetch '))).toHaveLength(2 + 2);
    // the mock's network answered both reads, at the sheet's CSV export (nothing else here asks Google)
    const asked = mock!.control.requests().filter((r) => r.url.startsWith('https://docs.google.com/'));
    expect(asked.map((r) => [r.url, r.route, r.outcome])).toEqual([
      [SHEET_EXPORT, 'sheets GET /spreadsheets/d/:id/export?gid', 200],
      [SHEET_EXPORT, 'sheets GET /spreadsheets/d/:id/export?gid', 200],
    ]);
  });
});
