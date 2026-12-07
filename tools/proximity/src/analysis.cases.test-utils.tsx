// The golden cases for Analysis (/analysis/proximity, the site's home), played against their recording
// by analysis.equivalence.test.tsx. A case uses only DOM events, the storage, the router's URL and the
// world (analysis.world.test-utils.ts says what the page reads there; analysis.probes.test-utils.tsx
// what the map and three widgets write down).
//
// Each case mounts the page in a router at its URL, over a fresh world, after the stores are put
// back as a page load finds them (`playCase`: the polygon filter and the KML overlay cleared, the setups
// read afresh from what the case stored, sessionStorage included, as a new tab's page load reads them).
// The router has the page's route and the old addresses that redirect to it (the manifest's and the
// site's home), so a case can arrive through a redirect. Its
// steps type, click and choose, then wait until the page is quiet (`settle`: held timers fired, no
// fetch, lookup or Worker reply on its way). Every case logs where the router is as it moves.
//
// The cases cover Closest and Midpoint scoring (a dataset, a pair of lists, rosters of players and
// teams built every way the smart input offers), named setups (new, renamed, switched, duplicated,
// deleted, opened in Classic), a `?s=` share (opened as a new setup, replacing this one, put off, and
// one shared back), classic links (a round, a target with its undo, names the directory lacks), Radius
// and Deadzones through the radius Worker in every style, AddPointDialog, the redirects, every stored
// choice read back, and a phone.
import { encodeURLState } from '@tpg-kit/links';
import { createRouter, memoryHistory, useLocation } from '@solidjs/router';
import type { JSX } from '@solidjs/web';
import { type Component, createEffect, flush as flushSolid, onCleanup } from 'solid-js';
import {
  $,
  $$,
  type Case,
  click,
  key,
  type Log,
  paste,
  play,
  type Run,
  type SerialiseOptions,
  type Step,
  typeInto,
} from '../../../tooling/vitest/equiv.test-utils';
import { encodeLabState, type LabShareState } from './analysis/share';
import { resetMap } from './analysis.probes.test-utils';
import { AREA_MID, install, LINE_END, quietly, SECOND_TARGET, type Setup, settle, TARGET } from './analysis.world.test-utils';

// biome-ignore lint/suspicious/noExplicitAny: the page and its modules are taken as they are.
type Any = any;

/** What a test provides: the page, its wrapper, the redirects to it and how a redirect goes, and the stores a page load finds. */
export interface Kit {
  Analysis: (props: Any) => JSX.Element;
  Frame: (props: { children: JSX.Element }) => JSX.Element;
  /** The old addresses that land on the page: from → to. */
  redirects: Record<string, string>;
  /** A redirect: the shell's. */
  redirectTo: (to: string) => Component;
  stores: { polygonFilter: Any; kmlOverlay: Any; setups: Any };
}

const flush = () => new Promise<void>((r) => setTimeout(r, 0));

/** Put the stores back as a page load finds them, then play the case (`opts` is play()'s). */
export async function playCase(k: Kit, c: Case, opts: SerialiseOptions = {}): Promise<Run> {
  const { polygonFilter, kmlOverlay } = k.stores;
  polygonFilter.clearPolygonFilter();
  polygonFilter.setPolygonFilterMode('inside');
  kmlOverlay.clearKml();
  resetMap();
  await flush();
  return play(c, opts);
}

// ── steps ──

/** A step that does something, then waits until the page is quiet (`quiet`: without firing a held timer). */
const step = (name: string, act: (log: Log) => unknown, quiet = false): Step => ({
  name,
  act: async (log) => {
    await act(log);
    await (quiet ? quietly() : settle());
  },
});

