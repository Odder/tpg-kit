// The golden cases for the classic Midpoint pages: Single, Multi, Cities, Egg and Contours, played
// against their recording by midpoint.equivalence.test.tsx. A case uses only DOM events,
// localStorage, the router's location, the probes' handlers (midpoint.probes.test-utils.tsx: what a
// person does with the map and the widgets) and the world (midpoint.world.test-utils.ts).
//
// What a case pins: what each page computes and shows from what it's given. Single: the best
// midpoints on each path the page takes (WASM's top N, all midpoints, the JavaScript fallback, a
// filter by one point, two targets), its lists renamed, points ignored, added and filtered, its
// settings and layers, the coverage measure, the add-point modal, a shared link applied. Multi: the
// comparison of stored teams, its settings, each simulation, a shared link's players paired into
// teams. Cities: the best pairs found in @tpg-kit/geodata's city files (D58) for each dataset, set by a
// stored target, typing, the map and its menu. Egg: the heatmap and its contours. Contours: the
// merged contours from a dataset's points. Every page's stored keys and Layers panel.
//
// The data is synthetic (D24): points at public landmarks (national capitals' coordinates, named
// "Spot A1"…), teams of player-a style names. Each case renders its page in a memory router at its
// path and waits until the page is still (`settle`) after each step.
import { createRouter, memoryHistory } from '@solidjs/router';
import { encodeURLState, type URLState } from '@tpg-kit/links';
import type { JSX } from '@solidjs/web';
import { flush } from 'solid-js';
import { $$, type Case, click, key, type Step, typeInto } from '../../../tooling/vitest/equiv.test-utils';
import { call, live, the } from './midpoint.probes.test-utils';
import { install, type Setup, settle, uninstall } from './midpoint.world.test-utils';

type Page = 'single' | 'multi' | 'cities' | 'egg' | 'contours';

/** What a test provides. */
export interface Kit {
  // biome-ignore lint/suspicious/noExplicitAny: the pages are taken as they are.
  pages: Record<Page, (props: any) => JSX.Element>;
  /** Around each page: the widgets' services. */
  Frame: (props: { children: JSX.Element }) => JSX.Element;
  /** The stores the pages share (module state), emptied before each case: the teams and the targets. */
  reset(): void;
}

const PATHS: Record<Page, string> = {
  single: '/midpoint/single',
  multi: '/midpoint/multi',
  cities: '/midpoint/cities',
  egg: '/midpoint/egg',
  contours: '/midpoint/contours',
};

// ─── The data (synthetic: public landmarks) ───

const spot = (name: string, lat: number, lng: number) => ({ lat, lng, description: `Spot ${name}` });
const LIST_A = [spot('A1', 48.8566, 2.3522), spot('A2', 52.52, 13.405), spot('A3', 40.4168, -3.7038), spot('A4', 41.9028, 12.4964)];
const LIST_B = [
  spot('B1', 51.5074, -0.1278),
  spot('B2', 48.2082, 16.3738),
  spot('B3', 38.7223, -9.1393),
  spot('B4', 52.2297, 21.0122),
  spot('B5', 59.9139, 10.7522),
];
/** A duplicate of A1 (deduplicated by the page) and a second one, for the counts. */
const LIST_A_DUP = [...LIST_A, spot('A1 again', 48.8566, 2.3522)];
const SOURCES = [spot('S1', 41.0082, 28.9784), spot('S2', 55.7558, 37.6173), spot('S3', 30.0444, 31.2357)];
const TARGET = '50.1109, 8.6821';
const TARGET_2 = '45.4642, 9.19';

const targets = (...inputs: string[]) => JSON.stringify(inputs.map((input, i) => ({ id: `t${i + 1}`, input, lineEndInput: '' })));
const player = (name: string, points: { lat: number; lng: number; description?: string }[]) => ({ source: 'csv', name, points });
const TEAMS = JSON.stringify([
  { id: 'team-1', name: 'player-a + player-b', playerA: player('player-a', LIST_A.slice(0, 2)), playerB: player('player-b', LIST_B.slice(0, 3)) },
  { id: 'team-2', name: 'player-c + player-d', playerA: player('player-c', LIST_A.slice(2)), playerB: player('player-d', LIST_B.slice(3)) },
  { id: 'team-3', name: 'player-e + player-f', playerA: player('player-e', [SOURCES[0]]), playerB: player('player-f', [SOURCES[1], SOURCES[2]]) },
]);

