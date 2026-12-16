// Where the Closest map's layers stack: the target, the antipode with its zone, and the selection lie
// over the cells, the points, the arcs, the contour and the overlays, in all three modes. A target inside
// a dense dataset is what the page is about, and it was lost under the dataset's own dots.
//
// A layer's place is where it's written (@tpg-kit/map's place.ts), so this is the order of the JSX, read
// off the map: the real layers of @tpg-kit/map on its recording MapLibre. (The equivalence cases draw
// the map as probes, which have no stacking to show.)
import { MapSettingsProvider } from '@tpg-kit/map';
import { createMockMapSettings } from '@tpg-kit/map/mock';
import { render } from '@solidjs/web';
import type { ClosestGroup, Point } from '@tpg-kit/geo';
import { createSignal, flush } from 'solid-js';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { maps, resetTrace } from '../../../../ui/map/src/fake-maplibre.test-utils';
import type { ClosestMode, ClosestPlayer } from '../stores/closest';
import { clearKml, loadOverlayFile } from '../stores/kml-overlay';
import { clearPolygonFilter, loadPolygonFilterFile } from '../stores/polygon-filter';
import { ClosestMap, type ClosestMapProps, type GroupViewMode } from './ClosestMap';

vi.mock('maplibre-gl', () => import('../../../../ui/map/src/fake-maplibre.test-utils'));
vi.mock('@tpg-kit/shell/settings', (o) => import('../closest.mocks.test-utils').then((m) => m.mocks['@tpg-kit/shell/settings'](o)));

/** The layers count their effects' runs a second (perf's warning at ten): each test gets a second of its own. */
let clock = Date.UTC(2030, 2, 14, 12);
beforeEach(() => {
  resetTrace();
  clock += 100_000;
  vi.useFakeTimers({ now: clock, toFake: ['Date'] });
});
afterEach(() => {
  clearKml();
  clearPolygonFilter();
  vi.useRealTimers();
  document.body.innerHTML = '';
});

const PARIS = { lat: 48.8566, lng: 2.3522 };
const pts: Point[] = [
  { lat: 48.9, lng: 2.3 },
  { lat: 48.8, lng: 2.4 },
  { lat: 48.7, lng: 2.2 },
  { lat: 48.95, lng: 2.5 },
];
const square: GeoJSON.FeatureCollection = {
  type: 'FeatureCollection',
  features: [
    {
      type: 'Feature',
      properties: {},
      geometry: {
        type: 'Polygon',
        coordinates: [
          [
            [2, 48],
            [3, 48],
            [3, 49],
            [2, 49],
            [2, 48],
          ],
        ],
      },
    },
  ],
};
const data = (name: string, points: Point[]) => ({ source: 'csv' as const, name, points });
const player = (id: string, color: string, points: Point[]): ClosestPlayer => ({ id, name: id, color, data: data(id, points) });
const PLAYERS = [player('player-a', '#101010', pts.slice(0, 2)), player('player-b', '#202020', pts.slice(2))];
const GROUPS: ClosestGroup[] = PLAYERS.map((p, i) => ({
  id: `team-${i + 1}`,
  name: `team-${i + 1}`,
  color: p.color,
  members: [{ id: p.id, name: p.name, enabled: true, data: p.data }],
}));
const result = (closestPoint: Point) => ({ closestPoint, distanceToTarget: 1, distanceToAntipode: 20_000, isInAntipodeZone: false, matchedTargetIndex: 0 });
const MEMBERS = GROUPS.map((group) => ({ group, member: group.members[0], ...result(group.members[0].data.points[0]) }));

interface Show {
  mode: ClosestMode;
  targetMode?: 'point' | 'line' | 'circle';
  view?: GroupViewMode;
}

