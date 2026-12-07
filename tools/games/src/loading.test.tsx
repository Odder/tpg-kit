// What each Games page shows while its requests are on their way, and when one fails. The goldens can't
// say: over the mock every request answers within the page's first turn, so their first frame is the
// page already loaded. Here the mock's network has a latency (a held timer a request, which the cases'
// world fires when a step says so), and each case reads the page before the answers, between them and
// after: the skeletons, the "Loading…" lines and the progress where they belong, what stays on screen
// while a new answer loads, and the line a failure leaves.
import { describe, expect, it, vi } from 'vitest';
import { type Case, play, type Run, type Step } from '../../../tooling/vitest/equiv.test-utils';
import { allowSolidDiagnostics } from '../../../tooling/vitest/jsdom.test-utils';
import { Admin } from './Admin';
import { find, type Kit, now, one, pageCase, press, step } from './cases.test-utils';
import { CHANNELS, onTheTestSite, portKit } from './equivalence.test-utils';
import { GamePage } from './GamePage';
import { GamesOverview } from './GamesOverview';
import { BOARDS } from './games.site.test-utils';
import { release } from './games.world.test-utils';
import { PlayerPage } from './PlayerPage';
import { SeasonPage } from './SeasonPage';
import { SeasonExplorer } from './season/SeasonExplorer';
import { SeasonStats } from './season/stats/SeasonStats';

vi.mock('@tpg-kit/shell/api', async () => (await import('./games.mocks.test-utils')).apiMock());
vi.mock('@tpg-kit/shell/auth', async () => (await import('./games.mocks.test-utils')).authMock());
vi.mock('@tpg-kit/shell/aliases', async () => (await import('./games.mocks.test-utils')).aliasesMock());
vi.mock('maplibre-gl', async () => (await import('./games.mocks.test-utils')).maplibreMock());
vi.mock('@tpg-kit/map', async (o) => (await import('./games.mocks.test-utils')).mapMock(await o()));

onTheTestSite([BOARDS]);

const k: Kit = portKit({ GamesOverview, GamePage, SeasonPage, PlayerPage, Admin, SeasonExplorer, SeasonStats });
const SEASON = '/games/mystery-gauntlet-season-1';
/** Every request waits (a held timer) until a step lets it go. */
const SLOW = 250;
const ROUND_FIELD = 'official GET /submissions/game/:game/round/:round';

/** A frame's words, in order. */
const words = (run: Run, name: string): string => {
  const frame = run.frames.find((f) => f.step === name);
  if (!frame) throw new Error(`no frame "${name}" (${run.frames.map((f) => f.step).join(', ')})`);
  return frame.dom
    .split('\n')
    .map((l) => l.trim())
    .filter((l) => l.startsWith('"'))
    .map((l) => l.slice(1, -1))
    .join('|');
};
const dom = (run: Run, name: string): string => run.frames.find((f) => f.step === name)?.dom ?? '';
/** The skeleton cards in a frame. */
const skeletons = (run: Run, name: string): number => dom(run, name).match(/p-5 animate-pulse/g)?.length ?? 0;
const playing = (c: Case) => play(c, { channels: CHANNELS });
/** A case with these steps before its "open" (which lets every request answer): the page between two answers. */
const first = (c: Case, ...steps: Step[]): Case => ({ ...c, steps: [...steps, ...(c.steps ?? [])] });
/** The requests on their way answer; what they lead to waits in its turn. */
const answers = (name: string) => now(name, () => release());
/** No frame of a run is the case's own error boundary: the page caught what failed. */
const noneBroke = (run: Run) => expect(run.frames.filter((f) => f.dom.includes('data-probe="error"'))).toEqual([]);

/** The directory's last answer, as the client keeps it: the overview opens with it. */
const CACHED = JSON.stringify([
  { slug: 'spring-cup', title: 'Spring Cup', format: 'Standard', season: 1, accent: '#22c55e', server: 'SERVER-A', status: 'live' },
  { slug: 'winter-cup', title: 'Winter Cup', format: 'Standard', accent: '#3b82f6', server: 'SERVER-A', status: 'final' },
]);

