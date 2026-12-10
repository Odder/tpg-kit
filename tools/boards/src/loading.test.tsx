// What the board shows while its requests are on their way, and when one fails. The goldens can't say:
// over the mock every request answers within the page's first turn, so their first frame is the board
// already loaded. Here the mock's network has a latency (a held timer a request, which the cases' world
// fires when a step says so), and each case reads the page before the answers, between them and after:
// the loading line where it belongs, what stays on screen while the live poll and a republished board are
// on their way, and what a failure leaves. The Rules tab's renderer and the 5K tracker's place lookup
// aren't the network's: this file holds those two itself.
import { beforeAll, describe, expect, it, vi } from 'vitest';
import { type Case, play, type Run, type Step } from '../../../tooling/vitest/equiv.test-utils';
import { LAND_LIVE, SCORED } from './board.cases.test-utils';
import { ATLAS } from './board.tabs.cases.test-utils';
import { VERIFY } from './boards.site.test-utils';
import { all, CLOCK, fireLong, PARIS, patchBoard, release, withBoards, withLiveRound } from './boards.world.test-utils';
import { button, goTo, type Kit, logTitle, now, one, pageCase, poll, press, step } from './cases.test-utils';
import { CHANNELS, onTheTestSite, portKit } from './equivalence.test-utils';
import { Leaderboard } from './Leaderboard';

/** What this file holds back itself: the Rules tab's renders and the 5K tracker's lookups, each let go or failed by a step. */
const held = vi.hoisted(() => ({
  renders: null as null | { done: () => void; fail: (e: unknown) => void }[],
  lookups: null as null | { done: () => void; fail: (e: unknown) => void }[],
}));

vi.hoisted(() => {
  vi.useFakeTimers({ toFake: ['Date'] });
  vi.setSystemTime(Date.UTC(2030, 2, 14, 12, 0, 0));
});
vi.mock('@tpg-kit/shell/api', async () => (await import('./boards.mocks.test-utils')).apiMock());
vi.mock('@tpg-kit/shell/auth', async (o) => (await import('./boards.mocks.test-utils')).authMock(await o()));
vi.mock('@tpg-kit/shell/sources', async (o) => (await import('./boards.mocks.test-utils')).sourcesMock(await o()));
vi.mock('@tpg-kit/shell/tracker', async (o) => (await import('./boards.mocks.test-utils')).trackerMock(await o()));
vi.mock('@tpg-kit/geo-wasm', async (o) => (await import('./boards.mocks.test-utils')).wasmMock(await o()));
vi.mock('maplibre-gl', async () => (await import('./boards.mocks.test-utils')).maplibreMock());
vi.mock('@tpg-kit/map', async (o) => (await import('./boards.mocks.test-utils')).mapMock(await o()));
vi.mock('@tpg-kit/geocoder', async (o) => (await import('./boards.mocks.test-utils')).geocoderMock(await o()));
// The renderer as the board cases' probe (the Markdown handed back in a <pre>), answering when a case lets it.
vi.mock('@tpg-kit/shell/markdown', async () => {
  const probe = await import('./markdown-probe.test-utils');
  return {
    renderMathMarkdown: (md: string) => {
      const waiting = held.renders;
      if (!waiting) return probe.renderMathMarkdown(md);
      return new Promise<string>((done, fail) => waiting.push({ done: () => void probe.renderMathMarkdown(md).then(done), fail }));
    },
  };
});
// The place lookup as the tabs cases' (places.test-utils.ts), answering when a case lets it.
vi.mock('@tpg-kit/import', async (o) => {
  const places = await import('./places.test-utils');
  type Lookup = typeof places.identifyLocationsBatch;
  const identifyLocationsBatch: Lookup = (coords) => {
    const waiting = held.lookups;
    if (!waiting) return places.identifyLocationsBatch(coords);
    return new Promise((done, fail) => waiting.push({ done: () => void places.identifyLocationsBatch(coords).then(done), fail }));
  };
  return { ...(await o<object>()), identifyLocationsBatch };
});

onTheTestSite([VERIFY]);
// The Scoring page loads lazily; loaded here first, it comes from the module cache, as on a warm page.
// A case that opens it then doesn't depend on how long its first load takes (a cold load once let a
// case pass that a warm page fails).
beforeAll(async () => {
  await import('./leaderboard/ScoringTab');
});

