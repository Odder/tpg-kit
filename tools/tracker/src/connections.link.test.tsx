// A shared Connections link opened before the tracker data is in. On a fresh tab the page mounts
// before the stored data loads (the shell starts the tracker's store without waiting for it), so the
// link's view and players meet the people only later: the common path for a shared link, and one no
// golden case plays (each has the data at mount).
//
// The link is where the page's state starts (connections/state.ts): its view at once, its players
// looked up in the first people there are, in the flush they arrive. These cases open the page with
// no data, let the data land, and read the page and every address it had: the link's view and
// players are what it opens on; a player the data doesn't have is dropped; a tab the visitor picked
// before the data came is kept; and the address never loses the link's players on the way (it is
// written only once there are people, so the empty start never goes over them). None of it draws a
// Solid diagnostic: the shared setup fails a test that does. Taken up by an effect a flush after the
// people, the link drew one (EFFECT_RELAY_TEAR).
import { createRouter, memoryHistory, useLocation } from '@solidjs/router';
import { createEffect } from 'solid-js';
import { describe, expect, it, vi } from 'vitest';
import { pinDefaultLocale } from '../../../packages/explorer/src/golden.test-utils';
import { type Case, click, type Log, play, type Step } from '../../../tooling/vitest/equiv.test-utils';
import { resetTrace } from '../../../ui/map/src/fake-maplibre.test-utils';
import { button, step } from './cases.test-utils';
import { ALIASES, INDEX, LOCALS } from './connections.cases.test-utils';
import { onTheTestSite } from './equivalence.test-utils';
import { probe, resetSeen } from './map-probe.test-utils';
import { portFrame } from './tracker.site.test-utils';
import { install, type Setup, type World } from './tracker.world.test-utils';

/** The tracker's start, held while a case says so: the stored data still on its way, as on a fresh tab. */
const start = vi.hoisted(() => ({ held: false, waiting: [] as (() => void)[] }));
vi.mock('@tpg-kit/shell/tracker', async () => {
  const mock = await (await import('./tracker.mocks.test-utils')).trackerMock();
  return {
    ...mock,
    initTracker: async () => {
      await mock.initTracker();
      if (start.held) await new Promise<void>((done) => start.waiting.push(done));
    },
  };
});
vi.mock('@tpg-kit/shell/settings', async () => (await import('./tracker.mocks.test-utils')).settingsMock());
vi.mock('@tpg-kit/shell/sources', async () => (await import('./tracker.mocks.test-utils')).sourcesMock());
vi.mock('@tpg-kit/import', async (o) => (await import('./tracker.mocks.test-utils')).importMock(await o()));
vi.mock('@tpg-kit/widgets', async (o) => (await import('./tracker.mocks.test-utils')).widgetsMock(await o()));
vi.mock('maplibre-gl', async () => (await import('./tracker.mocks.test-utils')).maplibreMock());
vi.mock('@tpg-kit/map', async (o) => (await import('./tracker.mocks.test-utils')).mapMock(await o()));

const unpin = pinDefaultLocale();
const { default: TrackerConnections } = await import('./TrackerConnections');
onTheTestSite({ unpin, proximity: false });

const Frame = portFrame();
let world: World | null = null;

/**
 * The page at `url` with no data (or a stored list, `seed`), in a router whose every address is
 * logged as it lands (`url …`), then `steps`. The case logs what each `look` step sees.
 */
function cold(url: string, steps: Step[], seed?: Record<string, string>, setup: Setup = {}): Case {
  return {
    id: url,
    seed,
    view: (log: Log) => {
      resetTrace();
      resetSeen();
      probe.props = null;
      probe.map = null;
      world = install({ connections: true, aliases: ALIASES, locals: LOCALS, index: null, ...setup }, log).world;
      const Router = createRouter({ routes: [{ path: '*all', component: TrackerConnections }], history: memoryHistory(url) });
      return (
        <Router>
          {(p) => {
            const location = useLocation();
            createEffect(
              () => `${location.pathname}${location.search}`,
              (at) => {
                log(`url ${at}`);
              },
            );
            return <Frame>{p.children}</Frame>;
          }}
        </Router>
      );
    },
    steps: [step('open', () => {}), ...steps],
  };
}

/** The tracker's data lands: the index, with the tracker's start let go when it was held. */
const lands = (also?: () => void): Step =>
  step('the data lands', () => {
    world!.setIndex(INDEX);
    also?.();
    start.held = false;
    for (const done of start.waiting.splice(0)) done();
  });

/** The tab on show (the one drawn active), the two ends' names, and whether the path tab's chain is there. */
const look = (name: string): Step => ({
  name,
  act: (log) => {
    const tab = [...document.querySelectorAll('button')].find((b) => b.className.includes('bg-accent-blue'))?.textContent ?? 'none';
    const ends = [...document.querySelectorAll('div.text-sm.text-text-primary.truncate')].map((e) => e.textContent).join(' | ');
    log(`${name}: tab ${tab}; ends ${ends || 'none'}`);
  },
});

