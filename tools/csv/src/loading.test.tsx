// What the community library and a community CSV's page show while their requests are on their way,
// and when one fails. The goldens can't say: over the mock every request answers within the page's
// first turn, so their first frame is the page already loaded. Here the mock's network has a latency
// (a held timer a request, which a step lets go), and each case reads the page before the answer and
// after it: the "Loading…" line where the cards or the page go, what stays outside it (the search,
// the share button, the tab's title), a preview that opens empty and fills in, and the line a failure
// leaves.
//
// And My CSV's actions with their request held (a publish, a save of who can see it, a delete): what
// an action writes shows when it writes it, "Uploading…" at once and its notice the moment the
// Worker answers, also while the page's own read of the CSV, asked again by a renewed token, is still
// on its way. Solid holds a write made in the tick that sends an on-screen async memo to ask again
// until that answer lands (docs/solid.md); My CSV has no such memo, and these cases keep it so.
import 'fake-indexeddb/auto';
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';
import { pinDefaultLocale } from '../../../packages/explorer/src/golden.test-utils';
import { type Case, type Log, play, type Run, type Step } from '../../../tooling/vitest/equiv.test-utils';
import { button, grouped, logTitle, step } from './cases.test-utils';
import { type CommunityKit, communityCase, ID, pickOf } from './community.cases.test-utils';
import { COMMUNITY_CLOCK, CONTACT, type CommunitySetup, community } from './community.install.test-utils';
import { closePreview, pickDataset, saveVisibility, viewCard } from './community.probes.test-utils';
import { installTestSite, TRACKER } from './editor.site.test-utils';
import { clearSaved, quiet, release } from './editor.world.test-utils';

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
const k: CommunityKit = { MyCsv, CommunityLibrary, CommunityCsvDetail, RequireAuth, takeEditorHandoff };