const k: Kit = portKit(Leaderboard);
/** Every request waits (a held timer) until a step lets it go. */
const SLOW = 250;
const LOADING = 'Loading leaderboard…';
const boardsUp = withBoards(SCORED, ATLAS);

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
const playing = (c: Case) => play(c, { channels: CHANNELS });
/** A case with these steps before its "open" (which lets every request answer): the page between two answers. */
const first = (c: Case, ...steps: Step[]): Case => ({ ...c, steps: [...steps, ...(c.steps ?? [])] });
/** The requests on their way answer; what they lead to waits in its turn. */
const answers = (name: string) => now(name, () => release());
/** No frame of a run is the case's own error boundary: the page caught what failed. */
const noneBroke = (run: Run) => expect(run.frames.filter((f) => f.dom.includes('data-probe="error"'))).toEqual([]);
/** The requests a run made between two of its log lines' positions, as the log has them. */
const requests = (run: Run) => run.log.filter((l) => l.startsWith('request '));

describe('a board, opened', () => {
  it('the loading line until the board is in, under the bare title, then the board', async () => {
    const run = await playing(
      first(
        pageCase(k, 'scored-cup while it loads', { url: '/leaderboard/scored-cup', edit: (c) => (boardsUp(c), c.latency(SLOW)) }, () => [logTitle()]),
        logTitle(),
      ),
    );
    expect(words(run, 'mount')).toBe(LOADING);
    expect(words(run, 'the title')).toBe(LOADING);
    expect(words(run, 'open')).toContain('Scored Cup|Public dashboard');
    expect(words(run, 'open')).not.toContain(LOADING);
    expect(run.log.filter((l) => l.startsWith('document.title'))).toEqual([
      "document.title Leaderboard · Cellery's TPG Tools",
      "document.title Scored Cup — Overview · Cellery's TPG Tools",
    ]);
    noneBroke(run);
  });

  it('a board that isn’t there: the loading line, then "Not found"', async () => {
    const run = await playing(pageCase(k, 'no such board, slowly', { url: '/leaderboard/no-such-cup', edit: (c) => c.latency(SLOW) }, () => []));
    expect(words(run, 'mount')).toBe(LOADING);
    expect(words(run, 'open')).toBe('Not found|No leaderboard lives at |/|no-such-cup| — it may be private or unpublished.');
    noneBroke(run);
  });

  it('a board that fails to load says so; Retry shows the loading line again, then the board', async () => {
    const run = await playing(
      pageCase(
        k,
        'the Worker failing, slowly',
        { url: '/leaderboard/open-cup', edit: (c) => (c.latency(SLOW), c.fail('GET /leaderboards/:slug', { status: 500 })) },
        (w) => [
          now('Retry, the answer on its way', () => {
            w().control.clearFaults();
            press(button('Retry'));
          }),
          step('the answer in', () => {}),
        ],
      ),
    );
    expect(words(run, 'mount')).toBe(LOADING);
    expect(words(run, 'open')).toBe('Something broke|Load failed: 500|Retry');
    expect(words(run, 'Retry, the answer on its way')).toBe(LOADING);
    expect(words(run, 'the answer in')).toContain('Open Cup|Public dashboard');
    noneBroke(run);
  });

  it('a members’ board, signed out: the sign-in page; signing in shows the loading line, then the board', async () => {
    const run = await playing(
      pageCase(k, 'spring-cup signed out, slowly', { url: '/leaderboard/spring-cup/table', edit: (c) => c.latency(SLOW) }, (w) => [
        now('player-b signs in, the answer on its way', () => w().signIn('member')),
        step('the answer in', () => {}),
      ]),
    );
    expect(words(run, 'mount')).toBe(LOADING);
    expect(words(run, 'open')).toContain('Sign in to see this board');
    expect(words(run, 'player-b signs in, the answer on its way')).toBe(LOADING);
    expect(words(run, 'the answer in')).toContain('Spring Cup|Public dashboard');
    noneBroke(run);
  });

  it('a .kml link: the board is asked for by its own slug at once, beside its KML', async () => {
    const run = await playing(pageCase(k, 'open-cup.kml, slowly', { url: '/leaderboard/open-cup.kml', edit: (c) => c.latency(SLOW) }, () => []));
    expect(words(run, 'mount')).toBe(LOADING);
    expect(words(run, 'open')).toContain('Open Cup|Public dashboard');
    expect(requests(run).sort()).toEqual(['request GET /leaderboards/open-cup 200', 'request GET /leaderboards/open-cup.kml 200']);
    expect(run.log).toContain('download open-cup.kml from blob:case/1');
    noneBroke(run);
  });
});