const urls = (log: string[]) => log.filter((l) => l.startsWith('url '));
const looks = (log: string[]) => log.filter((l) => /: tab /.test(l));

describe('a Connections link opened before the tracker data is in', () => {
  it('a link with a view only: the page opens on that tab once the data lands', async () => {
    const { log } = await play(cold('/tracker/connections?view=islands', [look('no data'), lands(), look('the data in')]));
    // No tabs without the data; the address is the link's until there are people, then the page's.
    expect(looks(log)).toEqual(['no data: tab none; ends none', 'the data in: tab Islands; ends none']);
    expect(urls(log)).toEqual(['url /tracker/connections?view=islands', 'url /tracker/connections?view=islands&within=100&min=10']);
  });

  it('a link with the radius, the minimum and both players: the chain between them, kept through a renumbering', async () => {
    const LINK = '/tracker/connections?within=500&min=5&from=player-o&to=player-j';
    const { log } = await play(
      cold(LINK, [
        look('no data'),
        lands(),
        look('the data in'),
        // An alias change numbers everyone anew: the ends are carried by handle.
        step('an alias change', () => world!.changeAliases((a) => ({ ...a, 'player-a': ['player-b'] }))),
        look('after the aliases'),
      ]),
    );
    expect(looks(log)).toEqual([
      'no data: tab none; ends none',
      'the data in: tab Path; ends Player-O | Player-J',
      'after the aliases: tab Path; ends Player-O | Player-J',
    ]);
    // Every address the page had holds the link's players: the empty start was never written over them.
    expect(urls(log)).toEqual([`url ${LINK}`]);
  });

  it('the data and an alias change in one tick: the link is looked up in the people they make', async () => {
    const LINK = '/tracker/connections?within=500&min=5&from=player-o&to=player-j&view=longest';
    const { log } = await play(
      cold(LINK, [
        lands(() => world!.changeAliases((a) => ({ ...a, 'player-a': ['player-b'] }))),
        look('the data in'),
        step('the Path tab', () => click(button('Path'))),
        look('path'),
      ]),
    );
    expect(looks(log)).toEqual(['the data in: tab Longest; ends none', 'path: tab Path; ends Player-O | Player-J']);
    expect(urls(log)).toEqual([`url ${LINK}`, 'url /tracker/connections?within=500&min=5&from=player-o&to=player-j']);
  });

  it('players the data does not have, and a view that is no tab: dropped, the player it has kept', async () => {
    // player-x has 4 points, under the default minimum of 10: in the tracker, not among the people.
    const { log } = await play(cold('/tracker/connections?view=nope&from=player-x&to=player-c', [lands(), look('the data in')]));
    expect(looks(log)).toEqual(['the data in: tab Path; ends Player-C']);
    expect(urls(log)).toEqual(['url /tracker/connections?view=nope&from=player-x&to=player-c', 'url /tracker/connections?to=player-c&within=100&min=10']);
    const { log: nobody } = await play(cold('/tracker/connections?from=nobody&to=player-zz', [lands(), look('the data in')]));
    expect(looks(nobody)).toEqual(['the data in: tab Path; ends none']);
    expect(urls(nobody)).toEqual(['url /tracker/connections?from=nobody&to=player-zz', 'url /tracker/connections?within=100&min=10']);
  });

  it('a tab the visitor picks before the data lands is the one they keep, with the link’s players', async () => {
    // My list, with tracker players in it, shows the tabs before the tracker's start is done (its
    // players have no points until then), and the people come with the data.
    const seed = {
      tpg_connections_scope: 'custom',
      tpg_connections_roster: JSON.stringify(
        ['player-o', 'player-n', 'player-a', 'player-c', 'player-g', 'player-j'].map((h) => ({ id: `tracker:${h}`, name: h })),
      ),
    };
    start.held = true;
    const LINK = '/tracker/connections?view=islands&from=player-o&to=player-j';
    const { log } = await play(
      cold(
        LINK,
        [
          look('no data'),
          step('the Longest tab', () => click(button('Longest'))),
          look('picked'),
          lands(),
          look('the data in'),
          step('the Path tab', () => click(button('Path'))),
          look('path'),
        ],
        seed,
      ),
    );
    expect(looks(log)).toEqual([
      'no data: tab Islands; ends none',
      'picked: tab Longest; ends none',
      'the data in: tab Longest; ends none',
      'path: tab Path; ends player-o | player-j',
    ]);
    expect(urls(log)).toEqual([
      `url ${LINK}`,
      'url /tracker/connections?view=longest&from=player-o&to=player-j&within=100&min=10',
      'url /tracker/connections?from=player-o&to=player-j&within=100&min=10',
    ]);
  });
});