describe('the overview', () => {
  it('all games: three skeletons where the official games go and one per community card, each group filling in by itself', async () => {
    const run = await playing(
      first(
        pageCase(k, 'the overview while it loads', { url: '/games', who: 'owner', edit: (c) => c.latency(SLOW) }, () => [], {
          seed: { tpg_games_directory_cache: CACHED },
        }),
        answers('the first answers'),
      ),
    );
    // before any answer: the official group's three skeletons, and the cached boards as skeleton cards
    expect(words(run, 'mount')).toContain('TravelPicsGame|travelpicsgame.com|SERVER-A Community');
    expect(skeletons(run, 'mount')).toBe(3 + 2);
    expect(words(run, 'mount')).not.toContain('Spring Cup');
    // the games and the directory are in, the cards' own reads are not: still skeletons, no card half there
    expect(skeletons(run, 'the first answers')).toBeGreaterThanOrEqual(3);
    expect(words(run, 'the first answers')).not.toContain('game-1');
    // everything in
    expect(skeletons(run, 'open')).toBe(0);
    expect(words(run, 'open')).toContain('game-1');
    expect(words(run, 'open')).toContain('Spring Cup');
    expect(words(run, 'open')).not.toContain("Couldn't load games");
    noneBroke(run);
  });

  it('my games: the official group with its skeletons until everything it filters by is in, then only what is mine', async () => {
    const run = await playing(
      first(
        pageCase(k, 'my games while they load', { url: '/games/mine', who: 'member', edit: (c) => c.latency(SLOW) }, () => []),
        answers('the first answers'),
      ),
    );
    for (const frame of ['mount', 'the first answers']) {
      expect(words(run, frame)).toContain('TravelPicsGame');
      expect(skeletons(run, frame)).toBe(3);
      expect(words(run, frame)).not.toContain('Community');
      expect(words(run, frame)).not.toContain("You're not in any tracked games yet");
    }
    // player-b plays no official game: the group goes, their boards show
    expect(words(run, 'open')).not.toContain('TravelPicsGame');
    expect(words(run, 'open')).toContain('SERVER-A Community');
    expect(skeletons(run, 'open')).toBe(0);
    noneBroke(run);
  });

  it('my games with nothing in them: the line only once everything is in', async () => {
    const run = await playing(pageCase(k, 'my games, none', { url: '/games/mine', who: 'host', edit: (c) => c.latency(SLOW) }, () => []));
    expect(words(run, 'mount')).not.toContain("You're not in any tracked games yet");
    expect(skeletons(run, 'mount')).toBe(3);
    expect(words(run, 'open')).toContain("You're not in any tracked games yet");
    expect(skeletons(run, 'open')).toBe(0);
    noneBroke(run);
  });

  it('when the official API is down: the group says so, and the rest of the page stays', async () => {
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => {});
    try {
      const run = await playing(
        pageCase(k, 'the overview, the API down', { url: '/games', who: 'owner', edit: (c) => c.fail('GET /official/*', { status: 503 }) }, () => []),
      );
      expect(skeletons(run, 'mount')).toBe(3);
      expect(words(run, 'open')).toContain("TravelPicsGame|travelpicsgame.com|Couldn't load games right now. Try again in a moment.");
      expect(words(run, 'open')).toContain('Spring Cup');
      expect(warn.mock.calls.map((c) => c[0])).toContain('[games] the games failed to load:');
      noneBroke(run);
    } finally {
      warn.mockRestore();
    }
  });
});

describe('a game', () => {
  it('"Loading game…" until its rounds and its name are in, then the live map fills in', async () => {
    const run = await playing(
      first(
        pageCase(k, 'game-1 while it loads', { url: '/games/1', edit: (c) => c.latency(SLOW) }, () => []),
        answers('the first answers'),
        answers('the next'),
        answers('and the next'),
      ),
    );
    expect(words(run, 'mount')).toBe('Loading game…');
    expect(words(run, 'open')).not.toContain('Loading game…');
    expect(words(run, 'open')).toContain('All games|Game|game-1');
    // somewhere on the way the page is up and a season's winner is still being worked out
    const between = ['the first answers', 'the next', 'and the next'].map((f) => words(run, f));
    expect(between.every((w) => w === 'Loading game…' || w.includes('Seasons'))).toBe(true);
    expect(between.some((w) => w.includes('Computing standings…'))).toBe(true);
    noneBroke(run);
  });

  it("a game whose rounds can't be read: an empty page and a warning, not a broken one", async () => {
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => {});
    try {
      const run = await playing(
        pageCase(k, 'game-1, its rounds failing', { url: '/games/1', edit: (c) => c.fail('official GET /rounds/:game', { status: 404 }) }, () => []),
      );
      expect(words(run, 'open')).toBe('');
      expect(warn.mock.calls.map((c) => c[0])).toContain('[games] game 1 failed to load:');
      noneBroke(run);
    } finally {
      warn.mockRestore();
    }
  });
});