/** The Closest map with every layer on and the first row selected, under a real <Map>, loaded; `target` is whether one is set yet. */
async function closestMap(show: Show, start: { target: boolean; dataset: boolean } = { target: true, dataset: true }) {
  await loadOverlayFile(new File([JSON.stringify(square)], 'overlay.geojson'));
  await loadPolygonFilterFile(new File([JSON.stringify(square)], 'filter.geojson'));
  const [state, setState] = createSignal(start);
  const { mode, targetMode = 'point', view = 'best' } = show;
  const lineEnd = targetMode === 'line' ? { lat: 50.85, lng: 4.35 } : null;
  const targets = [{ id: 't1', input: '48.8566, 2.3522', lineEndInput: '', coord: PARIS, lineEnd }];
  const on = () => true;
  const nothing = () => {};
  const ifData = <T,>(list: T[]) => {
    const none: T[] = [];
    return () => (state().dataset ? list : none);
  };
  const none: typeof targets = [];
  const valid = () => (state().target ? targets : none);
  const props: ClosestMapProps = {
    mode: () => mode,
    validTargets: valid,
    targetCalcEntries: valid,
    targetMode: () => targetMode,
    circleRadius: () => 100,
    singlePlayer: () => (state().dataset ? data('dataset', pts) : null),
    singleResults: ifData(pts.map((point, i) => ({ point, distanceToTarget: 1, distanceToAntipode: 20_000, isInAntipodeZone: i === 1 }))),
    players: ifData(PLAYERS),
    validPlayers: ifData(PLAYERS),
    leaderboard: ifData(PLAYERS.map((p) => ({ player: p, ...result(p.data.points[0]) }))),
    groups: ifData(GROUPS),
    groupLeaderboard: ifData(MEMBERS.map(({ member, ...m }) => ({ ...m, bestMember: member }))),
    allPlayersLeaderboard: ifData(MEMBERS),
    groupedLeaderboard: ifData(MEMBERS),
    groupViewMode: () => view,
    antipodeRadius: () => 100,
    showAntipodeZone: on,
    selectedIndex: () => 0,
    setSelectedIndex: nothing as never,
    showTarget: on,
    setShowTarget: nothing as never,
    showPoints: on,
    setShowPoints: nothing as never,
    showPaths: on,
    setShowPaths: nothing as never,
    showAllPaths: on,
    setShowAllPaths: nothing as never,
    showIgnoredPoints: on,
    setShowIgnoredPoints: nothing as never,
    singleIgnoredPoints: () => new Set([`${pts[3].lat.toFixed(6)},${pts[3].lng.toFixed(6)}`]),
    singleVisibleCount: () => 10,
    showVoronoi: on,
    setShowVoronoi: nothing,
    voronoiOpacity: () => 25,
    setVoronoiOpacity: nothing,
    onMapClick: nothing,
    onSetTarget: nothing,
    onContextMenuClose: nothing,
    handlePointRightClick: nothing,
    clickedPoint: null,
    clickedVoronoiCell: null,
    handleVoronoiCellRightClick: nothing,
    flyToBounds: null,
    showContour: on,
    setShowContour: nothing as never,
    contourData: () => square,
    contourMode: () => 'auto',
    setContourMode: nothing as never,
    contourManualDist: () => 500,
    setContourManualDist: nothing as never,
    contourDist: () => 500,
  };
  // OSM's style is built in the page, so <Map> fetches nothing.
  const { settings } = createMockMapSettings({ storage: { tpg_map_tile_style: 'osm' } });
  const root = document.createElement('div');
  document.body.append(root);
  const dispose = render(
    () => (
      <MapSettingsProvider settings={settings}>
        <ClosestMap {...props} />
      </MapSettingsProvider>
    ),
    root,
  );
  await vi.waitFor(() => expect(maps).toHaveLength(1));
  const map = maps[0];
  map.fire({ type: 'load' });
  flush();
  return {
    /** The map's layers, lowest first. */
    order: () => map.order,
    arrives: (what: Partial<typeof start>) => {
      setState((s) => ({ ...s, ...what }));
      flush();
    },
    unmount: async () => {
      dispose();
      flush();
      // <Map> takes its map away a microtask after it unmounts.
      await Promise.resolve();
    },
  };
}

/** The layer components a map's layers belong to, lowest first: each one's id, without what its own layers add to it. */
const components = (order: string[]) => {
  const own = /-(?:(?:batched-)?(?:arc|circle|marker)-layer|layer|highlight-fill|highlight-line|fill|line|stroke|selected|point|label)$/;
  return order.map((id) => id.replace(own, '')).filter((id, i, all) => id !== all[i - 1]);
};
const OVERLAYS = ['closest-contour', 'closest-kml', 'closest-polygon-filter'];
const ANTIPODE = ['antipode', 'antipode-zone-circle'];

const MODES: [name: string, show: Show, under: string[], onTop: string[]][] = [
  [
    'single, a point target',
    { mode: 'single' },
    ['single-voronoi', 'single-points-ignored', 'single-points', 'single-arcs', 'single-antipode-points'],
    ['target-t1', ...ANTIPODE, 'single-selected-point', 'single-selected-arc'],
  ],
  [
    'multi, a circle target',
    { mode: 'multi', targetMode: 'circle' },
    ['multi-voronoi', 'multi-player-points', 'multi-arcs', 'multi-closest-markers'],
    ['target-t1', 'target-circle-t1', ...ANTIPODE, 'multi-selected-arc'],
  ],
  [
    'group, the best per team, a line target',
    { mode: 'group', targetMode: 'line' },
    ['group-voronoi', 'group-points', 'group-arcs', 'group-closest-team-1', 'group-closest-team-2'],
    ['target-t1', 'target-line-end-t1', 'target-line-t1', ...ANTIPODE, 'group-selected-arc'],
  ],
  [
    'group, every player',
    { mode: 'group', view: 'all' },
    ['group-voronoi', 'group-points', 'group-arcs', 'group-member-closest-player-a', 'group-member-closest-player-b'],
    ['target-t1', ...ANTIPODE, 'group-selected-arc'],
  ],
];

describe('the target, the antipode and the selection are over every cell, point, arc and overlay', () => {
  for (const [name, show, under, onTop] of MODES) {
    const all = [...under, ...OVERLAYS, ...onTop];

    it(name, async () => {
      const { order, unmount } = await closestMap(show);
      expect(components(order())).toEqual(all);
      await unmount();
    });

    it(`${name}: the target set before the dataset is there, or after it`, async () => {
      for (const first of ['target', 'dataset'] as const) {
        const { order, arrives, unmount } = await closestMap(show, { target: first === 'target', dataset: first === 'dataset' });
        expect(components(order()), `the ${first} alone`).not.toEqual(all);
        arrives({ target: true, dataset: true });
        expect(components(order()), `the ${first} first`).toEqual(all);
        await unmount();
        resetTrace();
      }
    });
  }
});