beforeAll(async () => {
  installTestSite([TRACKER], undefined, { contact: CONTACT });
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

/** Every request waits (a held timer) until a step lets it go. */
const SLOW = 250;
/** A step that does something and reads the page before any held request answers. */
const now = (name: string, act: (log: Log) => unknown): Step => ({
  name,
  act: async (log) => {
    await act(log);
    await quiet();
  },
});
/** The requests on their way answer. */
const answers = (name: string) => now(name, () => release());
/** A case whose requests are slow from the start, opened without waiting for them. */
const slowly = (id: string, setup: CommunitySetup, steps: Step[]): Case => {
  const c = communityCase(k, id, setup, steps, now);
  return { ...c, steps: [now('slow', () => community().control.latency(SLOW)), ...(c.steps ?? [])] };
};
const playing = async (c: Case): Promise<Run> => {
  await clearSaved();
  return grouped(await play(c));
};

const dom = (run: Run, name: string): string => {
  const frame = run.frames.find((f) => f.step === name);
  if (!frame) throw new Error(`no frame "${name}" (${run.frames.map((f) => f.step).join(', ')})`);
  return frame.dom;
};
/** How many cards a frame has. */
const cards = (run: Run, name: string): number => dom(run, name).match(/data-probe="CommunityCsvCard"/g)?.length ?? 0;
/** A probe's props in a frame, as the page handed them over. */
const props = (run: Run, name: string, probe: string): Record<string, unknown> => {
  const line = dom(run, name)
    .split('\n')
    .find((l) => l.includes(`data-probe="${probe}"`));
  if (!line) throw new Error(`no ${probe} after "${name}"`);
  return JSON.parse(line.slice(line.indexOf('data-props="') + 'data-props="'.length, line.lastIndexOf('"')));
};
const LOADING = '"Loading…"';

describe('the library', () => {
  it('"Loading…" where the cards go until the list is in; the search and the sort are there from the start', async () => {
    const run = await playing(slowly('the library while it loads', { url: '/csv/community', seed: 81 }, [answers('the answer')]));
    expect(dom(run, 'open')).toContain(LOADING);
    expect(dom(run, 'open')).toContain('placeholder="Search by name…"');
    expect(cards(run, 'open')).toBe(0);
    expect(dom(run, 'open')).not.toContain('No CSVs published yet.');
    expect(dom(run, 'open')).not.toContain('Could not load library');
    expect(dom(run, 'the answer')).not.toContain(LOADING);
    expect(cards(run, 'the answer')).toBe(2);
  });

  it('a sign-in asks again: "Loading…" in the cards\' place until the new list is in', async () => {
    const run = await playing(
      slowly('the library, then signed in', { url: '/csv/community', seed: 82 }, [
        answers('the answer'),
        now('player-b signs in', () => community().signIn('member')),
        answers('their answer'),
      ]),
    );
    expect(cards(run, 'the answer')).toBe(2);
    expect(dom(run, 'player-b signs in')).toContain(LOADING);
    expect(cards(run, 'player-b signs in')).toBe(0);
    // their own list-only CSV is in it now
    expect(dom(run, 'their answer')).not.toContain(LOADING);
    expect(cards(run, 'their answer')).toBe(3);
  });

  it('with nothing published: the line only once the list is in', async () => {
    const run = await playing(slowly('the library, empty', { url: '/csv/community', seed: 83, community: 'empty' }, [answers('the answer')]));
    expect(dom(run, 'open')).toContain(LOADING);
    expect(dom(run, 'open')).not.toContain('No CSVs published yet.');
    expect(dom(run, 'the answer')).not.toContain(LOADING);
    expect(dom(run, 'the answer')).toContain('"No CSVs published yet."');
  });

  it("when the Worker fails: the line that says so, never the empty library's; and a list that was there stays under it", async () => {
    const failing = await playing(
      communityCase(k, 'the library, the Worker down', { url: '/csv/community', seed: 84, edit: undefined }, [], (name, act) =>
        step(name, async (log) => {
          community().control.fail('GET /csvs', { status: 500 }, { times: 1 });
          await act(log);
        }),
      ),
    );
    expect(dom(failing, 'open')).toContain('"Could not load library: "');
    expect(dom(failing, 'open')).not.toContain(LOADING);
    expect(dom(failing, 'open')).not.toContain('No CSVs published yet.');
    expect(cards(failing, 'open')).toBe(0);

    const later = await playing(
      communityCase(k, 'the library, the Worker down after a while', { url: '/csv/community', seed: 85 }, [
        step('signed in, and the Worker fails', () => {
          community().control.fail('GET /csvs', { status: 500 }, { times: 1 });
          community().signIn('member');
        }),
      ]),
    );
    expect(cards(later, 'open')).toBe(2);
    expect(dom(later, 'signed in, and the Worker fails')).toContain('"Could not load library: "');
    expect(cards(later, 'signed in, and the Worker fails')).toBe(2);
  });

  it("a preview opens empty and its points fill in; the next one never shows the last one's points", async () => {
    const run = await playing(
      communityCase(k, 'the library, two previews', { url: '/csv/community', seed: 86 }, [
        now('Player A, on its way', () => {
          community().control.latency(SLOW);
          viewCard('Player A');
        }),
        answers('Player A'),
        now('closed', () => closePreview()),
        now('Player F, on its way', () => viewCard('Player F')),
        answers('Player F'),
      ]),
    );
    const modal = (name: string) => props(run, name, 'MapPreviewModal') as { isOpen: boolean; title: string; points: { lat: number }[] };
    expect(modal('open')).toMatchObject({ isOpen: false, title: 'Preview', points: [] });
    expect(modal('Player A, on its way')).toMatchObject({ isOpen: true, title: 'Player A', points: [] });
    const a = modal('Player A').points;
    expect(a.length).toBeGreaterThan(0);
    // closed, it keeps what it showed
    expect(modal('closed')).toMatchObject({ isOpen: false, title: 'Preview', points: a });
    expect(modal('Player F, on its way')).toMatchObject({ isOpen: true, title: 'Player F', points: [] });
    const f = modal('Player F').points;
    expect(f.length).toBeGreaterThan(0);
    expect(f).not.toEqual(a);
  });

  it('a preview that fails stays empty, with a warning', async () => {
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => {});
    try {
      const run = await playing(
        communityCase(k, 'the library, a preview that fails', { url: '/csv/community', seed: 87 }, [
          step('Player A', () => {
            community().control.fail('GET /csvs/:id', { status: 500 }, { times: 1 });
            viewCard('Player A');
          }),
        ]),
      );
      expect(props(run, 'Player A', 'MapPreviewModal')).toMatchObject({ isOpen: true, title: 'Player A', points: [] });
      expect(warn.mock.calls.map((c) => c[0])).toContain('[community] the preview failed to load');
    } finally {
      warn.mockRestore();
    }
  });
});

describe("a community CSV's page", () => {
  const PAGE = `/csv/community/${ID.a}`;

  it('"Loading…" where the page goes, with the share button and the tab\'s title already there; then the CSV', async () => {
    const run = await playing(slowly('a CSV while it loads', { url: PAGE, seed: 88 }, [logTitle(), answers('the answer'), logTitle()]));
    expect(dom(run, 'open')).toContain(LOADING);
    expect(dom(run, 'open')).toContain('"← Back to library"');
    expect(dom(run, 'open')).not.toContain("Can't open this CSV");
    expect(dom(run, 'open')).not.toContain('data-probe="MapPreviewModal"');
    expect(props(run, 'open', 'ShareLinkButton')).toMatchObject({ title: 'A TPG community CSV' });
    expect(dom(run, 'the answer')).not.toContain(LOADING);
    expect(dom(run, 'the answer')).toContain('"Player A"');
    expect(dom(run, 'the answer')).toContain('"Download CSV"');
    expect(props(run, 'the answer', 'ShareLinkButton')).toMatchObject({ title: "Player A's CSV" });
    expect(props(run, 'the answer', 'MapPreviewModal')).toMatchObject({ isOpen: false, title: 'Player A' });
    expect(run.log.filter((l) => l.startsWith('document.title'))).toEqual([
      "document.title Community CSV · Cellery's TPG Tools",
      "document.title Player A's CSV · Cellery's TPG Tools",
    ]);
  });

  it('when the Worker fails: "Can\'t open this CSV", with a warning', async () => {
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => {});
    try {
      const run = await playing(
        communityCase(k, 'a CSV, the Worker down', { url: PAGE, seed: 89 }, [], (name, act) =>
          step(name, async (log) => {
            community().control.fail('GET /csvs/:id/meta', { status: 500 }, { times: 1 });
            await act(log);
          }),
        ),
      );
      expect(dom(run, 'open')).toContain('"Can\'t open this CSV"');
      expect(dom(run, 'open')).not.toContain(LOADING);
      expect(warn.mock.calls.map((c) => c[0])).toContain('[community] the CSV failed to load');
    } finally {
      warn.mockRestore();
    }
  });
});