describe('from one board to another, its link followed in place', () => {
  it('the loading line, then the other board, with a field strength of its own', async () => {
    const run = await playing(
      pageCase(k, 'scored-cup, then atlas-cup', { url: '/leaderboard/scored-cup/players', edit: boardsUp }, (w) => [
        now('atlas-cup’s link, its answer on the way', () => {
          w().control.latency(SLOW);
          goTo('/leaderboard/atlas-cup/players');
        }),
        step('the answer in', () => {}),
        logTitle(),
      ]),
    );
    expect(words(run, 'open')).toContain('Scored Cup|Public dashboard');
    expect(words(run, 'atlas-cup’s link, its answer on the way')).toBe(LOADING);
    expect(words(run, 'the answer in')).toContain('Atlas Cup|Public dashboard');
    expect(words(run, 'the answer in')).not.toContain('Scored Cup');
    expect(run.log).toContain("document.title Atlas Cup — Players · Cellery's TPG Tools");
    // the field strength ran for each board
    expect(run.log.filter((l) => l === 'initTracker')).toHaveLength(2);
    noneBroke(run);
  });
});

describe('a board in play', () => {
  const SPRING = { url: '/leaderboard/spring-cup', who: 'member' as const };
  /** The posts of the round in play, as two looks at the bot find them. */
  const TWO = [
    { who: 'member' as const, at: { lat: 48.9, lng: 2.4 } },
    { who: 'admin' as const, at: { lat: 49.4, lng: 2.9 } },
  ];
  const THREE = [...TWO, { who: 'owner' as const, at: { lat: 48.86, lng: 2.3 } }];
  /** Half a minute on, with the look's requests still on their way. */
  const looking = (name: string) => now(name, (log) => log(`long timers fired: ${fireLong()}`));

  it('opens as published, and the round in play folds in when the bot’s answer is in: no loading line for it', async () => {
    const run = await playing(
      first(
        pageCase(k, 'spring-cup in play, slowly', { ...SPRING, edit: (c) => c.latency(SLOW) }, () => []),
        answers('the board answered'),
      ),
    );
    expect(words(run, 'mount')).toBe(LOADING);
    // the board as the host published it: four players, round 2 the latest, nothing about a round in play
    expect(words(run, 'the board answered')).toContain('Spring Cup|Public dashboard|·|Live|·|updated |1d ago|Season |1|Standard|4| player|s|Round 2|');
    expect(words(run, 'the board answered')).not.toContain('Updated 0 s ago');
    // the bot's round folded in
    expect(words(run, 'open')).toContain('|Standard|5| player|s|Round 3|');
    expect(words(run, 'open')).toContain('Round 2|· |live|Updated 0 s ago');
    expect(words(run, 'open')).not.toContain(LOADING);
    noneBroke(run);
  });

  it('half a minute later, the same posts: the page stays as it is while the look is on its way and after, and its rows are the ones it had', async () => {
    let row: Element | null = null;
    const run = await playing(
      pageCase(k, 'spring-cup, a quiet look', SPRING, (w) => [
        step('a row to keep an eye on', () => {
          row = one('.lb-row', null, 0);
          w().control.latency(SLOW);
        }),
        looking('the board looks again, the answers on their way'),
        step('the answers in', (log) => log(`the same row, still on the page: ${row === one('.lb-row', null, 0) && row.isConnected}`)),
      ]),
    );
    const before = dom(run, 'a row to keep an eye on');
    expect(before).toContain('Updated 0 s ago');
    expect(dom(run, 'the board looks again, the answers on their way')).toBe(before);
    expect(dom(run, 'the answers in')).toBe(before);
    expect(run.log).toContain('the same row, still on the page: true');
    // it did look: the live feed and the board's version, once each (still on their way when the step
    // logged them), and never the board again
    const after = requests(run).slice(requests(run).indexOf('request GET /leaderboards/spring-cup 200') + 1);
    expect(after.filter((l) => !l.startsWith('request worker'))).toEqual([
      'request GET /leaderboards/spring-cup/live 200',
      'request GET /leaderboards/spring-cup/meta 200',
      'request GET /leaderboards/spring-cup/live network',
      'request GET /leaderboards/spring-cup/meta network',
    ]);
    noneBroke(run);
  });

  it('a post lands at the bot: the next look brings it in, the page as it was until then', async () => {
    const run = await playing(
      pageCase(k, 'spring-cup, a post lands', { ...SPRING, edit: withLiveRound('spring-cup', PARIS, TWO) }, (w) => [
        step('a post lands at the bot', () => {
          withLiveRound('spring-cup', PARIS, THREE)(w().control);
          w().control.latency(SLOW);
        }),
        looking('the board looks again, the answers on their way'),
        step('the answers in', () => {}),
      ]),
    );
    expect(words(run, 'open')).toContain('Closest this round|1|player-b|9.00 km|2|player-d|74.62 km|');
    expect(dom(run, 'the board looks again, the answers on their way')).toBe(dom(run, 'a post lands at the bot'));
    expect(dom(run, 'a post lands at the bot')).toBe(dom(run, 'open'));
    expect(words(run, 'the answers in')).toContain('Closest this round|1|player-a|440 m|2|player-b|9.00 km|3|player-d|74.62 km|');
    expect(words(run, 'the answers in')).not.toContain(LOADING);
    noneBroke(run);
  });

  it('a look that can’t reach the Worker keeps what the page shows; one the Worker refuses takes the round in play away', async () => {
    const run = await playing(
      pageCase(k, 'spring-cup, the live read failing', SPRING, (w) => [
        step('the live read is down', () => w().control.fail('GET /leaderboards/:slug/live', { status: 503 }, { times: 1 })),
        poll('a look that fails'),
        step('the live read is refused', () => w().control.fail('GET /leaderboards/:slug/live', { status: 403 }, { times: 1 })),
        poll('a look that is refused'),
        poll('and a look that answers'),
      ]),
    );
    expect(dom(run, 'a look that fails')).toBe(dom(run, 'open'));
    expect(words(run, 'a look that is refused')).toContain('|Standard|4| player|s|Round 2|');
    expect(words(run, 'a look that is refused')).not.toContain('Updated 0 s ago');
    expect(words(run, 'a look that is refused')).not.toContain('paused');
    expect(dom(run, 'and a look that answers')).toBe(dom(run, 'open'));
    noneBroke(run);
  });

  it('the host republishes: the next look brings the new board in, with no loading line; one that can’t be read leaves the board as it is', async () => {
    const run = await playing(
      pageCase(k, 'spring-cup republished', SPRING, (w) => [
        step('the host republishes, and the board can’t be read', () => {
          patchBoard('spring-cup', { title: 'Spring Cup, again' }, CLOCK)(w().control);
          w().control.fail('GET /leaderboards/:slug', { status: 500 }, { times: 1 });
        }),
        poll('a look that finds a new version it can’t read'),
        step('the host republishes once more', () => {
          patchBoard('spring-cup', { title: 'Spring Cup, round 2 scored' }, CLOCK + 60_000)(w().control);
          w().control.latency(SLOW);
        }),
        looking('the board looks again, the answers on their way'),
        answers('the look answered, the new board on its way'),
        step('the new board in', () => {}),
        logTitle(),
      ]),
    );
    expect(dom(run, 'a look that finds a new version it can’t read')).toBe(dom(run, 'open'));
    expect(run.log).toContain('request GET /leaderboards/spring-cup 500');
    for (const name of ['the board looks again, the answers on their way', 'the look answered, the new board on its way']) {
      expect(words(run, name)).toContain('Spring Cup|Public dashboard');
      expect(words(run, name)).not.toContain(LOADING);
    }
    expect(words(run, 'the new board in')).toContain('Spring Cup, round 2 scored|Public dashboard');
    expect(words(run, 'the new board in')).toContain('Round 2|· |live|Updated 0 s ago');
    expect(run.log).toContain("document.title Spring Cup, round 2 scored — Overview · Cellery's TPG Tools");
    noneBroke(run);
  });

  it('a republish that takes the open tab away (the host hides Scoring): the board falls back to its first page, nothing thrown', async () => {
    const run = await playing(
      pageCase(
        k,
        'land-live-cup, its Scoring tab hidden',
        { url: '/leaderboard/land-live-cup/scoring', who: 'member', edit: all(withBoards(LAND_LIVE), withLiveRound(LAND_LIVE.slug, PARIS, TWO)) },
        (w) => [
          step('the host republishes without the Scoring page', () =>
            patchBoard(LAND_LIVE.slug, { scoring: undefined, hiddenTabs: ['scoring'] }, CLOCK)(w().control),
          ),
          poll('a look that finds the new board'),
        ],
      ),
    );
    expect(words(run, 'open')).toContain('How points work');
    expect(words(run, 'a look that finds the new board')).not.toContain('How points work');
    expect(words(run, 'a look that finds the new board')).toContain('Overall standings');
    expect(words(run, 'a look that finds the new board')).not.toContain('|Scoring|');
    noneBroke(run);
  });

  it('a look still on its way when the page is left: its answers land on nothing, and it asks for nothing more', async () => {
    const run = await playing(
      pageCase(k, 'spring-cup, left while it looks', SPRING, (w) => [
        step('the host republishes', () => {
          patchBoard('spring-cup', { title: 'Spring Cup, again' }, CLOCK)(w().control);
          w().control.latency(SLOW);
        }),
        looking('the board looks again, the answers on their way'),
        now('the page is left', () => goTo('/elsewhere')),
        step('the answers land', () => {}),
      ]),
    );
    expect(words(run, 'the answers land')).toBe('/elsewhere');
    // the look's answers came in after the page was left: they found the new version, and the board wasn't
    // asked for again (it was once, as the page opened)
    expect(requests(run).filter((l) => l.startsWith('request GET /leaderboards/spring-cup/meta'))).toHaveLength(2);
    expect(requests(run).filter((l) => /^request GET \/leaderboards\/spring-cup /.test(l))).toEqual(['request GET /leaderboards/spring-cup 200']);
    noneBroke(run);
  });

  it('a board that stops being live: the round in play goes with the board that says so, and it stops looking', async () => {
    const run = await playing(
      pageCase(k, 'spring-cup, finished', SPRING, (w) => [
        step('the host finishes the competition', () => patchBoard('spring-cup', { status: 'final' }, CLOCK)(w().control)),
        poll('a look that finds it finished'),
        poll('half a minute after that'),
      ]),
    );
    expect(words(run, 'open')).toContain('Updated 0 s ago');
    expect(words(run, 'a look that finds it finished')).toContain('Spring Cup|Public dashboard|·|Final standings|');
    expect(words(run, 'a look that finds it finished')).not.toContain('Updated 0 s ago');
    expect(words(run, 'a look that finds it finished')).toContain('|Standard|4| player|s|Round 2 / 2|');
    // no timer left to fire, and nothing asked
    expect(run.log.filter((l) => l.startsWith('long timers fired'))).toEqual(['long timers fired: 1', 'long timers fired: 0']);
    expect(requests(run).at(-1)).toBe('request GET /leaderboards/spring-cup 200');
    noneBroke(run);
  });
});