const words = (e: Element) => (e.textContent ?? '').replace(/\s+/g, ' ').trim();
/** The one element matching `selector` whose words are `text` (or start with it). */
function find(selector: string, text: string, prefix = false): HTMLElement {
  const all = [...document.body.querySelectorAll(selector)].filter((e) => (prefix ? words(e).startsWith(text) : words(e) === text));
  if (all.length !== 1) throw new Error(`${all.length} ${selector} with the words ${JSON.stringify(text)}${prefix ? '…' : ''}`);
  return all[0] as HTMLElement;
}
const press = (text: string, prefix = false) => step(`click "${text}"`, () => click(find('button', text, prefix)));
const byTitle = (title: string, nth = 0) =>
  step(`click [${title}]${nth ? ` #${nth + 1}` : ''}`, () => {
    const all = $$(`[title="${title}"]`);
    if (!all[nth]) throw new Error(`no [title="${title}"] #${nth + 1} (${all.length})`);
    click(all[nth]);
  });
const choose = (el: Element | null, value: string) => {
  if (!el) throw new Error(`nothing to choose ${value} in`);
  (el as HTMLInputElement).value = value;
  el.dispatchEvent(new Event('change', { bubbles: true }));
};
/** The probe's menu: a sub-setting's control ("rings:Distance"). */
const sub = (name: string) => $(`[data-probe-sub="${name}"]`);
const set = (name: string, value: string) => step(`${name}: ${value}`, () => choose(sub(name), value));
const toggle = (name: string) => step(`${name} toggled`, () => click(sub(name)));
const layerSwitch = (id: string) => step(`the ${id} layer`, () => click(find('button', `layer ${id}`)));
const typeTarget = (value: string, which = 'target: type #1') =>
  step(`${which.replace('target: ', '')}: ${value}`, () => {
    typeInto($('[data-probe="target-input"]'), value);
    click(find('button', which));
  });
/** The picker probe's button that loads a dataset into list A (or B, or the player editor). */
function loader(list: 'a' | 'b' | 'member', what: string): Element {
  const all = $$('[data-probe="DataSourcePicker"] button').filter((b) => {
    const m = /^picker (\S+): load (.+)$/.exec(words(b));
    if (!m || m[2] !== what) return false;
    return list === 'member' ? m[1] === 'member' : m[1] !== 'member' && m[1].endsWith('_b') === (list === 'b');
  });
  if (all.length !== 1) throw new Error(`${all.length} pickers for list ${list} loading ${what}`);
  return all[0];
}
/** A dataset loaded by the picker probe: list A's (or B's, or the player editor's). */
const load = (list: 'a' | 'b' | 'member', what: string) => step(`picker ${list}: ${what}`, () => click(loader(list, what)));
/** A standings row (1-based), as a person clicks it. */
const row = (n: number) =>
  step(`row ${n}`, () => {
    const rows = $$('div.rounded-lg.border > button.w-full.px-2');
    if (!rows[n - 1]) throw new Error(`no row ${n} (${rows.length})`);
    click(rows[n - 1]);
  });
/** The roster's smart input: opened (its sources load), then typed or pasted into. */
const smart = () => $('input[placeholder^="Add players"]');
const openSmart = step('open the add-players input', () => click(smart()));
/** A row of the smart input's dropdown, by its label (the row takes the click). */
const pick = (label: string, prefix = false) =>
  step(`pick "${label}"`, () => {
    const all = $$('div.fixed *').filter((e) => e.children.length === 0 && (prefix ? words(e).startsWith(label) : words(e) === label));
    if (all.length !== 1) throw new Error(`${all.length} rows labelled ${JSON.stringify(label)}`);
    click(all[0]);
  });
const search = (text: string) => step(`search "${text}"`, () => typeInto(smart(), text));
const pasteIn = (name: string, text: string) => step(`paste ${name}`, () => paste(smart(), text));
const escape = step('Escape', () => document.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true })));
const setupMenu = (nth = 0) => byTitle('Switch setup', nth);

/** Logs where the router is whenever it moves. */
function Where(props: { log: Log }) {
  const location = useLocation();
  createEffect(
    () => `${location.pathname}${location.search}`,
    (at) => {
      props.log(`location ${at}`);
    },
  );
  return null;
}

