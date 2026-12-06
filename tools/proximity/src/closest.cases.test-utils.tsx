// The golden cases for the classic Closest (/closest/single, /closest/multi, /closest/group), played
// against their recording by closest.equivalence.test.tsx. A case uses only DOM events, the storage, the
// router's URL and the world (closest.world.test-utils.ts says what the page reads there;
// closest.probes.test-utils.tsx what the map and five widgets write down).
//
// Each case mounts the page in a router at its URL, over a fresh world, after the stores are put back as
// a page load finds them (`reset`: the stores live as long as the tab, so a case must not see the last
// one's). Its steps type, click and choose, then wait until the page is quiet (`settle`:
// held timers fired, no fetch or strategy run on its way). The cases cover each mode, a strategy run
// and its two modals, the map's layers and their menu, the context menu's actions, the shared links
// (targets, players by name and by points, the view, style and projection, the filter and the
// overlay), and every display choice read back from storage.
import { encodeURLState } from '@tpg-kit/links';
import { createRouter, memoryHistory } from '@solidjs/router';
import type { JSX } from '@solidjs/web';
import { onCleanup } from 'solid-js';
import { $, $$, type Case, click, key, type Log, play, type Run, type SerialiseOptions, type Step, typeInto } from '../../../tooling/vitest/equiv.test-utils';
import {
  AREA_MID,
  install,
  LINE_END,
  quietly,
  SECOND_TARGET,
  type Setup,
  setSettings,
  settle,
  STORED_GROUPS,
  STORED_PLAYERS,
  TARGET,
} from './closest.world.test-utils';

// biome-ignore lint/suspicious/noExplicitAny: the page and its modules are taken as they are.
type Any = any;

/** What a test provides: the page, what it wraps it in (the site's services), and its stores (to put back between cases). */
export interface Kit {
  Closest: (props: Any) => JSX.Element;
  Frame: (props: { children: JSX.Element }) => JSX.Element;
  stores: { closest: Any; targets: Any; polygonFilter: Any; kmlOverlay: Any };
}

const flush = () => new Promise<void>((r) => setTimeout(r, 0));

/**
 * Put the stores back as a page load finds them, then play the case. The stores write the
 * storage as they reset; play() clears it after, before the case's seed goes in. The empty target the
 * reset leaves gets the id `reset-1` (the world pins the ids from there on). `opts` is play()'s (the
 * equivalence test resolves the theme's tokens).
 */
export async function playCase(k: Kit, c: Case, opts: SerialiseOptions = {}): Promise<Run> {
  const { closest, targets, polygonFilter, kmlOverlay } = k.stores;
  const had = Object.getOwnPropertyDescriptor(crypto, 'randomUUID');
  let n = 0;
  Object.defineProperty(crypto, 'randomUUID', { configurable: true, writable: true, value: () => `reset-${++n}` });
  try {
    closest.resetClosest();
    closest.setSingleIgnoredPoints(new Set());
    closest.setAntipodeRadius(5);
    closest.setShowAntipodeZone(true);
    closest.setMode('single');
    targets.closestTargets.clearTargets();
    targets.closestTargets.setTargetMode('point');
    targets.closestTargets.setCircleRadius(500);
    polygonFilter.clearPolygonFilter();
    polygonFilter.setPolygonFilterMode('inside');
    kmlOverlay.clearKml();
  } finally {
    if (had) Object.defineProperty(crypto, 'randomUUID', had);
    else delete (crypto as { randomUUID?: unknown }).randomUUID;
  }
  await flush();
  return play(c, opts);
}

// ── steps ──

/** A step that does something, then waits until the page is quiet. */
const step = (name: string, act: (log: Log) => unknown): Step => ({
  name,
  act: async (log) => {
    await act(log);
    await settle();
  },
});