describe('My CSV with a request held', () => {
  const card = (run: Run, name: string) => props(run, name, 'CommunityCsvCard') as { meta: { visibility: string; point_count: number } };
  const panel = (run: Run, name: string) => props(run, name, 'VisibilityPanel') as { isSaving: boolean; saveError: string | null };
  /** The log's requests to the Worker, each with its answer's status if it has come ("…" while it's held). */
  const requests = (run: Run) => {
    const out: string[] = [];
    run.log.forEach((line, i) => {
      const m = /^fetch https:\/\/api\.example\.invalid(\/.*?) (\{.*\})$/.exec(line);
      if (!m) return;
      const method = (JSON.parse(m[2]) as { method?: string }).method ?? 'GET';
      const answer = /^ {2}answered (\d+)$/.exec(run.log[i + 1] ?? '');
      out.push(`${method} ${m[1].replace(/\/[\d ]+/, '/:id')} ${answer ? answer[1] : '…'}`);
    });
    return out;
  };

  it('a publish says "Uploading…" at once, and "Published" when the Worker answers', async () => {
    const run = await playing(
      communityCase(
        k,
        'My CSV, a publish held',
        {
          url: '/csv/mine?dataset=spots-5',
          seed: 91,
          signedIn: 'admin',
          datasets: [
            {
              id: 'spots-5',
              name: 'Spots',
              points: [
                { lat: 48.8584, lng: 2.2945 },
                { lat: -33.8568, lng: 151.2153 },
              ],
            },
          ],
        },
        [
          now('picked, the Worker slow', async () => {
            community().control.latency(SLOW);
            pickDataset(await pickOf('spots-5', 'Spots'));
          }),
          answers('the answer'),
        ],
      ),
    );
    expect(dom(run, 'picked, the Worker slow')).toContain('"Uploading…"');
    expect(dom(run, 'picked, the Worker slow')).not.toContain('data-probe="CommunityCsvCard"');
    expect(dom(run, 'the answer')).toContain('"Published — 2 points."');
    expect(dom(run, 'the answer')).not.toContain('"Uploading…"');
    expect(card(run, 'the answer').meta.point_count).toBe(2);
  });

  it('a save of who can see it is busy until the Worker answers, and done the moment it does', async () => {
    const run = await playing(
      communityCase(k, 'My CSV, a save held', { url: '/csv/mine', seed: 92, signedIn: 'owner' }, [
        now('private, the Worker slow', () => {
          community().control.latency(SLOW);
          saveVisibility('private', []);
        }),
        answers('the answer'),
      ]),
    );
    expect(panel(run, 'open').isSaving).toBe(false);
    expect(card(run, 'open').meta.visibility).toBe('public');
    expect(panel(run, 'private, the Worker slow').isSaving).toBe(true);
    expect(card(run, 'private, the Worker slow').meta.visibility).toBe('public');
    expect(panel(run, 'the answer')).toMatchObject({ isSaving: false, saveError: null });
    expect(card(run, 'the answer').meta.visibility).toBe('private');
  });

  it("a save that renewed its token is done when its own answer comes, while the page's read of the CSV, asked again by the new token, is still held; that read changes nothing after", async () => {
    const run = await playing(
      communityCase(k, 'My CSV, a save while the read is held', { url: '/csv/mine', seed: 93, signedIn: 'owner' }, [
        now('the token ran out: private, the read slow', () => {
          community().control.expireSession();
          community().control.latency(SLOW, 'GET /csvs/:id/meta');
          saveVisibility('private', []);
        }),
        { name: 'held', act: (log) => log('--- held') },
        answers('the read answers'),
      ]),
    );
    // refused, renewed and sent again; the renewal asked for the CSV again, and that request is still out
    const held = run.log.slice(0, run.log.indexOf('--- held'));
    expect(held.length).toBeGreaterThan(0);
    expect(requests({ ...run, log: held }).slice(-3)).toEqual(['PATCH /csvs/me 401', 'GET /csvs/:id/meta …', 'PATCH /csvs/me 200']);
    // the save's own writes are on the page: not busy, the card private
    expect(panel(run, 'the token ran out: private, the read slow')).toMatchObject({ isSaving: false, saveError: null });
    expect(card(run, 'the token ran out: private, the read slow').meta.visibility).toBe('private');
    // the read comes back: nothing moves
    expect(panel(run, 'the read answers')).toMatchObject({ isSaving: false, saveError: null });
    expect(card(run, 'the read answers').meta.visibility).toBe('private');
  });

  it('a delete says so when the Worker answers, and the page is the empty one', async () => {
    const run = await playing(
      communityCase(k, 'My CSV, a delete held', { url: '/csv/mine', seed: 94, signedIn: 'owner' }, [
        now('delete, the Worker slow', () => {
          community().control.latency(SLOW);
          button('delete your CSV').click();
        }),
        answers('the answer'),
      ]),
    );
    expect(dom(run, 'delete, the Worker slow')).toContain('data-probe="CommunityCsvCard"');
    expect(dom(run, 'delete, the Worker slow')).not.toContain('"CSV deleted."');
    expect(dom(run, 'the answer')).toContain('"CSV deleted."');
    expect(dom(run, 'the answer')).toContain('"You haven\'t published a CSV yet"');
    expect(dom(run, 'the answer')).not.toContain('data-probe="CommunityCsvCard"');
  });
});