describe('the Rules tab', () => {
  const RULES = { url: '/leaderboard/scored-cup/rules', edit: boardsUp };
  const holding = async (c: Case): Promise<Run> => {
    held.renders = [];
    try {
      return await playing(c);
    } finally {
      held.renders = null;
    }
  };

  it('"Rendering rules…" until the renderer answers, then the rules', async () => {
    const run = await holding(
      pageCase(k, 'the rules while they render', RULES, () => [step('the renderer answers', () => held.renders?.splice(0).forEach((r) => r.done()))]),
    );
    expect(words(run, 'open')).toContain('Rendering rules…');
    expect(words(run, 'open')).not.toContain('House rules');
    expect(dom(run, 'the renderer answers')).toContain('"# House rules');
    expect(words(run, 'the renderer answers')).not.toContain('Rendering rules…');
    noneBroke(run);
  });

  it('other rules published while the board is open: "Rendering rules…" again until the renderer answers, then the new rules', async () => {
    const SPRING_RULES = {
      url: '/leaderboard/spring-cup/rules',
      who: 'member' as const,
      edit: patchBoard('spring-cup', { rules: { kind: 'markdown', markdown: '# Spring rules\n\nClosest wins.' } }),
    };
    try {
      const run = await playing(
        pageCase(k, 'spring-cup, other rules published', SPRING_RULES, (w) => [
          step('the host publishes other rules, the renderer slow', () => {
            held.renders = [];
            patchBoard(
              'spring-cup',
              { rules: { kind: 'markdown', markdown: '# Spring rules, again\n\nClosest wins, and a 5K counts twice.' } },
              CLOCK,
            )(w().control);
          }),
          poll('the next look'),
          step('the renderer answers', () => held.renders?.splice(0).forEach((r) => r.done())),
        ]),
      );
      expect(dom(run, 'open')).toContain('"# Spring rules');
      // not the old rules under the new board's masthead: the line, as for the first rules
      expect(words(run, 'the next look')).toContain('Rendering rules…');
      expect(dom(run, 'the next look')).not.toContain('# Spring rules');
      expect(dom(run, 'the renderer answers')).toContain('"# Spring rules, again');
      expect(words(run, 'the renderer answers')).not.toContain('Rendering rules…');
      noneBroke(run);
    } finally {
      held.renders = null;
    }
  });

  it('a renderer that can’t load: an empty panel and a warning, not a broken page', async () => {
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => {});
    try {
      const run = await holding(
        pageCase(k, 'the rules, the renderer failing', RULES, () => [
          step('the renderer fails', () => held.renders?.splice(0).forEach((r) => r.fail(new Error('no renderer')))),
        ]),
      );
      expect(words(run, 'open')).toContain('Rendering rules…');
      expect(words(run, 'the renderer fails')).not.toContain('Rendering rules…');
      expect(words(run, 'the renderer fails')).toContain('Scored Cup|Public dashboard');
      expect(dom(run, 'the renderer fails')).toContain('class="lb-prose"');
      expect(warn.mock.calls.map((c) => c[0])).toContain('[boards] the rules failed to render:');
      noneBroke(run);
    } finally {
      warn.mockRestore();
    }
  });
});