// ─── Steps ───

const quiet = (name: string, act: () => void): Step => ({
  name,
  act: async () => {
    act();
    await settle(name);
  },
});
const open: Step = { name: 'open', act: () => settle('open') };
/** A probe's handler, as the widget or the map calls it. */
const answer = (probe: string, prop: string, ...args: unknown[]) => quiet(`${probe} ${prop}`, () => void call(probe, prop, ...args));
const button = (label: string) => {
  const b = $$('button').find((e) => e.textContent?.trim() === label);
  if (!b) throw new Error(`no button "${label}"`);
  return b;
};
const press = (label: string) => quiet(`click "${label}"`, () => click(button(label)));
/** The button with this title (ExportButtons' copy and download). */
const byTitle = (t: string) => quiet(`click [title="${t}"]`, () => click($$(`button[title="${t}"]`)[0] ?? null));
const EXPORTS = [byTitle('Copy to clipboard'), byTitle('Download as TSV')];
/** The Layers panel's entry `id` switched on or off. */
const layer = (id: string, checked: boolean) =>
  quiet(`the "${id}" layer ${checked ? 'on' : 'off'}`, () => {
    const entries = the('MapDisplayOptions').layers as { id: string; onChange(v: boolean): void }[];
    const entry = entries.find((l) => l.id === id);
    if (!entry) throw new Error(`no layer "${id}" (${entries.map((l) => l.id).join(', ')})`);
    entry.onChange(checked);
  });
/** The `n`th row (from 0) of a list the page renders. */
const row = (what: string, selector: string, n: number) =>
  quiet(`pick ${what} #${n + 1}`, () => {
    const rows = $$(selector);
    if (!rows[n]) throw new Error(`no ${what} #${n + 1} (${rows.length})`);
    click(rows[n]);
  });
const LEADERBOARD_ROW = 'div.cursor-pointer.rounded-lg.px-2';
const CITY_PAIR = 'div.p-2.rounded-lg.cursor-pointer';
/** Type into an input and leave it (the pages apply on blur). */
const typeAndLeave = (name: string, find: () => Element | undefined, value: string) =>
  quiet(name, () => {
    const input = find() as HTMLInputElement | undefined;
    if (!input) throw new Error(`no input for ${name}`);
    typeInto(input, value);
    // typing and leaving are two tasks in a browser: Solid has flushed between them
    flush();
    input.dispatchEvent(new FocusEvent('blur'));
    input.dispatchEvent(new Event('focusout', { bubbles: true }));
  });
/** Set a range or select and fire its change. */
const change = (name: string, find: () => Element | undefined, value: string) =>
  quiet(name, () => {
    const input = find() as HTMLInputElement | undefined;
    if (!input) throw new Error(`no input for ${name}`);
    input.value = value;
    input.dispatchEvent(new Event('input', { bubbles: true }));
    input.dispatchEvent(new Event('change', { bubbles: true }));
  });
const inputs = (selector: string) => $$(selector) as HTMLInputElement[];
const cardHeader = (title: string) =>
  quiet(`open the "${title}" card`, () => {
    const h = $$('h3').find((e) => e.textContent?.trim() === title);
    if (!h?.parentElement?.parentElement) throw new Error(`no card "${title}"`);
    click(h.parentElement.parentElement);
  });
const title: Step = { name: 'the title', act: (log) => log(`document.title ${document.title}`) };
const pickedA = (page: string) => answer(`DataSourcePicker:${page}_list_a`, 'onDataLoaded', LIST_A_DUP, 'csv', 'list-a');
const pickedB = (page: string) => answer(`DataSourcePicker:${page}_list_b`, 'onDataLoaded', LIST_B, 'csv', 'list-b');

interface CaseSetup extends Setup {
  seed?: Record<string, string>;
  /** The query the page opens with (a shared link). */
  search?: string;
}