interface CaseOpts {
  seed?: Record<string, string>;
  /** sessionStorage before the page load (the tab's setup). */
  session?: Record<string, string>;
  setup?: Setup;
  viewport?: 'desktop' | 'phone';
  /** Open without firing the held timers (a toast that times out). */
  quietOpen?: boolean;
}

/** The page at `url`, opened, then the steps: what every case here is, and what a test of its own plays. */
export function pageCase(k: Kit, id: string, url: string, steps: Step[], opts: CaseOpts = {}): Case {
  return {
    id,
    seed: opts.seed,
    viewport: opts.viewport,
    before: () => {
      sessionStorage.clear();
      for (const [key, v] of Object.entries(opts.session ?? {})) sessionStorage.setItem(key, v);
      k.stores.setups.__resetForTests();
      // the page mounts next and must find the setups read: a write shows at Solid's flush
      flushSolid();
    },
    view: (log: Log) => {
      const world = install(opts.setup ?? {}, log);
      onCleanup(() => world.restore());
      const Router = createRouter({
        routes: [
          ...Object.entries(k.redirects).map(([from, to]) => ({ path: from, component: k.redirectTo(to) })),
          { path: '/analysis/proximity', component: k.Analysis },
          { path: '*all', component: () => <p>elsewhere</p> },
        ],
        history: memoryHistory(url),
      });
      return (
        <Router>
          {(p) => (
            <k.Frame>
              <Where log={log} />
              {p.children}
            </k.Frame>
          )}
        </Router>
      );
    },
    steps: [step('open', () => {}, opts.quietOpen), ...steps],
  };
}

// ── the links ──

const P = (lat: number, lng: number, d?: string): [number, number, string?] => (d ? [lat, lng, d] : [lat, lng]);
const share = (state: Omit<LabShareState, 'v'>) => `?s=${encodeLabState({ v: 1, ...state } as LabShareState)}`;

/** A closest setup: two targets, a player by reference, a community CSV by reference, a team with points and a benched member. */
const SHARE_CLOSEST = share({
  mode: 'closest',
  tm: 'point',
  cr: 500,
  targets: [{ i: TARGET }, { i: SECOND_TARGET }],
  roster: [
    { n: 'player-l', m: [{ n: 'player-l', u: 'mock-user-l' }] },
    { n: 'player-p', m: [{ n: 'player-p', c: 'mock-csv-p' }] },
    {
      n: 'team-a',
      m: [
        { n: 'player-s', p: [P(45.1, 5.2, 'a lake'), P(47.3, 9.1)] },
        { n: 'player-t', p: [P(51.2, 3.3)], e: 0 },
        { n: 'player-u', p: [P(43.7, 7.3), P(40.4, -3.7)] },
      ],
    },
  ],
});
/** A midpoint setup: a line target (the share keeps its mode) and one team of two. */
const SHARE_MIDPOINT = share({
  mode: 'midpoint',
  tm: 'line',
  cr: 300,
  targets: [{ i: TARGET, l: LINE_END }],
  roster: [
    {
      n: 'team-b',
      m: [
        { n: 'player-v', p: [P(52.5, 13.4), P(48.2, 16.4)] },
        { n: 'player-w', p: [P(41.4, 2.2), P(38.7, -9.1)] },
      ],
    },
  ],
});

const ROUND_LINK = encodeURLState({
  targets: { type: 'p', entries: [[48.8566, 2.3522]] },
  playerNames: ['player-m', 'player-y'],
  players: [
    {
      name: 'player-x',
      points: [
        { lat: 45.1, lng: 5.2 },
        { lat: 47.3, lng: 9.1 },
      ],
    },
  ],
  view: { lat: 46.5, lng: 6.5, zoom: 5 },
  layers: { voronoi: true },
  filter: { mode: 'o', mid: AREA_MID },
});
/** A classic link with a target and nothing else: a circle around the second target, scored as Midpoint. */
export const TARGET_LINK = encodeURLState({ targets: { type: 'c', entries: [[41.9028, 12.4964, 300]] }, scoring: 'midpoint' });
const MISSING_LINK = encodeURLState({ playerNames: ['player-y'], targets: { type: 'p', entries: [[48.8566, 2.3522]] } });