const words = (e: Element) => (e.textContent ?? '').replace(/\s+/g, ' ').trim();
/** The one element matching `selector` whose words are `text` (or start with it). */
function find(selector: string, text: string, prefix = false, within: Element = document.body): HTMLElement {
  const all = [...within.querySelectorAll(selector)].filter((e) => (prefix ? words(e).startsWith(text) : words(e) === text));
  if (all.length !== 1) throw new Error(`${all.length} ${selector} with the words ${JSON.stringify(text)}${prefix ? '…' : ''}`);
  return all[0] as HTMLElement;
}
const press = (text: string, prefix = false) => step(`click "${text}"`, () => click(find('button', text, prefix)));
const choose = (el: Element | null, value: string) => {
  if (!el) throw new Error(`nothing to choose ${value} in`);
  (el as HTMLInputElement).value = value;
  el.dispatchEvent(new Event('change', { bubbles: true }));
};
/** The probe's menu: a sub-setting's control ("contour:Mode"). */
const sub = (name: string) => $(`[data-probe-sub="${name}"]`);
const layerSwitch = (id: string) => step(`the ${id} layer`, () => click(find('button', `layer ${id}`)));
const typeTarget = (value: string, which = 'target: type #1') =>
  step(`${which.replace('target: ', '')}: ${value}`, () => {
    typeInto($('[data-probe="target-input"]'), value);
    click(find('button', which));
  });
/** A leaderboard row (1-based), as a person clicks it. */
const row = (n: number) =>
  step(`leaderboard row ${n}`, () => {
    const rows = $$('div.cursor-pointer.rounded-lg').filter((e) => e.classList.contains('px-2') && e.classList.contains('py-1.5'));
    click(rows[n - 1] ?? null);
  });
/** A team's row in the Teams card: its header, the clickable line with the team's name. */
function teamRow(name: string): HTMLElement {
  const all = $$('div.cursor-pointer').filter((d) => [...d.children].some((c) => c.tagName === 'SPAN' && c.classList.contains('flex-1') && words(c) === name));
  if (all.length !== 1) throw new Error(`${all.length} team rows named ${name}`);
  return all[0] as HTMLElement;
}
const escape = step('Escape', () => document.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true })));
const title = (): Step => ({ name: 'the title', act: (log) => log(`document.title ${document.title}`) });
/** The export buttons (ExportButtons' copy and download), in km, then again in miles. */
const byTitle = (t: string) =>
  step(`click [title="${t}"]`, () => {
    const all = $$(`button[title="${t}"]`);
    if (all.length !== 1) throw new Error(`${all.length} buttons titled ${t}`);
    click(all[0]);
  });
const exportsInKmThenMiles = [
  byTitle('Copy to clipboard'),
  byTitle('Download as TSV'),
  step('the unit: miles', () => setSettings({ distanceUnit: 'miles' })),
  byTitle('Copy to clipboard'),
  byTitle('Download as TSV'),
];

const targetsSeed = (...inputs: string[]) => JSON.stringify(inputs.map((input, i) => ({ id: `stored-target-${i + 1}`, input, lineEndInput: '' })));

function pageCase(
  k: Kit,
  id: string,
  url: string,
  steps: Step[],
  opts: { seed?: Record<string, string>; setup?: Setup; viewport?: 'desktop' | 'phone' } = {},
): Case {
  return {
    id,
    seed: opts.seed,
    viewport: opts.viewport,
    view: (log: Log) => {
      const world = install(opts.setup ?? {}, log);
      onCleanup(() => world.restore());
      const Page = k.Closest;
      // The page is the router's layout, as the recording mounted it: whatever the URL, it is what shows.
      const Router = createRouter({ routes: [{ path: '*all', component: () => null }], history: memoryHistory(url) });
      return (
        <Router>
          {() => (
            <k.Frame>
              <Page />
            </k.Frame>
          )}
        </Router>
      );
    },
    steps: [step('open', () => {}), ...steps],
  };
}

// ── the links ──

const CIRCLE_LINK = encodeURLState({
  targets: { type: 'c', entries: [[48.8566, 2.3522, 300]] },
  playerNames: ['player-l', 'player-m', 'player-z'],
  view: { lat: 46.5, lng: 6.5, zoom: 5 },
  style: 'satellite',
  projection: 'globe',
  layers: { voronoi: true },
  filter: { mode: 'o', mid: AREA_MID },
  overlay: { mid: AREA_MID },
});
const NAME_LINK = encodeURLState({ targets: { type: 'p', entries: [[48.8566, 2.3522]] }, playerNames: ['player-l'] });
const MISSING_LINK = encodeURLState({ playerNames: ['player-y'] });
const POINTS_LINK = encodeURLState({
  targets: { type: 'l', entries: [[48.8566, 2.3522, 50.8503, 4.3517]] },
  players: [
    {
      name: 'player-n',
      points: [
        { lat: 45.1, lng: 5.2 },
        { lat: 47.3, lng: 9.1 },
      ],
    },
    { name: 'player-o', points: [{ lat: 51.2, lng: 3.3 }] },
  ],
});

