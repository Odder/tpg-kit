// A community CSV's contact line on a site without a contact (D61): the page reads the site's contact
// (SiteConfig.contact), and without one it doesn't show the line. The public page's case, played on a
// site with no contact, records what the golden holds (played with the test site's contact), less that
// line: every frame, every request, every saved key. community.equivalence.test.tsx plays it with one.
import 'fake-indexeddb/auto';
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';
import { pinDefaultLocale } from '../../../packages/explorer/src/golden.test-utils';
import { fromGoldens, type Goldens, play } from '../../../tooling/vitest/equiv.test-utils';
import { recording } from '../../../tooling/vitest/goldens.test-utils';
import goldenFile from './__fixtures__/community-goldens.json';
import { grouped } from './cases.test-utils';
import { type CommunityKit, cases } from './community.cases.test-utils';
import { COMMUNITY_CLOCK } from './community.install.test-utils';
import { installTestSite, TRACKER } from './editor.site.test-utils';
import { clearSaved } from './editor.world.test-utils';

vi.mock('../../../ui/shell/src/auth/community-auth', async (o) => (await import('./community.mocks.test-utils')).authMock(await o()));
vi.mock('@tpg-kit/shell/aliases', async () => (await import('./community.mocks.test-utils')).aliasesMock());
vi.mock('@tpg-kit/shell/tracker', async () => (await import('./editor.mocks.test-utils')).trackerMock());
vi.mock('@tpg-kit/shell/sources', async (o) => (await import('./community.mocks.test-utils')).sourcesMock(await o()));
vi.mock('@tpg-kit/import', async (o) => (await import('./community.mocks.test-utils')).importMock(await o()));
vi.mock('@tpg-kit/widgets', async (o) => (await import('./community.mocks.test-utils')).widgetsMock(await o()));

const goldens = goldenFile as unknown as Goldens;
const unpin = pinDefaultLocale();
const { default: MyCsv } = await import('./MyCsv');
const { default: CommunityLibrary } = await import('./CommunityLibrary');
const { default: CommunityCsvDetail } = await import('./CommunityCsvDetail');
const { takeEditorHandoff } = await import('./handoff');
const { RequireAuth, installedSite } = await import('@tpg-kit/shell');
const { migrateLegacyFiles } = await import('@tpg-kit/browser/datasets');
const kit: CommunityKit = { MyCsv, CommunityLibrary, CommunityCsvDetail, RequireAuth, takeEditorHandoff };
const PUBLIC = 'player-a’s public CSV signed out: its page, map, places, download and contact; then back to the library';

beforeAll(async () => {
  installTestSite([TRACKER]);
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

/** A frame less the contact's block: its <div> and everything indented under it. */
const withoutContact = (dom: string) =>
  dom.replace(/\n( +)<div class="p-3 rounded-lg border border-white\/5 bg-bg-secondary\/50 text-xs text-text-muted">\n(?:\1 +.*\n)*/g, '\n');

describe('on a site without a contact', () => {
  it('the site has none', () => {
    expect(installedSite().contact).toBeUndefined();
  });

  it.skipIf(recording())("a CSV's page leaves the line out, and is as recorded otherwise", async () => {
    const want = fromGoldens(goldens, PUBLIC)!;
    expect(want.frames.find((f) => f.step === 'open')!.dom).toContain('"See a problem with this CSV? Hit up "');
    await clearSaved();
    const got = grouped(await play(cases(kit).find((c) => c.id === PUBLIC)!));
    expect(got.frames.map((f) => f.dom).join('\n')).not.toContain('See a problem');
    expect(got.frames.map((f) => [f.step, f.dom])).toEqual(want.frames.map((f) => [f.step, withoutContact(f.dom)]));
    expect(got.log).toEqual(want.log);
    expect(got.storage).toEqual(want.storage);
  });
});