/** A Discord thread: two players' submissions, one posting twice (the last one counts). */
const THREAD = [
  'player-l — Today at 2:47 PM',
  '48.8584, 2.2945',
  'Image',
  'player-m — Today at 2:48 PM',
  '45.4642, 9.19',
  'Image',
  'player-l — Today at 2:52 PM',
  '50.1109, 8.6821',
  'Image',
].join('\n');

const MY_MAPS = `https://www.google.com/maps/d/viewer?mid=${AREA_MID}`;

// ── the cases ──

export function cases(k: Kit): Case[] {
  return [
    pageCase(
      k,
      'closest: a dataset against a point target; rows; the layers and their settings; a point ignored and back; points added',
      '/analysis/proximity',
      [
        typeTarget(TARGET),
        load('a', 'dataset-a'),
        row(1),
        row(3),
        row(3),
        press('right-click lab-dataset-a'),
        press('map: ignore the point'),
        toggle('points:Show ignored'),
        toggle('points:Show ignored'),
        press('right-click lab-ignored-a'),
        press('map: unignore the point'),
        press('map: close the menu'),
        toggle('arcs:Show all'),
        layerSwitch('voronoi'),
        press('click lab-voronoi cell 1'),
        set('voronoi:Opacity %', '60'),
        layerSwitch('rings'),
        set('rings:Distance', 'manual'),
        set('rings:Contour at', '800'),
        layerSwitch('zone'),
        set('zone:Radius', '10'),
        layerSwitch('targets'),
        layerSwitch('targets'),
        press('menu: Add a point to dataset-a.csv'),
        step('P: type a point in', () => key(document.body, 'p')),
        step('the coordinate', () => typeInto($('input[placeholder^="48.8584"]'), '46.2044, 6.1432')),
        step('Enter', () => key($('input[placeholder^="48.8584"]'), 'Enter')),
        press('menu: Type a coordinate…'),
        press('Cancel'),
        byTitle('Copy to clipboard'),
        press('map: click'),
        press('click lab-dataset-a'),
        byTitle('Clear selection'),
        byTitle('Collapse', 1),
        press('Closest · 27', true),
      ],
    ),
    pageCase(k, 'midpoint: two lists against two targets; the pairs’ settings; the layers; a point inspected; the menu on a midpoint', '/analysis/proximity', [
      press('Midpoint'),
      typeTarget(TARGET),
      press('target: add'),
      typeTarget(SECOND_TARGET, 'target: type #2'),
      load('a', 'dataset-b'),
      load('b', 'dataset-c'),
      row(1),
      press('Pairs · top 100', true),
      step('top 10 pairs', () => choose($('input[type="number"][max="500"]'), '10')),
      step('at least 300 km apart', () => choose($$('input[type="number"][min="0"]').find((i) => !i.hasAttribute('data-probe-sub')) ?? null, '300')),
      layerSwitch('midpoints'),
      layerSwitch('midpoints'),
      layerSwitch('pointsB'),
      layerSwitch('ideal'),
      layerSwitch('rings'),
      set('rings:Sources', 'b'),
      press('right-click lab-midpoints'),
      press('map: close the menu'),
      press('click lab-dataset-a'),
      press('Copy'),
      byTitle('Clear'),
      press('Closest'),
      press('Midpoint'),
    ]),
    pageCase(
      k,
      'roster: players found by the search (the directory, a community CSV, a file), a query with no hits, the standings, a player edited into a team',
      '/analysis/proximity',
      [
        typeTarget(TARGET),
        load('a', 'dataset-c'),
        press('+ add more players'),
        openSmart,
        search('zzqx'),
        search('player'),
        pick('player-l'),
        search('player-p'),
        pick('player-p'),
        search('spots'),
        search('player-r'),
        pick('player-r spots'),
        row(1),
        row(2),
        press('click lab-roster group 1'),
        press('right-click lab-roster group 2'),
        press('map: ignore the point'),
        press('map: close the menu'),
        press('click lab-roster-best #1'),
        layerSwitch('voronoi'),
        press('click lab-roster-voronoi cell 1'),
        byTitle('Edit player', 1),
        // the editor's own name field (the add-players box above it is a text-sm input too, and came first)
        step('rename', () => choose($('input[type="text"][class*="mt-1"][class*="text-sm"]'), 'player-l2')),
        load('member', 'player-n'),
        byTitle('Playing — click to bench'),
        press('Done'),
        layerSwitch('points'),
        press('layer points child 2'),
        byTitle('Remove player', 2),
      ],
    ),
    pageCase(k, 'roster pastes: a thread, a name list with an unknown name, two columns for teams; replace all; the teams in Midpoint', '/analysis/proximity', [
      typeTarget(TARGET),
      press('+ add players'),
      openSmart,
      pasteIn('a thread', THREAD),
      pick('Add 2 players from the thread'),
      openSmart,
      pasteIn('a name list', 'player-m\nplayer-n\nnobody-here'),
      pick('Add 2 matched players'),
      openSmart,
      pasteIn('an unknown name in two columns', 'player-l\tnobody-here\nplayer-n\tplayer-o'),
      pasteIn('two columns', 'player-l\tplayer-m\nplayer-n\tplayer-o'),
      pick('Replace all with these 2 teams'),
      press('Midpoint'),
      row(1),
      row(2),
      layerSwitch('rings'),
      layerSwitch('radius'),
      press('Closest'),
    ]),
    pageCase(
      k,
      'roster: the classic pages’ players, groups and teams imported; a team that needs a partner',
      '/analysis/proximity',
      [
        typeTarget(TARGET),
        press('+ add players'),
        openSmart,
        pick('Closest players (2)', true),
        openSmart,
        pick('Closest teams (1)', true),
        press('Midpoint'),
        openSmart,
        pick('Midpoint teams (1)', true),
        row(1),
      ],
      {
        seed: {
          tpg_closest_players: JSON.stringify([
            { id: 'p1', name: 'player-a', importedPoints: [{ lat: 45, lng: 5 }], source: 'csv', sourceName: 'player-a.csv' },
            { id: 'p2', data: { name: 'player-b', source: 'user', points: [{ lat: 50, lng: 10 }] } },
            { id: 'p3', name: 'player-c', importedPoints: [] },
          ]),
          tpg_closest_groups: JSON.stringify([
            {
              id: 'g1',
              name: 'team-c',
              members: [
                { id: 'm1', sourceName: 'player-d', points: [{ lat: 44, lng: 4 }] },
                { id: 'm2', name: 'player-e', enabled: false, data: { points: [{ lat: 46, lng: 6 }] } },
              ],
            },
          ]),
          tpg_compare_teams: JSON.stringify([
            {
              id: 't1',
              name: 'team-d',
              playerA: { name: 'player-f', points: [{ lat: 52, lng: 13 }] },
              playerB: { name: 'player-g', source: 'user', discordId: 'mock-user-l', points: [{ lat: 41, lng: 2 }] },
            },
          ]),
        },
      },
    ),
    pageCase(k, 'named setups: a new one, renamed, switched back, duplicated, deleted; opened in Classic', '/analysis/proximity', [
      typeTarget(TARGET),
      load('a', 'dataset-a'),
      setupMenu(),
      press('New setup'),
      typeTarget(SECOND_TARGET),
      press('Midpoint'),
      setupMenu(),
      press('Rename'),
      step('name it', () => {
        const input = $('input[placeholder="Name this setup"]') as HTMLInputElement;
        input.value = 'game-a';
        key(input, 'Enter');
      }),
      press('Setup 1', true),
      setupMenu(),
      press('Duplicate this one'),
      setupMenu(),
      press('Delete'),
      press('Keep it'),
      press('Delete'),
      step('confirm', () =>
        click(
          $$('button')
            .filter((b) => words(b) === 'Delete')
            .pop() ?? null,
        ),
      ),
      setupMenu(),
      press('Open in Classic'),
    ]),
    pageCase(
      k,
      'a ?s= share opened as a new setup: members by reference resolve; then the setup shared back, copied and shortened',
      `/analysis/proximity${SHARE_CLOSEST}`,
      [press('Open as new setup'), row(1), byTitle('Share this setup as a link'), press('Copy link'), press('Shorten'), escape],
    ),
    pageCase(
      k,
      'a ?s= share through /labs/analysis, replacing this one (its line target and team kept), then shared back',
      `/labs/analysis${SHARE_MIDPOINT}`,
      [press('Replace this one'), row(1), byTitle('Share this setup as a link', 1), escape],
      { seed: { tpg_labs_analysis_targets: JSON.stringify([{ id: 'stored-target-1', input: SECOND_TARGET, lineEndInput: '' }]) } },
    ),
    pageCase(k, 'a ?s= share through /, put off', `/${SHARE_MIDPOINT}`, [press('Not now')]),
    pageCase(
      k,
      'a classic round link: a name the directory lacks, a player by points; opened as a new setup with its filter, view and Voronoi',
      `/analysis/proximity${ROUND_LINK}`,
      [byTitle('Dismiss'), press('Open as new setup'), row(1)],
    ),
    pageCase(
      k,
      'a classic target-only link through /analysis: it lands in this setup, Midpoint, with an undo; undone',
      `/analysis${TARGET_LINK}`,
      [press('Undo')],
      {
        quietOpen: true,
        seed: { tpg_labs_analysis_targets: JSON.stringify([{ id: 'stored-target-1', input: TARGET, lineEndInput: '' }]) },
      },
    ),
    pageCase(
      k,
      'a classic link through /poc/closest whose only player the directory lacks: the target lands, the notice says why',
      `/poc/closest${MISSING_LINK}`,
      [step('the undo runs out', () => {}), byTitle('Dismiss')],
      { quietOpen: true },
    ),
    pageCase(
      k,
      'radius and deadzones in Closest: the outline through the radius Worker; every deadzone style; ranked picked; the gradient’s limits; the world; land only',
      '/analysis/proximity',
      [
        typeTarget(TARGET),
        load('a', 'dataset-a'),
        layerSwitch('radius'),
        set('radius:Radius', '250'),
        layerSwitch('deadzones'),
        set('deadzones:Style', 'circles'),
        set('deadzones:Style', 'regions'),
        set('deadzones:Style', 'ranked'),
        step('deadzone #1 picked', () =>
          click($$('button').find((b) => words(b.querySelector('span.font-mono') ?? b) === '1' && b.closest('div.overflow-y-auto')) ?? null),
        ),
        step('the list folded', () => click($('button[title="Fold the list"]'))),
        set('deadzones:Of', 'world'),
        set('deadzones:Show', '10'),
        toggle('deadzones:Land only'),
        set('deadzones:Style', 'gradient'),
        set('deadzones:Colour from', '100'),
        set('deadzones:Black from', 'set'),
        set('deadzones:Distance', '900'),
        set('deadzones:Opacity %', '70'),
        set('deadzones:Black from', 'worst'),
        press('map: show the world'),
        set('deadzones:Style', 'peaks'),
        layerSwitch('radius'),
        layerSwitch('deadzones'),
      ],
    ),
    pageCase(k, 'radius in Midpoint, each list and both; a roster’s selected player’s radius and deadzones in Closest', '/analysis/proximity', [
      press('Midpoint'),
      typeTarget(TARGET),
      load('a', 'dataset-b'),
      load('b', 'dataset-c'),
      layerSwitch('radius'),
      set('radius:Sources', 'a'),
      set('radius:Sources', 'b'),
      set('radius:Sources', 'both'),
      press('Closest'),
      press('+ add more players'),
      openSmart,
      search('player-m'),
      pick('player-m'),
      layerSwitch('deadzones'),
      row(2),
      row(1),
    ]),
    // Two datasets in a row, the second before the Worker has answered for the first: the first's
    // deadzones are superseded and never land. Two clicks are two events, and Solid flushes between
    // them (the first's request goes out). In one tick they would be one flush, and the first dataset
    // would never be asked about: the flush between the clicks is what makes it a race.
    pageCase(k, 'deadzones: the points change again before their answer: only the newest land', '/analysis/proximity', [
      typeTarget(TARGET),
      load('a', 'dataset-b'),
      layerSwitch('deadzones'),
      step('picker a: dataset-c, then dataset-b again, at once', () => {
        click(loader('a', 'dataset-c'));
        flushSolid();
        click(loader('a', 'dataset-b'));
      }),
    ]),
    pageCase(
      k,
      'stored choices: every display key, the rules from before setups, ignored points, hidden players, the roster, a stored filter',
      '/analysis/proximity',
      [press('layer points child 2'), toggle('points:Show ignored'), row(1)],
      {
        seed: {
          tpg_labs_analysis_targets: JSON.stringify([{ id: 'stored-target-1', input: TARGET, lineEndInput: '' }]),
          tpg_labs_analysis_target_mode: JSON.stringify({ mode: 'circle', circleRadius: 120 }),
          tpg_labs_analysis_display: JSON.stringify({
            mode: 'closest',
            radius: 12,
            midMinPair: 50,
            points: true,
            pointsB: false,
            midpoints: false,
            arcs: false,
            antipodeZone: true,
            targets: true,
            showIgnored: false,
            allPaths: true,
            voronoi: false,
            voronoiOpacity: 30,
            rings: true,
            ringsMode: 'manual',
            ringsDist: 700,
            ringsSources: 'b',
            ideal: true,
            pointRadius: false,
            pointRadiusKm: 80,
            pointRadiusSources: 'a',
            deadzones: false,
            deadzoneStyle: 'ranked',
            deadzoneCount: 50,
            deadzoneScope: 'world',
            deadzoneLand: false,
            deadzoneFromKm: 20,
            deadzoneToKm: 400,
            deadzoneToWorst: false,
            deadzoneOpacity: 55,
            midTopN: 40,
          }),
          tpg_labs_analysis_ignored: JSON.stringify({ 'roster:m-l': ['48.500000,2.500000'] }),
          tpg_labs_analysis_hidden: JSON.stringify(['c-m']),
          'labs_analysis_roster:default': JSON.stringify([
            {
              id: 'c-l',
              name: 'player-l',
              color: '#3b82f6',
              members: [
                {
                  id: 'm-l',
                  name: 'player-l',
                  source: 'csv',
                  enabled: true,
                  points: [
                    { lat: 48.5, lng: 2.5 },
                    { lat: 48.2, lng: 2.8 },
                    { lat: 47.3, lng: 9.1 },
                  ],
                },
              ],
            },
            {
              id: 'c-m',
              name: 'player-m',
              color: '#a855f7',
              members: [{ id: 'm-m', name: 'player-m', source: 'csv', enabled: true, points: [{ lat: 41.5, lng: 12.4 }] }],
            },
          ]),
          tpg_polygon_filter_url: MY_MAPS,
        },
      },
    ),
    pageCase(
      k,
      'on a phone, in miles: the setup bar, a dataset, the standings sheet, the contours, the copy',
      '/analysis/proximity',
      [typeTarget(TARGET), load('a', 'dataset-b'), row(2), layerSwitch('rings'), byTitle('Copy to clipboard'), press('Closest · 12', true)],
      { viewport: 'phone', setup: { settings: { distanceUnit: 'miles' } } },
    ),
  ];
}
