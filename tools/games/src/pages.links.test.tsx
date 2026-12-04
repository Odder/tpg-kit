// The Games pages' links into the public board on a site without the boards' tool (D45's amendment):
// link('boards:board', { slug }) is null there, so the words stay and the link goes. The overview's
// community card is the same card without its link (OverviewCard, a div), and /admin's row title an
// <a> without href, which shows as plain text. Everything else is what the golden holds
// (pages.equivalence.test.tsx plays the same cases with the boards on the site).
import { describe, expect, it, vi } from 'vitest';
import { fromGoldens, type Goldens, play } from '../../../tooling/vitest/equiv.test-utils';
import { recording } from '../../../tooling/vitest/goldens.test-utils';
import goldenFile from './__fixtures__/pages-goldens.json';
import { Admin } from './Admin';
import { grouped } from './cases.test-utils';
import { CHANNELS, onTheTestSite, portKit } from './equivalence.test-utils';
import { GamesOverview } from './GamesOverview';
import { pageCases } from './pages.cases.test-utils';

vi.mock('@tpg-kit/shell/api', async () => (await import('./games.mocks.test-utils')).apiMock());
vi.mock('@tpg-kit/shell/auth', async () => (await import('./games.mocks.test-utils')).authMock());
vi.mock('@tpg-kit/shell/aliases', async () => (await import('./games.mocks.test-utils')).aliasesMock());
vi.mock('maplibre-gl', async () => (await import('./games.mocks.test-utils')).maplibreMock());
vi.mock('@tpg-kit/map', async (o) => (await import('./games.mocks.test-utils')).mapMock(await o()));

const goldens = goldenFile as unknown as Goldens;
const all = pageCases(portKit({ GamesOverview, Admin }));
const OVERVIEW = 'a community card opens its board';
const ADMIN = '/admin as the admin: the queue, and each action';

onTheTestSite([]);

/** A frame's words: its text nodes, in order (the serialiser writes each on a line of its own, quoted). */
const words = (dom: string) => dom.split('\n').filter((l) => l.trim().startsWith('"'));

describe('on a site without the boards', () => {
  for (const id of [OVERVIEW, ADMIN])
    it.skipIf(recording())(`${id}: the words, no link`, async () => {
      const want = fromGoldens(goldens, id)!;
      expect(want.frames[1].dom).toContain('href="/leaderboard/');
      const got = grouped(await play(all.find((c) => c.id === id)!, { channels: CHANNELS }));
      // the overview's last step clicks a card that is no link now: the page stays where it was
      const steps = id === OVERVIEW ? 2 : want.frames.length - 1;
      for (let i = 0; i < steps; i++) {
        expect(got.frames[i].step).toBe(want.frames[i].step);
        expect(got.frames[i].dom).not.toContain('href="/leaderboard/');
        expect(words(got.frames[i].dom)).toEqual(words(want.frames[i].dom));
      }
      expect(got.storage).toEqual(want.storage);
      if (id === ADMIN) expect(got.log).toEqual(want.log);
      else expect(got.log.filter((l) => l.startsWith('location '))).toEqual(['location /games']);
    });

  it('keeps the community card, as a div with its look, and /admin’s title as an <a> with no href', async () => {
    const card = grouped(await play(all.find((c) => c.id === OVERVIEW)!, { channels: CHANNELS })).frames[1].dom;
    expect(card).toMatch(/<div class="group relative block rounded-2xl[^"]*" style="border-left: 3px solid/);
    const admin = grouped(await play(all.find((c) => c.id === ADMIN)!, { channels: CHANNELS })).frames[1].dom;
    expect(admin).toMatch(/<a class="text-sm font-medium text-text-primary truncate[^"]*" rel="noopener" target="_blank">\n\s+"Pending Cup"/);
  });
});
