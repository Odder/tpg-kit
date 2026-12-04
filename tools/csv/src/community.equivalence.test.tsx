// My CSV, the community library and a community CSV's page against their golden (D44, D60): every case
// in community.cases.test-utils.tsx, played on the pages, must record exactly what the golden holds
// (__fixtures__/community-goldens.json): the same <body> after every step, the same requests to the
// community Worker (URL and init, byte for byte, through siteApi()), the same sign-in calls and the
// same saved state (each IndexedDB record and localStorage key, tpg_community_link among them).
//
// Set up as when recorded: Date frozen at the mock's epoch, the default locale pinned, Math.random
// seeded per case, the sign-in, the alias map, the tracker and the places the world's stand-ins and
// the widgets the probes (community.mocks.test-utils.ts), the datasets stores real over
// fake-indexeddb, emptied before each case, on a Worker site with a contact (D61). Files from the old
// editor are copied over once per page load: the runner runs that copy, with nothing to copy, first.
import 'fake-indexeddb/auto';
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';
import { pinDefaultLocale } from '../../../packages/explorer/src/golden.test-utils';
import { firstDifference, fromGoldens, type Goldens, play, expectSource, goldenRecorder, recording, RUNS } from '../../../tooling/vitest/equiv.test-utils';
import goldenFile from './__fixtures__/community-goldens.json';
import { grouped } from './cases.test-utils';
import { type CommunityKit, cases, ID } from './community.cases.test-utils';
import { COMMUNITY_CLOCK, CONTACT } from './community.install.test-utils';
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
const { RequireAuth } = await import('@tpg-kit/shell');
const { migrateLegacyFiles } = await import('@tpg-kit/browser/datasets');
const kit: CommunityKit = { MyCsv, CommunityLibrary, CommunityCsvDetail, RequireAuth, takeEditorHandoff };
const all = cases(kit);
const recorder = goldenRecorder(import.meta.url, './__fixtures__/community-goldens.json', { ids: all.map((c) => c.id), format: RUNS });

beforeAll(async () => {
  installTestSite([TRACKER], undefined, { contact: CONTACT });
  vi.useFakeTimers({ toFake: ['Date'] });
  vi.setSystemTime(COMMUNITY_CLOCK);
  localStorage.clear();
  expect(await migrateLegacyFiles()).toEqual({ files: 0, points: 0 });
});
afterAll(() => {
  vi.useRealTimers();
  vi.unstubAllGlobals();
  unpin();
});

const run = (id: string) => fromGoldens(goldens, id)!;
const PUBLIC = 'player-a’s public CSV signed out: its page, map, places, download and contact; then back to the library';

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

  it('hold no run of 17 digits or more (D24): the cast’s ids are in groups of six', () => {
    const text = JSON.stringify(goldens);
    expect(text).not.toMatch(/\d{17}/);
    expect(text).toContain(ID.a.match(/\d{1,6}/g)!.join(' '));
  });

  it("show the site's contact, not a person (D24, D61)", () => {
    const frame = run(PUBLIC).frames.find((f) => f.step === 'open')!.dom;
    // the serialised block: the text, the span with the contact, the full stop (and nothing after the span)
    expect(frame).toMatch(
      new RegExp(`\\n( +)"See a problem with this CSV\\? Hit up "\\n\\1<span class="text-accent-green font-mono">\\n\\1  "${CONTACT}"\\n\\1"\\."\\n`),
    );
    expect(frame).not.toContain('on Discord."');
  });
});