describe('the 5K tracker', () => {
  const FIVEK = { url: '/leaderboard/atlas-cup/fivek', edit: boardsUp };
  const holding = async (c: Case): Promise<Run> => {
    held.lookups = [];
    try {
      return await playing(c);
    } finally {
      held.lookups = null;
    }
  };

  it('the hits at once, without their places; the places and the countries fill in when the lookup answers', async () => {
    const run = await holding(
      pageCase(k, 'the 5Ks while their places load', FIVEK, () => [step('the lookup answers', () => held.lookups?.splice(0).forEach((r) => r.done()))]),
    );
    // each hit with the location its round was baked with, where it has one
    expect(words(run, 'open')).toContain('|1|player-a|R|1| · Left bank| · Paris|36 m|5K|');
    expect(words(run, 'open')).toContain('|3|player-c|R|2| · Via Appia|44 m|5K|');
    expect(words(run, 'open')).not.toContain('Where the 5Ks land');
    // then where each landed, and the countries under the list
    expect(words(run, 'the lookup answers')).toContain('|1|player-a|R|1| · Left bank| · 🇫🇷 France, Île-de-France|36 m|5K|');
    expect(words(run, 'the lookup answers')).toContain('|3|player-c|R|2| · Via Appia| · 🇮🇹 Italy, Lazio|44 m|5K|');
    expect(words(run, 'the lookup answers')).toContain('Where the 5Ks land|4| countr|ies| · by submission|');
    noneBroke(run);
  });

  it('a lookup that fails: the hits stay as they are, and a warning', async () => {
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => {});
    try {
      const run = await holding(
        pageCase(k, 'the 5Ks, the lookup failing', FIVEK, () => [
          step('the lookup fails', () => held.lookups?.splice(0).forEach((r) => r.fail(new Error('no boundaries')))),
        ]),
      );
      expect(dom(run, 'the lookup fails')).toBe(dom(run, 'open'));
      expect(warn.mock.calls.map((c) => c[0])).toContain('[boards] the 5Ks’ places failed to load:');
      noneBroke(run);
    } finally {
      warn.mockRestore();
    }
  });
});