describe('from one page to the next', () => {
  it('a card on the overview opens its game: "Loading game…" at once, not the overview kept until the game is in', async () => {
    const run = await playing(
      pageCase(k, 'the overview, then game-1', { url: '/games' }, (world) => [
        now('open game-1, its answers on the way', () => {
          world().control.latency(SLOW);
          press(find('.group.relative.block', 'game-1', { prefix: true }));
        }),
        step('the answers in', () => {}),
        now('on to season 1, its answers on the way', () => press(one('a[href="/games/1/seasons/1"]'))),
        step('the season in', () => {}),
      ]),
    );
    expect(words(run, 'open game-1, its answers on the way')).toBe('Loading game…');
    expect(words(run, 'the answers in')).toContain('All games|Game|game-1');
    const season = words(run, 'on to season 1, its answers on the way');
    expect(season).toContain('Season 1');
    expect(season).toContain('Computing standings…');
    expect(season).not.toContain('All games|Game|game-1');
    expect(words(run, 'the season in')).not.toContain('Computing standings…');
    noneBroke(run);
  });
});

describe('a season', () => {
  it('opens at once with what it has, the standings behind their progress; a round shows "Loading round…" in the list', async () => {
    const run = await playing(
      pageCase(k, 'game-1 season 1 while it loads', { url: '/games/1/seasons/1', edit: (c) => c.latency(SLOW) }, (world) => [
        // every request answers at once again, but a round's submissions
        now('round 1, its submissions on the way', () => {
          world().control.clearLatency();
          world().control.latency(SLOW, ROUND_FIELD);
          press(find('button', 'R1', { prefix: true }));
        }),
        step('round 1 answered', () => {}),
        now('round 2, its submissions on the way', () => press(find('button', 'R2', { prefix: true }))),
        step('round 2 answered', () => {}),
        now('all, with the standings already in', () => press(find('button', 'All'))),
      ]),
    );
    // nothing waits for the game's name or its rounds: placeholders, and the standings' progress in the list
    const first = words(run, 'mount');
    expect(first).toContain('Game|Season|Season 1|0| rounds|Standings|Computing standings…');
    expect(first).not.toContain('Loading round…');
    expect(words(run, 'open')).toContain('game-1|game-1|Season 1|2| rounds|Standings');
    expect(words(run, 'open')).not.toContain('Computing standings…');
    // a round: the heading and the selection move at once, the list waits behind its line
    const picked = words(run, 'round 1, its submissions on the way');
    expect(picked).toContain('Round |1| results');
    expect(picked).toContain('Loading round…');
    expect(picked).not.toContain('Distance|Points');
    expect(words(run, 'round 1 answered')).not.toContain('Loading round…');
    expect(words(run, 'round 1 answered')).toContain('Distance|Points');
    // another round: the line again, in place of the round before
    const next = words(run, 'round 2, its submissions on the way');
    expect(next).toContain('Round |2| results');
    expect(next).toContain('Loading round…');
    expect(next).not.toContain('Distance|Points');
    expect(words(run, 'round 2 answered')).toContain('Distance|Points');
    // back to the standings: they are there, no progress again
    expect(words(run, 'all, with the standings already in')).not.toContain('Computing standings…');
    expect(words(run, 'all, with the standings already in')).not.toContain('Loading round…');
    noneBroke(run);
  });

  it('the map keeps the round before while the next one loads', async () => {
    const pins = (run: Run, name: string) => /data-probe="Map"/.test(dom(run, name));
    const run = await playing(
      pageCase(k, 'game-1 season 1, a round then another', { url: '/games/1/seasons/1' }, (world) => [
        step('round 1', () => press(find('button', 'R1', { prefix: true }))),
        now('round 2, its submissions on the way', () => {
          world().control.latency(SLOW, ROUND_FIELD);
          press(find('button', 'R2', { prefix: true }));
        }),
        step('round 2 answered', () => {}),
      ]),
    );
    expect(pins(run, 'round 1')).toBe(true);
    // the field's layer stays on the map while round 2's submissions are on their way: no removeLayer for it
    const log = run.log.join('\n');
    const held = log.slice(
      log.indexOf('request GET /official/submissions/game/1/round/1'),
      log.lastIndexOf('request GET /official/submissions/game/1/round/2'),
    );
    expect(held).not.toContain('map: removeLayer games-field-batched-circle-layer');
    expect(words(run, 'round 2, its submissions on the way')).toContain('Loading round…');
    noneBroke(run);
  });

  it("a round whose submissions can't be read: the page stays, the round reads as one with none", async () => {
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => {});
    try {
      const run = await playing(
        pageCase(k, 'game-1 season 1, a round failing', { url: '/games/1/seasons/1', edit: (c) => c.fail(ROUND_FIELD, { status: 404 }) }, () => [
          step('round 1', () => press(find('button', 'R1', { prefix: true }))),
        ]),
      );
      expect(words(run, 'open')).toContain('game-1|game-1|Season 1');
      expect(words(run, 'round 1')).toContain('No submissions for this round yet.');
      expect(warn.mock.calls.some((c) => String(c[0]).includes("round 1's submissions failed to load"))).toBe(true);
      noneBroke(run);
    } finally {
      warn.mockRestore();
    }
  });
});

