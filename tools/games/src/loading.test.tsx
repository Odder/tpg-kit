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
import { find, type Kit, logLocation, logTitle, now, one, pageCase, press, step, travel, typeIn } from './cases.test-utils';
import { CHANNELS, onTheTestSite, portKit } from './equivalence.test-utils';
import { GamePage } from './GamePage';
import { GamesOverview } from './GamesOverview';
import { BOARDS } from './games.site.test-utils';
import { release, tickIntervals } from './games.world.test-utils';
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
/** A step that writes what the page shows now into the log, under the step's name. */
const look = (name: string, what: () => string): Step => ({ name, act: (log) => log(`${name}: ${what()}`) });
/** What a `look` step wrote. */
const seen = (run: Run, name: string): string => {
  const line = run.log.find((l) => l.startsWith(`${name}: `));
  if (line === undefined) throw new Error(`nothing looked at as "${name}"`);
  return line.slice(name.length + 2);
};
/** How many times the log has a line. */
const times = (run: Run, line: string): number => run.log.filter((l) => l === line).length;

// /admin's requests, and what a row of its queue shows.
const LISTING = 'GET /admin/listing';
const MODERATE = 'POST /admin/listing/:slug';
const STATUS = 'POST /admin/leaderboards/:slug/status';
const adminRow = (title: string) => find('a', title).closest('div.flex.flex-wrap') as HTMLElement;
/** A row's buttons, each with whether it can be pressed. */
const buttonsOf = (title: string): string =>
  [...adminRow(title).querySelectorAll('button')].map((b) => `${b.textContent?.trim()}${b.disabled ? ' (off)' : ''}`).join(', ');