describe.skipIf(recording())('what the goldens hold', () => {
  it('asked the Worker with the session’s token for the user’s own CSV, and anonymously for a public page', () => {
    const own = run('My CSV published from a file: the card, its map and preview, sharing, the server; then into the editor').log;
    expect(own.filter((l) => l.startsWith('fetch '))).toEqual([
      expect.stringMatching(
        new RegExp(
          `^fetch https://api\\.example\\.invalid/csvs/${ID.a.match(/\d{1,6}/g)!.join(' ')}/meta \\{"credentials":"omit","headers":\\{"Authorization":"Bearer `,
        ),
      ),
      expect.stringMatching(
        new RegExp(
          `^fetch https://api\\.example\\.invalid/csvs/${ID.a.match(/\d{1,6}/g)!.join(' ')} \\{"credentials":"omit","headers":\\{"Authorization":"Bearer `,
        ),
      ),
    ]);
    const anonymous = run(PUBLIC).log.filter((l) => l.startsWith('fetch '));
    expect(anonymous.length).toBeGreaterThan(0);
    for (const l of anonymous) expect(l).toContain('"headers":{}');
  });

  it('published through PUT /csvs/me, and kept the live link under tpg_community_link', () => {
    const log = run('My CSV publishes the dataset the editor sent back; an edit there is published after the pause').log;
    expect(log.filter((l) => l.startsWith('fetch https://api.example.invalid/csvs/me {"method":"PUT"'))).toHaveLength(2);
    expect(log.some((l) => l.startsWith('saved: localStorage tpg_community_link = {"datasetId":"spots-1"'))).toBe(true);
  });

  it('renewed a refused token on a save and on a delete, tried once more, and signed out when the session was revoked', () => {
    const saves = run('My CSV saves after the token ran out (renewed), then after the session was revoked').log;
    // three saves: two renewed and sent again, the third refused for good
    expect(saves.filter((l) => l.startsWith('fetch https://api.example.invalid/csvs/me {"method":"PATCH"'))).toHaveLength(5);
    expect(saves.filter((l) => l === 'auth: refreshAccessToken')).toHaveLength(3);
    expect(saves.filter((l) => l.startsWith('auth: refreshed: '))).toEqual([
      'auth: refreshed: true',
      'auth: refreshed: true',
      'auth: refreshed: false, signed out',
    ]);
    const deleted = run('My CSV deleted after the token ran out (renewed): the live link goes with it; then a Google Sheet to link').log;
    expect(deleted.filter((l) => l.startsWith('fetch https://api.example.invalid/csvs/me {"method":"DELETE"'))).toHaveLength(2);
    expect(deleted).toContain('auth: refreshed: true');
    expect(deleted).toContain('saved: localStorage tpg_community_link removed');
  });

  it('renewed a refused token on a publish and on a wipe, and kept the live link when a delete met a revoked session', () => {
    const published = run('My CSV publishes after the token ran out (renewed)').log;
    expect(published.filter((l) => l.startsWith('fetch https://api.example.invalid/csvs/me {"method":"PUT"'))).toHaveLength(2);
    expect(published.filter((l) => l.startsWith('auth: refreshed: '))).toEqual(['auth: refreshed: true']);
    expect(published.some((l) => l.startsWith('saved: localStorage tpg_community_link = {"datasetId":"spots-5"'))).toBe(true);
    const revoked = run('My CSV delete after the session was revoked: signed out; the CSV and the live link stay').log;
    expect(revoked.filter((l) => l.startsWith('fetch https://api.example.invalid/csvs/me {"method":"DELETE"'))).toHaveLength(1);
    expect(revoked.filter((l) => l.startsWith('auth: refreshed: '))).toEqual(['auth: refreshed: false, signed out']);
    expect(revoked).not.toContain('saved: localStorage tpg_community_link removed');
    const wiped = run('My CSV: everything wiped after the token ran out (renewed), and signed out').log;
    expect(wiped.filter((l) => l.startsWith('fetch https://api.example.invalid/csvs/me {"method":"DELETE"'))).toHaveLength(2);
    expect(wiped.filter((l) => l.startsWith('auth: refreshed: '))).toEqual(['auth: refreshed: true']);
    expect(wiped).toContain('auth: logout');
  });
});

describe('the pages record what the golden holds', () => {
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