// ── the cases ──

export function cases(k: Kit): Case[] {
  return [
    pageCase(k, 'single: a dataset against a point target; rows selected; the layers and their settings; a point ignored and back', '/closest/single', [
      typeTarget(TARGET),
      press('picker: load dataset-a'),
      title(),
      row(1),
      row(3),
      row(3),
      step('paths: All', () => click(sub('paths:All'))),
      layerSwitch('voronoi'),
      press('right-click single-voronoi cell 1'),
      press('map: close the menu'),
      press('right-click single-points'),
      press('map: ignore the point'),
      step('points: Show ignored', () => click(sub('points:Show ignored'))),
      step('points: Show ignored again', () => click(sub('points:Show ignored'))),
      press('right-click single-points-ignored'),
      press('map: unignore the point'),
      press('map: add to the dataset'),
      layerSwitch('contour'),
      step('contour: manual', () => choose(sub('contour:Mode'), 'manual')),
      step('contour: 800 km', () => choose(sub('contour:Distance'), '800')),
      step('voronoi: 60 %', () => choose(sub('voronoi:Opacity %'), '60')),
      step('antipode: 10 km', () => choose(sub('antipode:Radius'), '10')),
      step('land only', () => click($('[data-probe-setting="landOnly"]'))),
      step('P: add a point by hand', () => key(document.body, 'p')),
      press('Cancel'),
      layerSwitch('antipode'),
      layerSwitch('voronoi'),
    ]),
    pageCase(
      k,
      'single: line and circle targets, a second target, a target picked on the map and set from the menu',
      '/closest/single',
      [
        press('picker: load dataset-b'),
        press('target: line'),
        typeTarget(LINE_END, 'target: type the line end #1'),
        press('target: circle'),
        press('target: radius 250'),
        press('target: point'),
        press('target: add'),
        typeTarget(SECOND_TARGET, 'target: type #2'),
        row(2),
        press('target: pick #1 on the map'),
        press('map: click'),
        press('target: pick #1 on the map'),
        escape,
        press('map: set the target here'),
        press('target: remove the last'),
        press('target: clear'),
      ],
      { seed: { tpg_closest_targets: targetsSeed(TARGET) } },
    ),
    pageCase(
      k,
      'multi: four players from storage, the leaderboard, a marker clicked, a point right-clicked, the Voronoi and the layers off',
      '/closest/multi',
      [
        press('click multi-closest-markers #2'),
        press('right-click multi-player-points group 2'),
        press('map: close the menu'),
        layerSwitch('voronoi'),
        press('right-click multi-voronoi cell 1'),
        row(1),
        layerSwitch('points'),
        layerSwitch('paths'),
        layerSwitch('target'),
      ],
      { seed: { tpg_closest_players: STORED_PLAYERS, tpg_closest_targets: targetsSeed(TARGET) } },
    ),
    pageCase(
      k,
      'group: three teams from storage, the views, a member disabled, my team and the strategy, its two modals, the algorithm',
      '/closest/group',
      [
        step('open team-a', () => click(teamRow('team-a'))),
        step('disable its first member', () => click(teamRow('team-a').parentElement!.querySelector('button[title="Click to disable"]'))),
        press('Grouped per team'),
        row(2),
        press('All players'),
        press('Best per team'),
        press('click group-closest-stored-team-b'),
        step('team-a is mine', () => click(teamRow('team-a').querySelector('button[title="Mark as your team"]'))),
        press('How does this suggestion work?', true),
        press('Technical'),
        escape,
        press('Show simulation details', true),
        escape,
        step('monte carlo', () => choose($$('select').find((s) => (s as HTMLSelectElement).title.startsWith('deep =')) ?? null, 'monteCarlo')),
        step('deep again', () => choose($$('select').find((s) => (s as HTMLSelectElement).title.startsWith('deep =')) ?? null, 'deep')),
        step('3 iterations', () => choose($('input[type="number"][max="50"]'), '3')),
        step('enable the member again', () => click(teamRow('team-a').parentElement!.querySelector('button[title="Click to enable"]'))),
        step('team-a is no longer mine', () => click(teamRow('team-a').querySelector('button[title="This is your team — click to unmark"]'))),
        press('Manage Teams'),
        press('teams: close'),
      ],
      { seed: { tpg_closest_groups: STORED_GROUPS, tpg_closest_targets: targetsSeed(TARGET) } },
    ),
    pageCase(
      k,
      'group: no teams and no target yet; the team manager opened and closed; a target typed; the Teams card folded; the classic note hidden',
      '/closest/group',
      [
        press('Manage Teams'),
        press('teams: close'),
        typeTarget(TARGET),
        step('fold the Teams card', () => click(find('h3', 'Teams'))),
        step('hide the classic note', () => click($('button[title="Hide this note"]'))),
      ],
    ),
    pageCase(
      k,
      'a link on multi: a circle target, players by name (one missing), the view, style, projection, Voronoi, filter and overlay',
      `/closest/multi${CIRCLE_LINK}`,
      [press('Apply Selected'), step('dismiss the notice', () => click($('button[title="Dismiss"]'))), layerSwitch('voronoi')],
    ),
    pageCase(k, 'a link on single: a player by name, loaded through the picker', `/closest/single${NAME_LINK}`, [
      press('Apply Selected'),
      press('picker: load the requested player'),
    ]),
    pageCase(k, 'a link on single with a name the directory lacks: the notice', `/closest/single${MISSING_LINK}`, [press('Apply Selected')]),
    pageCase(k, 'a link on group: a line target and two players by their points, as a new team', `/closest/group${POINTS_LINK}`, [
      press('Apply Selected'),
      step('open the new team', () => click(teamRow('Team 1'))),
    ]),
    pageCase(k, 'a link dismissed without applying it', `/closest/multi${NAME_LINK}`, [press('Dismiss')]),
    pageCase(
      k,
      'stored choices: every display key read back, the opacity clamped, a bad iteration count ignored, monte carlo, a team open',
      '/closest/group',
      [press('Grouped per team')],
      {
        seed: {
          tpg_closest_groups: STORED_GROUPS,
          tpg_closest_targets: targetsSeed(TARGET),
          tpg_closest_target_mode: JSON.stringify({ mode: 'circle', circleRadius: 120 }),
          tpg_closest_antipode: JSON.stringify({ radius: 20, showZone: false }),
          closest_show_target: 'false',
          closest_show_points: 'false',
          closest_show_paths: 'false',
          closest_show_all_paths_v2: 'true',
          closest_show_ignored_points: 'false',
          closest_show_voronoi: 'true',
          closest_voronoi_opacity: '400',
          closest_show_contour: 'true',
          closest_contour_mode: 'manual',
          closest_contour_manual_dist: '1200',
          closest_group_view: 'all',
          closest_group_team_expanded: JSON.stringify(['stored-team-b']),
          closest_strategy_max_iterations: '99',
          closest_strategy_algorithm: 'monteCarlo',
        },
      },
    ),
    pageCase(
      k,
      'single: the closest points copied and downloaded, in km and then in miles',
      '/closest/single',
      [press('picker: load dataset-a'), ...exportsInKmThenMiles],
      {
        seed: { tpg_closest_targets: targetsSeed(TARGET) },
      },
    ),
    pageCase(k, 'multi: the leaderboard copied and downloaded, in km and then in miles', '/closest/multi', exportsInKmThenMiles, {
      seed: { tpg_closest_players: STORED_PLAYERS, tpg_closest_targets: targetsSeed(TARGET) },
    }),
    // The classic note hidden on an earlier visit stays hidden.
    pageCase(k, 'group: the classic note hidden on an earlier visit: not shown', '/closest/group', [], {
      seed: { tpg_classic_note_dismissed: '1' },
    }),
    pageCase(k, 'on a phone: single mode with a dataset', '/closest/single', [press('picker: load dataset-b'), step('a moment', () => quietly())], {
      seed: { tpg_closest_targets: targetsSeed(TARGET) },
      viewport: 'phone',
    }),
  ];
}