/** The page's red lines: an action's failure, or the queue's. */
const redLines = (): string => [...document.querySelectorAll('div.text-accent-red')].map((e) => e.textContent?.trim()).join(' / ');
const bySlug = () => find('section', 'Any board, by slug', { prefix: true });
const slugBox = () => one('input[placeholder="board-slug"]') as HTMLInputElement;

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

  it("my games waits for the boards' snapshots too: with only them out, nothing is called empty yet", async () => {
    const run = await playing(
      pageCase(k, 'my games, the snapshots slow', { url: '/games/mine', who: 'member', edit: (c) => c.latency(SLOW, 'GET /leaderboards/:slug') }, () => []),
    );
    // the games and the user's submissions are in (player-b plays no official game), the snapshots are not
    expect(words(run, 'mount')).toContain('TravelPicsGame');
    expect(skeletons(run, 'mount')).toBe(3);
    expect(words(run, 'mount')).not.toContain("You're not in any tracked games yet");
    expect(words(run, 'mount')).not.toContain('Community');
    expect(words(run, 'open')).not.toContain('TravelPicsGame');
    expect(words(run, 'open')).toContain('SERVER-A Community');
    noneBroke(run);
  });

  it("my games when the user's submissions can't be read: a warning, and the page stays, with the boards", async () => {
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => {});
    try {
      const run = await playing(
        pageCase(
          k,
          'my games, the submissions failing',
          { url: '/games/mine', who: 'member', edit: (c) => c.fail('official GET /submissions/user/:id', { status: 404 }) },
          () => [],
        ),
      );
      expect(words(run, 'open')).toContain('SERVER-A Community');
      expect(warn.mock.calls.map((c) => c[0])).toContain('[games] your submissions failed to load:');
      noneBroke(run);
    } finally {
      warn.mockRestore();
    }
  });

  // The sign-in is written in the tick that sends the user's submissions to be asked for. Nothing on
  // screen was waiting on them, so the sign-in shows at once, with the skeletons of what it asked for.
  it('signing in on my games: the sign-in shows at once, with the skeletons, not when the submissions answer', async () => {
    const run = await playing(
      pageCase(k, 'my games, signing in', { url: '/games/mine' }, (world) => [
        now('sign in as player-b, their submissions on the way', () => {
          world().control.latency(SLOW, 'official GET /submissions/user/:id');
          world().signIn('member');
        }),
        step('the submissions in', () => {}),
      ]),
    );
    expect(words(run, 'open')).toContain('Sign in to see your games');
    const signedIn = words(run, 'sign in as player-b, their submissions on the way');
    expect(signedIn).toContain('All games|My games');
    expect(signedIn).not.toContain('Sign in to see your games');
    expect(signedIn).toContain('TravelPicsGame');
    expect(skeletons(run, 'sign in as player-b, their submissions on the way')).toBe(3);
    // (the directory was asked for before the sign-in and isn't asked again, as it never was: the page
    // ends without the boards a reload would bring)
    expect(skeletons(run, 'the submissions in')).toBe(0);
    expect(words(run, 'the submissions in')).toContain('All games|My games');
    noneBroke(run);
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

  it('the tab says "Game 1" while the list of games is out, then the game\'s name', async () => {
    const run = await playing(
      first(
        pageCase(k, 'game-1, its title while it loads', { url: '/games/1', edit: (c) => c.latency(SLOW) }, () => [logTitle()]),
        look('the title meanwhile', () => document.title),
      ),
    );
    expect(seen(run, 'the title meanwhile')).toBe("Game 1 · Games · Cellery's TPG Tools");
    expect(run.log).toContain("document.title game-1 · Games · Cellery's TPG Tools");
    noneBroke(run);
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

  it("a game with one season goes straight to it, in the game's place in the history: Back leaves for where one came from", async () => {
    const run = await playing(
      pageCase(k, 'the overview, then game-3', { url: '/games' }, () => [
        step('open game-3', () => press(find('.group.relative.block', 'game-3', { prefix: true }))),
        logLocation('at the season'),
        step('back', () => travel(-1)),
        logLocation('after Back'),
      ]),
    );
    expect(run.log.filter((l) => l.startsWith('location '))).toEqual(['location /games/3/seasons/1', 'location /games']);
    expect(words(run, 'back')).toContain('TravelPicsGame');
    noneBroke(run);
  });

  // No link leads from a game to another game, from a season to another season or from a player to
  // another player. The history does: an entry more than one step away (the browser's history menu) can
  // be the same route with other params, and the router keeps the page and hands it the new ones. The
  // page then shows its loading line again, where the game, season or player before would be the wrong
  // one to keep.
  it('two entries back to another game: "Loading game…" at once, in place of the game before', async () => {
    const run = await playing(
      pageCase(k, 'game-1, the overview, game-2, and two back', { url: '/games/1' }, (world) => [
        step('all games', () => press(find('a', 'All games'))),
        step('open game-2', () => press(find('.group.relative.block', 'game-2', { prefix: true }))),
        now('two entries back, the rounds on their way', () => {
          world().control.latency(SLOW, 'official GET /rounds/:game');
          travel(-2);
        }),
        logLocation(),
        step('the rounds in', () => {}),
      ]),
    );
    expect(words(run, 'open game-2')).toContain('All games|Game|game-2');
    expect(run.log).toContain('location /games/1');
    expect(words(run, 'two entries back, the rounds on their way')).toBe('Loading game…');
    expect(words(run, 'the rounds in')).toContain('All games|Game|game-1');
    noneBroke(run);
  });

  it('two entries back to another season: its standings behind their progress at once, and the progress starts over', async () => {
    const run = await playing(
      pageCase(k, 'season 2, player-a, season 1, and two back', { url: '/games/1/seasons/2' }, (world) => [
        step('player-a', () => press(one('a[href="/games/players/100000000000000001"]'))),
        step('their season 1', () => press(find('button', 'Season 1', { prefix: true }))),
        // season 1's standings are worked out from the API, round by round: its progress ends at 2 of 2
        step('open season 1', () => press(one('a[href="/games/1/seasons/1"]'))),
        now('two entries back, every answer on its way', () => {
          world().control.latency(SLOW);
          travel(-2);
        }),
        logLocation(),
        step('the answers in', () => {}),
      ]),
    );
    expect(words(run, 'open season 1')).toContain('game-1|game-1|Season 1|2| rounds|Standings');
    expect(run.log).toContain('location /games/1/seasons/2');
    const back = words(run, 'two entries back, every answer on its way');
    expect(back).toContain('Season 2');
    expect(back).not.toContain('Season 1');
    expect(back).toContain('Computing standings…');
    // season 2's standings are the sheet's, which reports no progress: season 1's "2/2 rounds" is gone
    expect(back).not.toMatch(/Computing standings…\| \|\d/);
    expect(words(run, 'the answers in')).toContain('Official');
    noneBroke(run);
  });

  it('two entries back to another player: "Loading player…" at once, in place of the player before', async () => {
    const run = await playing(
      pageCase(k, 'player-a, season 2, player-b, and two back', { url: '/games/players/100000000000000001' }, (world) => [
        step('season 2', () => press(one('a[href="/games/1/seasons/2"]'))),
        step('player-b', () => press(one('a[href="/games/players/100000000000000002"]'))),
        now("two entries back, the player's submissions on their way", () => {
          world().control.latency(SLOW, 'official GET /submissions/user/:id');
          travel(-2);
        }),
        logLocation(),
        step('the submissions in', () => {}),
      ]),
    );
    expect(words(run, 'player-b')).toContain('Games|Player|player-b');
    expect(run.log).toContain('location /games/players/100000000000000001');
    expect(words(run, "two entries back, the player's submissions on their way")).toBe('Loading player…');
    expect(words(run, 'the submissions in')).toContain('Games|Player|player-a');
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

  it('standings worked out from the API count their rounds while they load', async () => {
    const run = await playing(
      first(
        pageCase(k, 'game-1 season 1, its standings on the way', { url: '/games/1/seasons/1', edit: (c) => c.latency(SLOW) }, () => []),
        answers('the first answers'),
        answers('the next'),
        answers('and the next'),
        answers('and one more'),
      ),
    );
    const between = ['the first answers', 'the next', 'and the next', 'and one more'].map((f) => words(run, f));
    // "Computing standings… 0/2 rounds", then 1/2: the count is written while the request is out, and shows
    expect(between.some((w) => /Computing standings…\| \|\d\|\/\|2\| rounds/.test(w))).toBe(true);
    expect(words(run, 'open')).not.toContain('Computing standings…');
    noneBroke(run);
  });

  it("back to All from a round, with the shown round's field asked again: the standings at once", async () => {
    const run = await playing(
      pageCase(k, 'game-1 season 1, a round then All', { url: '/games/1/seasons/1' }, (world) => [
        step('round 1', () => press(find('button', 'R1', { prefix: true }))),
        // All shows the latest round on the map, round 2: another field to ask for, and it takes its time
        now("all, round 2's submissions on the way", () => {
          world().control.latency(SLOW, ROUND_FIELD);
          press(find('button', 'All'));
        }),
        step('the submissions in', () => {}),
      ]),
    );
    expect(words(run, 'round 1')).toContain('Round |1| results');
    const all = words(run, "all, round 2's submissions on the way");
    expect(run.log.some((l) => l.startsWith('request GET /official/submissions/game/1/round/2 network'))).toBe(true);
    expect(all).toContain('Standings|PL');
    expect(all).not.toContain('Round |1| results');
    expect(all).not.toContain('Loading round…');
    noneBroke(run);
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

  it('the tab says "Player" while the player is out, then their name', async () => {
    // The player's three requests wait on each other on purpose (PlayerPage.tsx says why).
    allowSolidDiagnostics('ASYNC_WATERFALL');
    const run = await playing(
      first(
        pageCase(k, 'player-a, their title while they load', { url: '/games/players/100000000000000001', edit: (c) => c.latency(SLOW) }, () => [logTitle()]),
        look('the title meanwhile', () => document.title),
      ),
    );
    expect(seen(run, 'the title meanwhile')).toBe("Player · Games · Cellery's TPG Tools");
    expect(run.log).toContain("document.title player-a · Games · Cellery's TPG Tools");
    noneBroke(run);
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

  it('leaving the explorer while it plays stops the play: its timer is cleared, and nothing moves the next page', async () => {
    const run = await playing(
      pageCase(k, 'the explorer, left while it plays', { url: SEASON }, () => [
        now('play', () => press(one('button[aria-label="Play the season"]'))),
        step('leave for the games', () => press(one('header a[href="/games"]'))),
        logLocation('after leaving'),
        // what was the play's timer, were it still there, would step the round on, in the next page's URL
        now('a tick', () => tickIntervals()),
        logLocation('after a tick'),
      ]),
    );
    const started = run.log.indexOf('setInterval 1800');
    expect(started).toBeGreaterThanOrEqual(0);
    expect(run.log.indexOf('clearInterval')).toBeGreaterThan(started);
    expect(run.log.filter((l) => l.startsWith('location '))).toEqual(['location /games', 'location /games']);
    expect(words(run, 'a tick')).toContain('TravelPicsGame');
    noneBroke(run);
  });

  it('a table opens on the sort its link carries', async () => {
    const firstCell = () => document.querySelector('table.lb-table tbody tr td')?.textContent?.trim() ?? '';
    const sortOf = () => document.querySelector('table.lb-table th[aria-sort]')?.getAttribute('aria-sort') ?? 'none';
    const linked = await playing(
      pageCase(k, 'the rounds, linked with a sort', { url: `${SEASON}/stats?t=rounds&sort=rounds.n.desc` }, () => [
        look('the table', () => `${firstCell()} ${sortOf()}`),
      ]),
    );
    expect(seen(linked, 'the table')).toBe('R5 descending');
    const plain = await playing(
      pageCase(k, 'the rounds, as they open', { url: `${SEASON}/stats?t=rounds` }, () => [look('the table', () => `${firstCell()} ${sortOf()}`)]),
    );
    expect(seen(plain, 'the table')).toBe('R1 ascending');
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

  // An action asks for the queue again. What the action itself did shows when its own request answers,
  // not when the queue does: the queue may be slow, or never answer.
  it('with the queue never answering again: a row is back when its action answers, the next row shows busy and then its failure, and the page goes on', async () => {
    const run = await playing(
      pageCase(k, '/admin, the queue asked again and never answering', { url: '/admin', who: 'admin' }, (world) => [
        now('approve Pending Cup', () => {
          world().control.latency('never', LISTING);
          press(find('button', 'Approve', { within: adminRow('Pending Cup') }));
        }),
        look('after the approve', () => `${buttonsOf('Pending Cup')} | ${redLines()}`),
        // the next row's action takes its time, and fails
        now('hide Spring Cup, its answer held', () => {
          world().control.latency(SLOW, MODERATE);
          world().control.fail(MODERATE, { status: 500, body: { error: 'Moderation failed' } });
          press(find('button', 'Hide', { within: adminRow('Spring Cup') }));
        }),
        look('while the hide is out', () => buttonsOf('Spring Cup')),
        now('hide Spring Cup again', () => press(find('button', 'Hide', { within: adminRow('Spring Cup') }))),
        now('the hide answers: 500', () => release()),
        look('after the failure', () => `${buttonsOf('Spring Cup')} | ${redLines()}`),
        // and a third action goes through
        now('feature Winter Cup', () => {
          world().control.clearFaults();
          world().control.clearLatency();
          world().control.latency('never', LISTING);
          press(find('button', 'Feature', { within: adminRow('Winter Cup') }));
        }),
        look('after the feature', () => `${buttonsOf('Winter Cup')} | ${redLines()}`),
      ]),
    );
    // the approve went through and the queue was asked again: the row's buttons are back, the list as it was
    expect(times(run, 'request POST /admin/listing/pending-cup 200')).toBe(1);
    expect(seen(run, 'after the approve')).toBe('Approve, Feature, Hide, End | ');
    expect(words(run, 'approve Pending Cup')).toContain('Pending |(1)|Pending Cup');
    // the next row is busy while its own request is out, and can't be pressed twice
    expect(seen(run, 'while the hide is out')).toBe('Feature (off), Hide (off), Clear (off), End (off)');
    expect(run.log.filter((l) => l.startsWith('request POST /admin/listing/spring-cup'))).toHaveLength(1);
    // its failure shows as soon as it answers, and its buttons are back
    expect(seen(run, 'after the failure')).toBe('Feature, Hide, Clear, End | 500 — {"error":"Moderation failed"}');
    // the page goes on: another action, its row back, the last failure's line gone
    expect(times(run, 'request POST /admin/listing/winter-cup 200')).toBe(1);
    expect(seen(run, 'after the feature')).toBe('Feature, Hide, Clear, Reopen | ');
    noneBroke(run);
  });

  it('the queue asked again and failing: its line in place of the list, as on a first load', async () => {
    const run = await playing(
      pageCase(k, '/admin, the queue failing when asked again', { url: '/admin', who: 'admin' }, (world) => [
        step('approve Pending Cup, the queue failing', () => {
          world().control.fail(LISTING, { status: 500, body: { error: 'Listing failed' } });
          press(find('button', 'Approve', { within: adminRow('Pending Cup') }));
        }),
      ]),
    );
    expect(words(run, 'open')).toContain('Pending |(1)|Pending Cup');
    const after = words(run, 'approve Pending Cup, the queue failing');
    expect(after).toContain('CommunityApiError: Admin listing failed: 500');
    expect(after).not.toContain('Pending Cup');
    noneBroke(run);
  });

  it('signing in on the page: nothing under the header until the queue is in, then the queue', async () => {
    const run = await playing(
      pageCase(k, '/admin, the dev sign-in with the queue slow', { url: '/admin', backend: 'mock' }, (world) => [
        now('continue as the tester, the queue on its way', () => {
          world().control.latency(SLOW, LISTING);
          press(find('button', 'Continue as Tester (dev)'));
        }),
        step('the queue in', () => {}),
      ]),
    );
    expect(words(run, 'continue as the tester, the queue on its way')).toBe(
      'Games page moderation|Listing requests for the |Games overview| — approve, feature or hide. End any game a host left running.',
    );
    expect(words(run, 'the queue in')).toContain('Pending |(1)|Pending Cup');
    noneBroke(run);
  });

  it('End by slug keeps the slug in its box when it fails, and clears it when it goes through', async () => {
    const run = await playing(
      pageCase(k, '/admin, End by slug failing', { url: '/admin', who: 'admin' }, (world) => [
        step('end list-cup, which fails', () => {
          world().control.fail(STATUS, { status: 500, body: { error: 'Status failed' } }, { times: 1 });
          typeIn(slugBox(), 'list-cup');
          press(find('button', 'End', { within: bySlug() }));
        }),
        look('after the failure', () => `${slugBox().value} | ${redLines()}`),
        step('end list-cup again', () => press(find('button', 'End', { within: bySlug() }))),
        look('after it went through', () => `${slugBox().value} | ${redLines()}`),
      ]),
    );
    expect(seen(run, 'after the failure')).toBe('list-cup | 500 — {"error":"Status failed"}');
    expect(seen(run, 'after it went through')).toBe(' | ');
    noneBroke(run);
  });
});