describe('a player', () => {
  it('"Loading player…" until the player and the games are in', async () => {
    // The player's three requests wait on each other on purpose (PlayerPage.tsx says why), and over a
    // slow backend Solid says so.
    allowSolidDiagnostics('ASYNC_WATERFALL');
    const run = await playing(pageCase(k, 'player-a while they load', { url: '/games/players/100000000000000001', edit: (c) => c.latency(SLOW) }, () => []));
    expect(words(run, 'mount')).toBe('Loading player…');
    expect(words(run, 'open')).toContain('Games|Player|player-a');
    expect(words(run, 'open')).not.toContain('Loading player…');
    noneBroke(run);
  });

  it('a player the API has no submissions list for: an empty page and a warning, not a broken one', async () => {
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => {});
    try {
      const run = await playing(pageCase(k, 'a player unknown to the API', { url: '/games/players/100000000000000007' }, () => []));
      expect(words(run, 'open')).toBe('');
      expect(warn.mock.calls.map((c) => c[0])).toContain('[games] the player failed to load:');
      noneBroke(run);
    } finally {
      warn.mockRestore();
    }
  });
});

describe('the season explorer and its stat book', () => {
  it('"Loading the season…" on both, then the page', async () => {
    for (const url of [SEASON, `${SEASON}/stats`]) {
      const run = await playing(pageCase(k, `${url} while it loads`, { url, edit: (c) => c.latency(SLOW) }, () => []));
      expect(words(run, 'mount')).toBe('Loading the season…');
      expect(words(run, 'open')).toContain('Synthetic Gauntlet');
      expect(words(run, 'open')).not.toContain('Loading the season…');
      noneBroke(run);
    }
  });

  it('the downloads: "Loading the file list…" under the section\'s head, then the files', async () => {
    const run = await playing(
      pageCase(k, 'the downloads while the list loads', { url: `${SEASON}/stats?t=data` }, (world) => [
        now('the list on its way', () => {
          world().control.latency(SLOW, 'GET /seasons/:id/files.json');
          press(find('nav[aria-label="Stat book"] a', 'Standings', { prefix: true }));
        }),
        now('back to the downloads', () => press(find('nav[aria-label="Stat book"] a', 'Downloads', { prefix: true }))),
        step('the list answered', () => {}),
      ]),
    );
    const waiting = words(run, 'back to the downloads');
    expect(waiting).toContain('Every table on this page also has its own CSV button.|Loading the file list…');
    expect(waiting).not.toContain('Download everything');
    expect(words(run, 'the list answered')).toContain('Download everything');
    expect(words(run, 'the list answered')).not.toContain('Loading the file list…');
    noneBroke(run);
  });

  it("a list that fails says so under the section's head, and the rest of the stat book stays", async () => {
    const run = await playing(
      pageCase(
        k,
        'the downloads, the list failing',
        { url: `${SEASON}/stats?t=data`, edit: (c) => c.fail('GET /seasons/:id/files.json', { status: 500 }) },
        () => [step('standings', () => press(find('nav[aria-label="Stat book"] a', 'Standings', { prefix: true })))],
      ),
    );
    expect(words(run, 'open')).toContain("Every table on this page also has its own CSV button.|The file list didn't load.");
    expect(words(run, 'open')).toContain('Synthetic Gauntlet');
    expect(words(run, 'standings')).toContain('Final places from the official sheet.');
    noneBroke(run);
  });
});

describe('/admin', () => {
  it('nothing under the header until the queue is in; an action keeps the list on screen while it is asked again', async () => {
    const run = await playing(
      pageCase(k, '/admin while the queue loads', { url: '/admin', who: 'admin', edit: (c) => c.latency(SLOW) }, () => [
        now('approve, the answers on their way', () => press(find('button', 'Approve', { within: find('a', 'Pending Cup').closest('div.flex.flex-wrap') }))),
        step('the answers in', () => {}),
      ]),
    );
    expect(words(run, 'mount')).toBe(
      'Games page moderation|Listing requests for the |Games overview| — approve, feature or hide. End any game a host left running.',
    );
    expect(words(run, 'open')).toContain('Pending |(1)|Pending Cup');
    // while the action and then the new listing are on their way, the list stays as it was
    expect(words(run, 'approve, the answers on their way')).toContain('Pending |(1)|Pending Cup');
    expect(words(run, 'the answers in')).toContain('Nothing waiting — all caught up.');
    noneBroke(run);
  });
});