function pageCase(k: Kit, page: Page, id: string, setup: CaseSetup, steps: Step[]): Case {
  return {
    id,
    seed: setup.seed,
    before: () => {
      k.reset();
      // the page mounts next and must find the stores put back: a write shows at Solid's flush
      flush();
    },
    view: (log) => {
      install(setup, log);
      const Page = k.pages[page];
      // The page is the router's layout, as the recording mounted it: whatever the URL, it is what shows.
      const Router = createRouter({
        routes: [{ path: '*all', component: () => null }],
        history: memoryHistory(`${PATHS[page]}${setup.search ?? ''}`),
      });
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
    steps: [
      open,
      ...steps,
      title,
      {
        name: 'done',
        act: (log) => {
          log(`probes mounted: ${[...live.keys()].sort().join(', ')}`);
          uninstall();
        },
      },
    ],
  };
}

/** A shared link's query, as the classic pages' links write it. */
const link = (state: URLState) => encodeURLState(state);
const VIEW = { lat: 48, lng: 10, zoom: 4 };

export function cases(k: Kit): Case[] {
  const S = (id: string, setup: CaseSetup, steps: Step[]) => pageCase(k, 'single', `Single: ${id}`, setup, steps);
  const M = (id: string, setup: CaseSetup, steps: Step[]) => pageCase(k, 'multi', `Multi: ${id}`, setup, steps);
  const C = (id: string, setup: CaseSetup, steps: Step[]) => pageCase(k, 'cities', `Cities: ${id}`, setup, steps);
  const E = (id: string, setup: CaseSetup, steps: Step[]) => pageCase(k, 'egg', `Egg: ${id}`, setup, steps);
  const K = (id: string, setup: CaseSetup, steps: Step[]) => pageCase(k, 'contours', `Contours: ${id}`, setup, steps);
  const SHARED_TARGETS: URLState = {
    targets: { type: 'c', entries: [[50.1109, 8.6821, 300]] },
    view: VIEW,
    style: 'light',
    projection: 'globe',
    filter: { mode: 'o', mid: 'mock-area-1' },
    overlay: { mid: 'mock-area-1' },
  };
  const SHARED_PLAYERS: URLState = {
    targets: { type: 'p', entries: [[50.1109, 8.6821]] },
    players: [
      { name: 'player-a', points: LIST_A.slice(0, 2) },
      { name: 'player-b', points: LIST_B.slice(0, 2) },
      { name: 'player-c', points: LIST_A.slice(2) },
      { name: 'player-d', points: LIST_B.slice(2) },
      { name: 'player-e', points: [SOURCES[0]] },
    ],
    view: VIEW,
    style: 'satellite',
    projection: 'mercator',
  };

  return [
    // ─── Cities ───
    C('a stored target: the Top 200 pairs, one picked, every city shown, then the full list', { seed: { tpg_cities_target: '48.8566, 2.3522' } }, [
      row('pair', CITY_PAIR, 2),
      quiet('show all cities', () => click(inputs('input[type="checkbox"]')[0])),
      press('Full (1000+)'),
      row('pair', CITY_PAIR, 0),
      quiet('hide all cities', () => click(inputs('input[type="checkbox"]')[0])),
      press('Top 200'),
    ]),
    C('no target, then one typed, picked on the map, set from its menu, and typed wrong', {}, [
      answer('TargetCard:cities_target', 'onInput', '40.4168, -3.7038'),
      answer('Map', 'onMapClick', { lat: 10, lng: 10 }),
      answer('TargetCard:cities_target', 'onPickModeToggle'),
      answer('Map', 'onMapClick', { lat: 45.4642, lng: 9.19 }),
      answer('Map', 'onSetTarget', { lat: -33.8688, lng: 151.2093 }),
      answer('TargetCard:cities_target', 'onInput', 'not a place'),
    ]),
    C('a target far out at sea', { seed: { tpg_cities_target: '-48.8767, -123.3933' } }, [press('Full (1000+)')]),

    // ─── Egg ───
    E('the stored target, a source from the map menu, the colour scale, rings and auto contours, the layers', { seed: { tpg_target_coords: TARGET } }, [
      answer('Map', 'onSetPointA', { lat: 40.7128, lng: -74.006 }),
      press('Binary'),
      change('the colour cap at 12,000 km', () => inputs('input[type="range"]')[1], '12000'),
      press('1,000 km'),
      press('5,000 km'),
      press('1,000 km'),
      press('Auto'),
      press('Manual'),
      press('Gradient'),
      change('granularity 10°', () => inputs('input[type="range"]')[0], '10'),
      answer('MarkerLayer:target', 'onClick', { lat: 50.1109, lng: 8.6821 }, { x: 10, y: 20 }),
      answer('InfoPopup', 'onClose'),
      layer('heatmap', false),
      layer('contours', false),
      layer('source', false),
      layer('target', false),
    ]),
    E('no target, then a target and a source typed and picked on the map; the colour scale stored off', { seed: { egg_show_heatmap: 'false' } }, [
      answer('TargetCard:heatmap_target', 'onInput', '35.6762, 139.6503'),
      answer('CoordinateInput', 'onInput', '-33.8688, 151.2093'),
      answer('CoordinateInput', 'onPickModeToggle'),
      answer('Map', 'onMapClick', { lat: 1.3521, lng: 103.8198 }),
      answer('TargetCard:heatmap_target', 'onPickModeToggle'),
      answer('Map', 'onMapClick', { lat: 22.3193, lng: 114.1694 }),
      layer('heatmap', true),
    ]),

    // ─── Contours ───
    K('the stored target, three sources from a dataset, intervals, a single distance, the resolution, the layers', { seed: { tpg_target_coords: TARGET } }, [
      answer('DataSourcePicker:contour_sources', 'onDataLoaded', SOURCES, 'csv', 'sources'),
      press('1,000 km'),
      press('Single Distance'),
      quiet('type 750 km', () => typeInto(inputs('input[type="number"]')[0], '750')),
      change('the resolution at 180', () => inputs('input[type="range"]')[0], '180'),
      press('Auto Intervals'),
      answer('MarkerLayer:target', 'onClick', { lat: 50.1109, lng: 8.6821 }, { x: 10, y: 20 }),
      layer('contour-lines', false),
      layer('sources', false),
    ]),
    K('no target, the lines stored off; sources loaded, then none; a target picked on the map', { seed: { contours_show_lines: 'false' } }, [
      answer('DataSourcePicker:contour_sources', 'onDataLoaded', SOURCES.slice(0, 1), 'csv', 'one'),
      answer('DataSourcePicker:contour_sources', 'onDataLoaded', [], 'csv', 'none'),
      answer('TargetCard:contour_target', 'onPickModeToggle'),
      answer('Map', 'onMapClick', { lat: 25.2048, lng: 55.2708 }),
      answer('Map', 'onSetTarget', { lat: 24.4539, lng: 54.3773 }),
      layer('contour-lines', true),
    ]),

    // ─── Multi ───
    M(
      'stored teams and a target: the comparison, a team picked, the min distance, the map, a second target',
      { seed: { tpg_midpoint_targets: targets(TARGET), tpg_compare_teams: TEAMS } },
      [
        row('team', LEADERBOARD_ROW, 1),
        typeAndLeave('min A-B distance 800', () => inputs('input[placeholder="Off"]')[0], '800'),
        quiet('km → mi', () => click($$('button[title="Toggle km/miles"]')[0])),
        answer('BatchedMarkerLayer:leaderboard-team-markers', 'onClick', { id: 'team-1-mid', group: 'midpoint' }),
        quiet('right-click a team point', () => {
          const g = (the('BatchedCircleLayer:team-points').groups as { id: string; points: unknown[] }[])[2];
          call('BatchedCircleLayer:team-points', 'onContextMenu', g.points[0], g.id);
        }),
        answer('Map', 'onContextMenuClose'),
        layer('points', false),
        layer('paths', false),
        layer('voronoi', true),
        answer('TargetCard:analysis_target', 'onAddTarget'),
        quiet('the second target typed', () => {
          const list = the('TargetCard:analysis_target').targets as { id: string }[];
          call('TargetCard:analysis_target', 'onUpdateTarget', list[1].id, TARGET_2);
        }),
        answer('Map', 'onSetTarget', { lat: 47.3769, lng: 8.5417 }),
        typeAndLeave('min A-B distance off', () => inputs('input[placeholder="Off"]')[0], ''),
      ],
    ),
    M('in miles: the comparison copied and downloaded', { unit: 'miles', seed: { tpg_midpoint_targets: targets(TARGET), tpg_compare_teams: TEAMS } }, EXPORTS),
    // The exports in kilometres, @tpg-kit/geo's own, and with fixed precision,
    // so a page that hard-coded its unit or dropped the precision shows.
    M(
      'in km: the comparison copied and downloaded',
      { unit: 'km', precision: 'smart', seed: { tpg_midpoint_targets: targets(TARGET), tpg_compare_teams: TEAMS } },
      EXPORTS,
    ),
    M(
      'in miles, fixed precision: the comparison copied and downloaded',
      { unit: 'miles', precision: 'fixed', seed: { tpg_midpoint_targets: targets(TARGET), tpg_compare_teams: TEAMS } },
      EXPORTS,
    ),
    M('each simulation', { seed: { tpg_midpoint_targets: targets(TARGET), tpg_compare_teams: TEAMS } }, [
      answer('SimulatorCard:analysis_simulator', 'setInputValue', 250),
      answer('SimulatorCard:analysis_simulator', 'runSimulation'),
      answer('SimulatorCard:analysis_simulator', 'setSimulationType', 'coverage'),
      answer('SimulatorCard:analysis_simulator', 'runSimulation'),
      answer('SimulatorCard:analysis_simulator', 'setSimulationType', 'distance'),
      answer('SimulatorCard:analysis_simulator', 'runSimulation'),
      answer('SimulatorCard:analysis_simulator', 'setSimulationType', 'gauntlet'),
      answer('SimulatorCard:analysis_simulator', 'runSimulation'),
    ]),
    M(
      'a shared link: its players paired into teams, its target, view, style and projection',
      { search: link(SHARED_PLAYERS), seed: { tpg_midpoint_targets: targets('') } },
      [
        quiet('apply the link', () => {
          const m = the('ImportModal');
          call('ImportModal', 'onApply', m.state);
          call('ImportModal', 'onClose');
        }),
      ],
    ),
    M(
      'no target; the display switches stored, the opacity out of range; WASM not available',
      {
        wasm: false,
        seed: {
          tpg_midpoint_targets: targets(''),
          tpg_compare_teams: TEAMS,
          analysis_show_points: 'false',
          analysis_show_voronoi: 'true',
          analysis_voronoi_opacity: '250',
          tpg_midpoint_multi_min_dist: '300',
        },
      },
      [layer('target', false), answer('TargetCard:analysis_target', 'onPickTarget', 't1', 'coord'), answer('Map', 'onMapClick', { lat: 50.1109, lng: 8.6821 })],
    ),

    // ─── Single ───
    S(
      'two lists and a target: the best midpoints (top 3, WASM), one picked, the lists renamed, the map, the add-point modal',
      { seed: { tpg_midpoint_targets: targets(TARGET), tpg_midpoint_single_layers: JSON.stringify({ midpointsLimit: 3 }) } },
      [
        pickedA('midpoint_single'),
        pickedB('midpoint_single'),
        row('combination', LEADERBOARD_ROW, 1),
        typeAndLeave('list A renamed', () => inputs('input[type="text"]')[0], 'Home spots'),
        typeAndLeave('list B renamed to nothing', () => inputs('input[type="text"]')[1], '  '),
        answer('MarkerLayer:all-midpoints', 'onClick', { lat: 0, lng: 0 }, { x: 1, y: 1 }, 0),
        quiet('click the third midpoint on the map', () => {
          const pts = the('MarkerLayer:all-midpoints').points as { lat: number; lng: number }[];
          call('MarkerLayer:all-midpoints', 'onClick', pts[2], { x: 1, y: 1 }, 2);
        }),
        quiet('right-click the first midpoint', () => {
          const pts = the('MarkerLayer:all-midpoints').points as { lat: number; lng: number }[];
          call('MarkerLayer:all-midpoints', 'onContextMenu', pts[0], { x: 1, y: 1 }, 0);
        }),
        answer('Map', 'onSelectMidpoint', 0),
        answer('Map', 'onContextMenuClose'),
        quiet('press P', () => key(document.body, 'p')),
        answer('AddPointModal', 'onSave', { lat: 47.4979, lng: 19.0402 }, 'Spot B6', 'B'),
        quiet('press P again', () => key(document.body, 'P')),
        answer('AddPointModal', 'onCancel'),
        quiet('press Escape', () => key(document.body, 'Escape')),
        typeAndLeave('top 10', () => inputs('input[type="number"]')[0], '10'),
      ],
    ),
    S(
      'in miles: the best midpoints copied and downloaded',
      { unit: 'miles', seed: { tpg_midpoint_targets: targets(TARGET), tpg_midpoint_single_layers: JSON.stringify({ midpointsLimit: 3 }) } },
      [pickedA('midpoint_single'), pickedB('midpoint_single'), ...EXPORTS],
    ),
    S(
      'in km: the best midpoints copied and downloaded',
      { unit: 'km', precision: 'smart', seed: { tpg_midpoint_targets: targets(TARGET), tpg_midpoint_single_layers: JSON.stringify({ midpointsLimit: 3 }) } },
      [pickedA('midpoint_single'), pickedB('midpoint_single'), ...EXPORTS],
    ),
    S(
      'in miles, fixed precision: the best midpoints copied and downloaded',
      { unit: 'miles', precision: 'fixed', seed: { tpg_midpoint_targets: targets(TARGET), tpg_midpoint_single_layers: JSON.stringify({ midpointsLimit: 3 }) } },
      [pickedA('midpoint_single'), pickedB('midpoint_single'), ...EXPORTS],
    ),
    S(
      'the JavaScript fallback, two targets, a point filtered, ignored and back, added from the menu; stored names and layers that are not JSON',
      { wasm: false, seed: { tpg_midpoint_targets: targets(TARGET, TARGET_2), tpg_midpoint_single_layers: '{broken', tpg_list_a_name: 'Mine' } },
      [
        pickedA('midpoint_single'),
        pickedB('midpoint_single'),
        answer('Map', 'onFilterByPoint', LIST_A[0], 'A'),
        press('✕'),
        answer('Map', 'onFilterByPoint', LIST_B[4], 'B'),
        answer('Map', 'onIgnorePoint', LIST_B[4], 'B'),
        answer('Map', 'onIgnorePoint', LIST_A[1], 'A'),
        quiet('right-click an ignored point', () => {
          const pts = the('CircleLayer:listA-ignored').points as unknown[];
          call('CircleLayer:listA-ignored', 'onContextMenu', pts[0]);
        }),
        answer('Map', 'onUnignorePoint', LIST_A[1], 'A'),
        answer('Map', 'onAddToListA', { lat: 50.0755, lng: 14.4378 }),
        answer('Map', 'onAddToListB', { lat: 50.0755, lng: 14.4378 }),
        answer('TargetCard:midpoint_single_target', 'onPickTarget', 't2', 'coord'),
        answer('Map', 'onMapClick', { lat: 46.948, lng: 7.4474 }),
        answer('Map', 'onSetTarget', { lat: 47.3769, lng: 8.5417 }),
      ],
    ),
    S(
      'all midpoints (the limit above a fifth), a min distance, reflections, contours and every path; the coverage measured',
      {
        seed: {
          tpg_midpoint_targets: targets(TARGET),
          tpg_midpoint_single_layers: JSON.stringify({ midpointsLimit: 50, minDistanceKm: 300, showReflections: true, showContour: true, showAllPaths: true }),
        },
      },
      [
        pickedA('midpoint_single'),
        pickedB('midpoint_single'),
        layer('voronoi', true),
        layer('points', false),
        layer('midpoints', false),
        cardHeader('Coverage Quality'),
        quiet('1,000 samples', () => typeInto(inputs('input[type="number"][min="100"]')[0], '1000')),
        press('Measure Quality'),
        quiet('right-click a reflection', () => {
          const pts = the('CircleLayer:reflections-from-a').points as unknown[];
          call('CircleLayer:reflections-from-a', 'onContextMenu', pts[0]);
        }),
        answer('Map', 'onContextMenuClose'),
        layer('reflections', false),
        layer('contour', false),
      ],
    ),
    S(
      'a shared link opens the import modal; applying it sets the targets (a circle), the view, style and projection, and asks for the filter and the overlay',
      { search: link(SHARED_TARGETS), seed: { tpg_midpoint_targets: targets('') } },
      [
        quiet('apply the link', () => {
          const m = the('ImportModal');
          call('ImportModal', 'onApply', m.state);
          call('ImportModal', 'onClose');
        }),
        pickedA('midpoint_single'),
        pickedB('midpoint_single'),
      ],
    ),
  ];
}
