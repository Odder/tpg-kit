// My CSV's sheet refresh on a mock site (as the editor's sheet link): a dataset that
// follows a Google Sheet is re-read as the page opens and on "Refresh from sheet", through the site's
// fetch (siteFetch()), which on a mock site is the mock backend's network, and the mock answers the
// sheet the cases link (its MOCK_DATASET_SHEET) at Google's CSV export. Nothing reaches the global
// fetch. community.equivalence.test.tsx plays the same page on the Worker site, where siteFetch() is the
// global fetch, and checks the request byte for byte against the golden.
//
// The case's world uses the mock site's own backend (its control), so the session the stand-ins hand
// out is one the site's client, the mock's, accepts.
import 'fake-indexeddb/auto';
import { MOCK_DATASET_SHEET } from '@tpg-kit/client/mock';
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';
import { pinDefaultLocale } from '../../../packages/explorer/src/golden.test-utils';
import { play } from '../../../tooling/vitest/equiv.test-utils';
// The shell's own handle on the mock backend (its control: the requests the network saw), which @tpg-kit/shell/api keeps to itself.
import { siteMockBackend } from '../../../ui/shell/src/api/site-api';
import { button, grouped, step } from './cases.test-utils';
import { type CommunityKit, communityCase } from './community.cases.test-utils';
import { COMMUNITY_CLOCK, CONTACT, DAY } from './community.install.test-utils';
import { installTestSite, TRACKER } from './editor.site.test-utils';
import { clearSaved, SHEET_EXPORT, SHEET_TITLE, SHEET_URL } from './editor.world.test-utils';

vi.mock('../../../ui/shell/src/auth/community-auth', async (o) => (await import('./community.mocks.test-utils')).authMock(await o()));
vi.mock('@tpg-kit/shell/aliases', async () => (await import('./community.mocks.test-utils')).aliasesMock());
vi.mock('@tpg-kit/shell/tracker', async () => (await import('./editor.mocks.test-utils')).trackerMock());
vi.mock('@tpg-kit/shell/sources', async (o) => (await import('./community.mocks.test-utils')).sourcesMock(await o()));
vi.mock('@tpg-kit/import', async (o) => (await import('./community.mocks.test-utils')).importMock(await o()));
vi.mock('@tpg-kit/widgets', async (o) => (await import('./community.mocks.test-utils')).widgetsMock(await o()));

const unpin = pinDefaultLocale();
const { default: MyCsv } = await import('./MyCsv');
const { default: CommunityLibrary } = await import('./CommunityLibrary');
const { default: CommunityCsvDetail } = await import('./CommunityCsvDetail');
const { takeEditorHandoff } = await import('./handoff');
const { RequireAuth } = await import('@tpg-kit/shell');
const { migrateLegacyFiles } = await import('@tpg-kit/browser/datasets');
const kit: CommunityKit = { MyCsv, CommunityLibrary, CommunityCsvDetail, RequireAuth, takeEditorHandoff };

beforeAll(async () => {
  installTestSite([TRACKER], { kind: 'mock' }, { contact: CONTACT });
  vi.useFakeTimers({ toFake: ['Date'] });
  vi.setSystemTime(COMMUNITY_CLOCK);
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
    expect(MOCK_DATASET_SHEET).toMatchObject({ url: SHEET_URL, title: SHEET_TITLE });
  });

  it("My CSV re-reads a sheet's dataset through the site's fetch: the mock's network answers, the global fetch never runs", async () => {
    const mock = await siteMockBackend();
    expect(mock).not.toBeNull();
    const before = mock!.control.requests().length;
    const c = communityCase(
      kit,
      'My CSV following a sheet, on a mock site',
      {
        url: '/csv/mine',
        seed: 49,
        signedIn: 'host',
        control: mock!.control,
        datasets: [{ id: 'sheet-1', name: SHEET_TITLE, points: [], sheet: true }],
        storage: { tpg_community_link: JSON.stringify({ datasetId: 'sheet-1', lastSyncedModTime: COMMUNITY_CLOCK - DAY }) },
      },
      [step('Refresh from sheet', () => button('Refresh from sheet').click())],
    );
    await clearSaved();
    const got = grouped(await play(c));
    const text = (s: string) => got.frames.find((f) => f.step === s)!.dom;
    // read as the page opened: the dataset changed (its rows came in), and it follows the sheet
    expect(text('open')).toContain('"Your sheet changed — publishing the new rows…"');
    expect(text('open')).toContain('"That dataset follows a Google Sheet"');
    expect(text('Refresh from sheet')).toContain('"Already up to date with the sheet."');
    // the global fetch never ran (the world logs every call to it)
    expect(got.log.filter((l) => l.startsWith('fetch '))).toEqual([]);
    // the mock's network answered both reads, at the sheet's CSV export
    const asked = mock!.control
      .requests()
      .slice(before)
      .filter((r) => r.url.startsWith('https://docs.google.com/'));
    expect(asked.map((r) => [r.url, r.route, r.outcome])).toEqual([
      [SHEET_EXPORT, 'sheets GET /spreadsheets/d/:id/export?gid', 200],
      [SHEET_EXPORT, 'sheets GET /spreadsheets/d/:id/export?gid', 200],
    ]);
    // the dataset holds the sheet's four located rows
    expect(got.log.find((l) => l.startsWith('saved: localStorage tpg_datasets_index = '))).toContain('"placed":4');
  });
});
