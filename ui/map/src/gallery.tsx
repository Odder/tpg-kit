// @tpg-kit/map/gallery: the map components' gallery entries (D4), which tools/gallery renders.
// A separate entry: `.` never imports this file (tools/gallery's no-ship test). Every state makes its
// own MapSettings (createMockMapSettings: in-memory storage, the default theme) around a live <Map>,
// and its play waits until the map has settled with what the state draws on it, so a screenshot
// shows the tiles and the layer. The props mirror the golden cases (src/frame.cases.test-utils.tsx,
// src/layers.cases.test-utils.tsx); nothing here imports test code.
//
// At most three states a component, picked for looking the most different.
// ContextMenu and MapTools aren't exported: <Map> draws them, so its three states are the controls,
// the menu and a measurement. The data are synthetic (D24): "Place 1", the mock's cast (player-a …)
// and servers (SERVER-A …), public landmarks and seeded point sets. Theme colours come from the
// tokens' constants (D38), as the components' own do.
import { identifyLocation } from '@tpg-kit/import';
import type { Coordinate, Point, PointOccurrence } from '@tpg-kit/geo';
import { createRadiusClient } from '@tpg-kit/maplibre/radius';
import { DEFAULT_THEME, THEMES } from '@tpg-kit/tokens';
import type { GalleryEntry } from '@tpg-kit/ui';
import * as maplibregl from 'maplibre-gl';
import type { JSX } from '@solidjs/web';
import { createSignal } from 'solid-js';
import { DraggableMarker } from './DraggableMarker';
import { InfoPopup, type PopupData } from './InfoPopup';
import { getKmlLayerOption } from './kml-layer-config';
import { ArcLayer } from './layers/ArcLayer';
import { BatchedArcLayer, type ArcDefinition } from './layers/BatchedArcLayer';
import { BatchedCircleLayer } from './layers/BatchedCircleLayer';
import { BatchedMarkerLayer } from './layers/BatchedMarkerLayer';
import { CircleLayer } from './layers/CircleLayer';
import { ClusteredMarkerLayer } from './layers/ClusteredMarkerLayer';
import { ContourLayer } from './layers/ContourLayer';
import { DistanceFieldLayer } from './layers/DistanceFieldLayer';
import { GeoJsonAreaLayer } from './layers/GeoJsonAreaLayer';
import { HeatmapLayer } from './layers/HeatmapLayer';
import { KmlOverlayLayer } from './layers/KmlOverlayLayer';
import { MarkerLayer } from './layers/MarkerLayer';
import { PenaltyFillLayer } from './layers/PenaltyFillLayer';
import { PinLayer } from './layers/PinLayer';
import { PlayerVoronoiLayer } from './layers/PlayerVoronoiLayer';
import { RadiusLayer } from './layers/RadiusLayer';
import { type PointSource, ShardedPointLayer } from './layers/ShardedPointLayer';
import { VoronoiLayer } from './layers/VoronoiLayer';
import { Map as MapComponent } from './Map';
import { LayerIcons, type LayerOption, MapDisplayOptions, type SettingOption } from './MapDisplayOptions';
import { MapZoomProbe } from './MapZoomProbe';
import { createMockMapSettings, type MockMapSettingsOptions } from './mock';
import { getPolygonFilterLayerOption } from './polygon-filter-layer-config';
import { RoundsByServer } from './RoundsByServer';
import { MapSettingsProvider } from './settings';

type F = GeoJSON.FeatureCollection;

const T = THEMES[DEFAULT_THEME];

// ─── Waiting for the map ───

/** How long a state waits for its map to settle before it fails. */
const IDLE_TIMEOUT_MS = 25_000;

const wait = (ms: number) => new Promise<void>((resolve) => setTimeout(resolve, ms));
const nextFrame = () => new Promise<void>((resolve) => requestAnimationFrame(() => resolve()));

/**
 * Resolves once the map is loaded, not moving, and `ready(map)` holds (a layer drawn, a marker
 * placed), checking at every idle and every 100 ms.
 */
function settled(map: maplibregl.Map, ready: (map: maplibregl.Map) => boolean = () => true): Promise<void> {
  return new Promise((resolve, reject) => {
    const stop = () => {
      clearTimeout(timer);
      clearInterval(poll);
      map.off('idle', check);
    };
    function check() {
      if (map.loaded() && !map.isMoving() && ready(map)) {
        stop();
        resolve();
      }
    }
    const timer = setTimeout(() => {
      stop();
      reject(new Error(`the map didn't settle within ${IDLE_TIMEOUT_MS / 1000} s`));
    }, IDLE_TIMEOUT_MS);
    const poll = setInterval(check, 100);
    map.on('idle', check);
    check();
  });
}

/** Every one of these style layers is on the map and has drawn a feature. */
const drawn =
  (...layers: string[]) =>
  (map: maplibregl.Map) =>
    layers.every((id) => !!map.getLayer(id) && map.queryRenderedFeatures({ layers: [id] }).length > 0);

/** This source is on the map and has its tiles in. */
const sourceLoaded = (source: string) => (map: maplibregl.Map) => !!map.getSource(source) && map.isSourceLoaded(source);

interface MapStateOptions {
  /** The state's fresh mock settings (a unit, stored choices). */
  settings?: Omit<MockMapSettingsOptions, 'onMapCreated'>;
  /** What else the state waits for once the map has loaded. */
  ready?: (map: maplibregl.Map) => boolean;
  /** Events after it has settled (a right-click, clicks on the canvas); it then settles again. */
  act?: (map: maplibregl.Map, root: HTMLElement) => void | Promise<void>;
}

/**
 * A state's render and play around one <Map>: render makes fresh map settings with the view inside
 * them; play waits for the map the view made to settle, acts, and settles again. Each render waits
 * for a map of its own, so a state rendered again in the same tab (Open alone, Back, Open alone)
 * plays on its new, live map, never on the one the last render made.
 */
function withMap(view: () => JSX.Element, options: MapStateOptions = {}): { render: () => JSX.Element; play: (root: HTMLElement) => Promise<void> } {
  let map: Promise<maplibregl.Map> | null = null;
  return {
    render: () => {
      let made: (map: maplibregl.Map) => void = () => {};
      map = new Promise<maplibregl.Map>((resolve) => (made = resolve));
      const { settings } = createMockMapSettings({ ...options.settings, onMapCreated: (m) => made(m) });
      return <MapSettingsProvider settings={settings}>{view()}</MapSettingsProvider>;
    },
    play: async (root) => {
      if (!map) throw new Error('the state played before it rendered');
      const m = await map;
      await settled(m, options.ready);
      if (!options.act) return;
      await options.act(m, root);
      await settled(m);
    },
  };
}

// ─── Events on the map, the way a person causes them ───

/** Where a place is on screen, as a mouse event's client coordinates. */
function clientAt(map: maplibregl.Map, c: Coordinate): { clientX: number; clientY: number } {
  const p = map.project([c.lng, c.lat]);
  const box = map.getCanvas().getBoundingClientRect();
  return { clientX: box.left + p.x, clientY: box.top + p.y };
}

function mouse(map: maplibregl.Map, type: string, c: Coordinate, init: MouseEventInit = {}): void {
  map.getCanvas().dispatchEvent(new MouseEvent(type, { bubbles: true, cancelable: true, view: window, ...clientAt(map, c), ...init }));
}

/**
 * A right-click at a place, as Windows sends one: press, release, then contextmenu, which MapLibre
 * turns into the map's (it ignores a contextmenu without the press before it).
 */
function rightClick(map: maplibregl.Map, c: Coordinate): void {
  mouse(map, 'mousedown', c, { button: 2, buttons: 2 });
  mouse(map, 'mouseup', c, { button: 2 });
  mouse(map, 'contextmenu', c, { button: 2 });
}

/** A left click at a place: press, release, click. */
function leftClick(map: maplibregl.Map, c: Coordinate): void {
  mouse(map, 'mousedown', c);
  mouse(map, 'mouseup', c);
  mouse(map, 'click', c);
}

/** Waits until `ready()` holds, checking every 50 ms, for up to `ms`. */
async function until(ready: () => boolean, what: string, ms = 5000): Promise<void> {
  for (let t = 0; !ready(); t += 50) {
    if (t >= ms) throw new Error(`${what} didn't happen within ${ms / 1000} s`);
    await wait(50);
  }
}

/** The button whose text includes `text`, anywhere in the document (the menu is a Portal). */
const buttonWith = (text: string) => [...document.querySelectorAll('button')].find((b) => (b.textContent ?? '').replace(/\s+/g, ' ').includes(text)) ?? null;

/** Clicks the first button with this title. */
function clickTitled(title: string): void {
  const b = document.querySelector<HTMLElement>(`button[title="${title}"]`);
  if (!b) throw new Error(`no “${title}” button`);
  b.click();
}

function press(text: string): void {
  const b = buttonWith(text);
  if (!b) throw new Error(`no “${text}” button`);
  b.click();
}

// ─── Data (synthetic) ───

// Public landmarks, as the frame cases have them.
const PARIS = { lat: 48.8584, lng: 2.2945 };
const BRUSSELS = { lat: 50.8467, lng: 4.3525 };
const LYON = { lat: 45.764, lng: 4.8357 };
const EUROPE = { lat: 48, lng: 10 };

/** A seeded random number generator (mulberry32), so every run draws the same data. */
function random(seed: number): () => number {
  let s = seed >>> 0;
  return () => {
    s = (s + 0x6d2b79f5) >>> 0;
    let t = s;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

const round4 = (x: number) => Math.round(x * 1e4) / 1e4;

/** `n` places in a box, named Place 1 …, each with a radius in km when `radius` is given. */
function scatter(n: number, seed: number, lat: [number, number], lng: [number, number], radius?: [number, number]): Point[] {
  const r = random(seed);
  return Array.from({ length: n }, (_, i) => ({
    lat: round4(lat[0] + r() * (lat[1] - lat[0])),
    lng: round4(lng[0] + r() * (lng[1] - lng[0])),
    description: `Place ${i + 1}`,
    ...(radius ? { radius: Math.round(radius[0] + r() * (radius[1] - radius[0])) } : {}),
  }));
}

/** Points around a few centres, tight enough that the clustered layer clusters them. */
function clumps(centres: Coordinate[], each: number, spread: number, seed: number): Point[] {
  const r = random(seed);
  return centres.flatMap((c, k) =>
    Array.from({ length: each }, (_, i) => ({
      lat: round4(c.lat + (r() - 0.5) * spread),
      lng: round4(c.lng + (r() - 0.5) * spread * 1.5),
      description: `Place ${k * each + i + 1}`,
    })),
  );
}

/** The sharded layer's input: ids and coordinates, a dataset row without coordinates now and then. */
function pointSet(n: number, seed: number): PointSource {
  const r = random(seed);
  const ids: number[] = [];
  const lat: number[] = [];
  const lng: number[] = [];
  for (let i = 0; i < n; i++) {
    ids.push(i + 1);
    const missing = i % 97 === 13;
    lat.push(missing ? Number.NaN : round4(r() * 140 - 60));
    lng.push(missing ? Number.NaN : round4(r() * 358 - 179));
  }
  return { ids, lat, lng };
}

const EARTH_KM = 6371;
const rad = (d: number) => (d * Math.PI) / 180;
const deg = (r: number) => (r * 180) / Math.PI;

/** The point `km` from `c` on a bearing, as [lng, lat]. */
function destination(c: Coordinate, km: number, bearingDeg: number): [number, number] {
  const d = km / EARTH_KM;
  const b = rad(bearingDeg);
  const la1 = rad(c.lat);
  const lo1 = rad(c.lng);
  const la2 = Math.asin(Math.sin(la1) * Math.cos(d) + Math.cos(la1) * Math.sin(d) * Math.cos(b));
  const lo2 = lo1 + Math.atan2(Math.sin(b) * Math.sin(d) * Math.cos(la1), Math.cos(d) - Math.sin(la1) * Math.sin(la2));
  return [round4(deg(lo2)), round4(deg(la2))];
}

/** A closed ring `km` around `c`. */
const ring = (c: Coordinate, km: number, n = 72): [number, number][] => {
  const pts = Array.from({ length: n }, (_, i) => destination(c, km, (i * 360) / n));
  return [...pts, pts[0]];
};

const distanceKm = (a: Coordinate, b: Coordinate) => {
  const h = Math.sin(rad(b.lat - a.lat) / 2) ** 2 + Math.cos(rad(a.lat)) * Math.cos(rad(b.lat)) * Math.sin(rad(b.lng - a.lng) / 2) ** 2;
  return 2 * EARTH_KM * Math.asin(Math.sqrt(h));
};

const polygon = (coordinates: [number, number][][], properties: Record<string, unknown> = {}): GeoJSON.Feature => ({
  type: 'Feature',
  geometry: { type: 'Polygon', coordinates },
  properties,
});
const line = (coordinates: [number, number][], properties: Record<string, unknown> = {}): GeoJSON.Feature => ({
  type: 'Feature',
  geometry: { type: 'LineString', coordinates },
  properties,
});
const fc = (features: GeoJSON.Feature[]): F => ({ type: 'FeatureCollection', features });

/** A grid of cells over western Europe, each carrying its distance from Paris and a score. */
function heatGrid(): F {
  const cells: GeoJSON.Feature[] = [];
  for (let lat = 36; lat < 62; lat += 2)
    for (let lng = -12; lng < 32; lng += 2) {
      const km = distanceKm(PARIS, { lat: lat + 1, lng: lng + 1 });
      cells.push(
        polygon(
          [
            [
              [lng, lat],
              [lng + 2, lat],
              [lng + 2, lat + 2],
              [lng, lat + 2],
              [lng, lat],
            ],
          ],
          { distance: Math.round(km), score: Math.round(5000 - km) },
        ),
      );
    }
  return fc(cells);
}

/** A KML import's shapes: an area with a name, a route, and named pins. */
const KML = fc([
  polygon([ring(LYON, 180, 6)], { name: 'Area 1' }),
  polygon([ring({ lat: 52.2, lng: 5.3 }, 120, 5)], { name: 'Area 2', fill: '#ec4899', 'fill-opacity': 0.35, stroke: '#ec4899' }),
  line(
    [
      [2.35, 48.85],
      [4.35, 50.85],
      [6.95, 50.94],
      [8.68, 50.11],
    ],
    { name: 'Route 1' },
  ),
  { type: 'Feature', geometry: { type: 'Point', coordinates: [PARIS.lng, PARIS.lat] }, properties: { name: 'Place 1' } },
  { type: 'Feature', geometry: { type: 'Point', coordinates: [BRUSSELS.lng, BRUSSELS.lat] }, properties: { name: 'Place 2' } },
]);

/** Rounds a point turned up in, on two servers and the official game, as the context menu lists them. */
const OCCURRENCES: PointOccurrence[] = [
  { type: 'tracker', game: 'Game One', season: '2', round: '4', server: 'SERVER-A' },
  { type: 'tracker', game: 'Game Two', season: '', round: '1', server: 'Official TPG API' },
  { type: 'tracker', game: 'Game Three', season: '1', round: '', server: 'SERVER-A' },
  { type: 'tracker', game: 'Game Four', season: '3', round: '7', server: 'SERVER-B' },
  { type: 'official', game_id: 7, round: 3 },
  { type: 'unofficial', tracker_id: 1, unofficial_game_id: 9, layer: 'Round 2' },
];

/** The display options' layers and settings: the frame case's, plus the two layer-option builders. */
function displayOptions(): { layers: LayerOption[]; settings: SettingOption[] } {
  const [points, setPoints] = createSignal(true);
  const [members, setMembers] = createSignal(['a', 'b']);
  const [arcs, setArcs] = createSignal(false);
  const [voronoi, setVoronoi] = createSignal(false);
  const [labels, setLabels] = createSignal(true);
  const [kmlVisible, setKmlVisible] = createSignal(true);
  const [filterVisible, setFilterVisible] = createSignal(false);
  return {
    get layers(): LayerOption[] {
      return [
        {
          id: 'points',
          label: 'Points',
          icon: LayerIcons.points,
          color: T['accent-blue'],
          checked: points(),
          onChange: setPoints,
          description: 'Every dataset',
          subSettings: [
            {
              type: 'select',
              label: 'Style',
              value: 2,
              options: [
                { label: 'One', value: 1 },
                { label: 'Two', value: 2 },
              ],
              onChange: () => {},
            },
            { type: 'number', label: 'Size', value: 6, min: 1, max: 20, onChange: () => {} },
            { type: 'number', label: 'Radius', value: 25, min: 1, max: 500, isDistance: true, onChange: () => {} },
            { type: 'toggle', label: 'Borders', value: true, onChange: () => {} },
            { type: 'button', label: 'Remove', value: '', buttonLabel: 'Remove all', buttonVariant: 'danger', onChange: () => {} },
          ],
          children: [
            { id: 'a', label: 'player-a', checked: members().includes('a'), color: T['accent-blue'] },
            { id: 'b', label: 'player-b', checked: members().includes('b'), color: T['accent-purple'] },
            { id: 'c', label: 'player-c', checked: members().includes('c'), color: T['accent-green'] },
          ],
          onChildrenChange: setMembers,
        },
        { id: 'arcs', label: 'Arcs', color: '#884400', checked: arcs(), onChange: setArcs },
        { id: 'voronoi', label: 'Voronoi', icon: LayerIcons.voronoi, checked: voronoi(), onChange: setVoronoi },
        getKmlLayerOption({
          kmlData: () => KML,
          kmlFileName: () => 'places.kml',
          kmlVisible,
          kmlLoading: () => false,
          setKmlVisible,
          promptKmlUpload: () => {},
          clearKml: () => {},
          loadFromMyMapsUrl: () => Promise.resolve(),
          isMyMapsUrl: (url) => url.includes('/maps/d/'),
        }),
        getPolygonFilterLayerOption({
          polygonFilterData: () => null,
          polygonFilterFileName: () => null,
          polygonFilterVisible: filterVisible,
          setPolygonFilterVisible: setFilterVisible,
          polygonFilterLoading: () => false,
          polygonFilterActive: () => false,
          promptPolygonFilterUpload: () => {},
          clearPolygonFilter: () => {},
        }),
      ];
    },
    get settings(): SettingOption[] {
      return [
        {
          id: 'labels',
          label: 'Labels',
          checked: labels(),
          onChange: setLabels,
          description: 'Place names',
          subSettings: [{ type: 'toggle', label: 'Bold', value: false, onChange: () => {} }],
        },
        { id: 'grid', label: 'Grid', checked: false, onChange: () => {} },
      ];
    },
  };
}

function DisplayOptionsOnAMap() {
  const options = displayOptions();
  return (
    <MapComponent center={EUROPE} zoom={3.3}>
      <MapDisplayOptions title="Map layers" layers={options.layers} settings={options.settings} />
    </MapComponent>
  );
}

/** The probe's reading, shown on the map (the probe itself draws nothing). */
function ZoomProbeOnAMap() {
  const [zoom, setZoom] = createSignal<number | null>(null);
  return (
    <MapComponent center={EUROPE} zoom={3}>
      <MapZoomProbe onZoom={setZoom} />
      <div
        data-zoom-reading
        class="absolute bottom-3 left-3 z-10 rounded-md border border-white/10 bg-bg-secondary/90 px-2.5 py-1.5 font-mono text-xs text-text-secondary"
      >
        onZoom: {zoom() === null ? '…' : zoom()?.toFixed(2)}
      </div>
    </MapComponent>
  );
}

// The radius states compute their outline or field before they render, on the main thread (the
// gallery has no radius Worker: the client falls back when making one throws).
let radiusTileset = '';
const radiusPoints = scatter(14, 31, [40, 56], [-6, 24]);
async function radiusSetup(kind: 'outline' | 'field'): Promise<void> {
  const client = createRadiusClient(maplibregl, () => {
    throw new Error('the gallery runs the radius service on the main thread');
  });
  radiusTileset =
    kind === 'outline' ? (await client.computeRadiusOutline(radiusPoints, 250)).tileset : (await client.computeDistanceField(radiusPoints)).tileset;
}

const HUB_ARCS: ArcDefinition[] = scatter(14, 41, [-40, 65], [-120, 150]).map((p, i) => ({
  start: PARIS,
  end: p,
  group: i % 3 === 0 ? 'g1' : i % 3 === 1 ? 'g2' : undefined,
}));

export const gallery: GalleryEntry[] = [
  {
    id: 'map/map',
    title: 'Map',
    covers: ['Map'],
    notes:
      'The MapLibre map with its style, projection and label buttons, MapLibre’s own navigation and attribution controls and map.css’s overrides of them (D46). A right-click opens its context menu (a tap on a phone), which also starts the measuring and circle tools.',
    frame: 'fill',
    states: [
      {
        // tools/gallery's browser run checks MapLibre's controls on this state, at both widths.
        id: 'controls',
        title: 'the controls: attribution and navigation (D46)',
        golden: 'Map at 767 px: the attribution control and the navigation control',
        ...withMap(() => <MapComponent />),
      },
      {
        id: 'context-menu',
        title: 'a right-click: the menu, the place identified, a target, a page’s own option',
        golden: 'Map: a right-click opens the menu where it was; a drag closes it; tools from the menu; a lasso from drawRequest',
        ...withMap(
          () => (
            <MapComponent
              center={{ lat: 48.4, lng: 3.6 }}
              zoom={5}
              targets={[{ coord: BRUSSELS, label: 'Target 2' }]}
              showTargetOption
              onSetTarget={() => {}}
              contextMenuExtraOptions={[{ label: 'Move point here', icon: '↦', action: () => {} }]}
              coordinateInfo={() => ({ label: 'Score', value: '7' })}
            />
          ),
          {
            act: async (map) => {
              rightClick(map, PARIS);
              await until(() => !!buttonWith('Set as target'), 'the context menu');
              await identifyLocation(PARIS.lat, PARIS.lng); // the geocoder is in; the menu's own lookup lands with it
              await wait(400); // past the menu's touch arming (350 ms)
            },
          },
        ),
      },
      {
        id: 'measuring',
        title: 'measuring, from the menu: two legs and the live one',
        golden: 'MapTools: measuring: legs, the live leg and its readout, finish, clear',
        ...withMap(() => <MapComponent center={{ lat: 48.4, lng: 4 }} zoom={5} />, {
          act: async (map) => {
            rightClick(map, PARIS);
            await until(() => !!buttonWith('Measure distance'), 'the context menu');
            await wait(400); // past the menu's touch arming (350 ms)
            press('Measure distance');
            await nextFrame();
            leftClick(map, LYON);
            leftClick(map, BRUSSELS);
            mouse(map, 'mousemove', { lat: 49.61, lng: 6.13 });
            await nextFrame();
          },
        }),
      },
    ],
  },
  {
    id: 'map/info-popup',
    title: 'InfoPopup',
    covers: ['InfoPopup'],
    notes:
      'A small card over the map for one place: its kind (a target, midpoint, reflection or point) in its colour, the coordinates, a distance in the user’s unit, lines of its own, Copy and a Maps link.',
    frame: 'fill',
    states: [
      {
        id: 'target',
        title: 'a target: a distance, a description and lines of its own',
        golden: 'InfoPopup: every type, a distance and lines of its own; copy; the Maps link; close',
        ...withMap(() => {
          const data: PopupData = {
            coordinate: PARIS,
            title: 'Place 1',
            type: 'target',
            distance: 12.25,
            description: 'A place',
            additionalInfo: [
              { label: 'Rank', value: '1' },
              { label: 'Round', value: '4' },
            ],
          };
          return (
            <MapComponent center={PARIS} zoom={5}>
              <InfoPopup data={data} position={{ x: 80, y: 64 }} onClose={() => {}} />
            </MapComponent>
          );
        }),
      },
      {
        id: 'reflection-in-miles',
        title: 'a reflection, in miles',
        golden: 'InfoPopup: every type, a distance and lines of its own; copy; the Maps link; close',
        ...withMap(
          () => (
            <MapComponent center={LYON} zoom={5}>
              <InfoPopup data={{ coordinate: LYON, type: 'reflection', distance: 0.5 }} position={{ x: 80, y: 64 }} onClose={() => {}} />
            </MapComponent>
          ),
          { settings: { unit: 'miles' } },
        ),
      },
    ],
  },
  {
    id: 'map/map-display-options',
    title: 'MapDisplayOptions',
    covers: ['MapDisplayOptions'],
    notes:
      'The map’s Layers button and panel: layers with their colours and icons, settings, each one’s sub-settings and a layer’s members. Bottom left on a desktop, opening upwards; top right on a phone. getKmlLayerOption and getPolygonFilterLayerOption build two of its layers.',
    frame: 'fill',
    // Room for the open panel with a layer’s settings and members: it opens upwards from the bottom on a desktop.
    height: 760,
    states: [
      {
        id: 'closed',
        title: 'closed: the Layers button',
        ...withMap(() => <DisplayOptionsOnAMap />),
      },
      {
        id: 'open',
        title: 'open: layers, a layer’s members, settings',
        golden: 'MapDisplayOptions: layers, settings, sub-settings of every kind, the members',
        ...withMap(() => <DisplayOptionsOnAMap />, {
          act: async () => {
            press('Layers');
            await nextFrame();
            clickTitled('Show or hide each one');
          },
        }),
      },
      {
        // The panel expands one layer's extras at a time: its settings here, its members above.
        id: 'sub-settings',
        title: 'a layer’s sub-settings of every kind',
        golden: 'MapDisplayOptions: layers, settings, sub-settings of every kind, the members',
        ...withMap(() => <DisplayOptionsOnAMap />, {
          act: async () => {
            press('Layers');
            await nextFrame();
            clickTitled('Layer settings');
          },
        }),
      },
    ],
  },
  {
    id: 'map/rounds-by-server',
    title: 'RoundsByServer',
    covers: ['RoundsByServer'],
    notes:
      'A point’s rounds, one a line, grouped per server with the official game first. With a limit, the rest wait behind “View all”. The context menu and the CSV editor both list rounds with it.',
    frame: 'block',
    states: [
      {
        id: 'limited',
        title: 'grouped, the official one first, limited',
        golden: 'RoundsByServer: grouped, the official one first, limited, then all; one server without a header',
        render: () => (
          <div class="max-w-xs rounded-lg border border-white/10 bg-bg-secondary px-3 py-2">
            <RoundsByServer occurrences={OCCURRENCES} limit={3} />
          </div>
        ),
      },
      {
        id: 'all',
        title: 'all shown',
        golden: 'RoundsByServer: grouped, the official one first, limited, then all; one server without a header',
        render: () => (
          <div class="max-w-xs rounded-lg border border-white/10 bg-bg-secondary px-3 py-2">
            <RoundsByServer occurrences={OCCURRENCES} limit={3} />
          </div>
        ),
        play: () => press('View all'),
      },
    ],
  },
  {
    id: 'map/draggable-marker',
    title: 'DraggableMarker',
    covers: ['DraggableMarker'],
    notes:
      'One highlighted point as a DOM marker, so a drag follows the pointer at full frame rate whatever the dataset. Its ring is the theme’s blue; a label sits beside it.',
    frame: 'fill',
    states: [
      {
        id: 'draggable',
        title: 'draggable, labelled',
        golden: 'DraggableMarker: its theme-coloured style, a label, a drag past the antimeridian, the right-click hand-over',
        ...withMap(
          () => (
            <MapComponent center={{ lat: 10.5, lng: 20.25 }} zoom={5}>
              <DraggableMarker coord={{ lat: 10.5, lng: 20.25 }} color={T['accent-blue']} label="Place 1" draggable swallowClicks />
            </MapComponent>
          ),
          { ready: () => !!document.querySelector('.maplibregl-marker') },
        ),
      },
      {
        id: 'fixed',
        title: 'fixed, labelled, its own colour',
        golden: 'DraggableMarker: fixed from the start, labelled, clicks not swallowed, on a map that arrives late',
        ...withMap(
          () => (
            <MapComponent center={{ lat: -5.5, lng: 100.25 }} zoom={5}>
              <DraggableMarker coord={{ lat: -5.5, lng: 100.25 }} color={T['accent-green']} label="Place 2" draggable={false} />
            </MapComponent>
          ),
          { ready: () => !!document.querySelector('.maplibregl-marker') },
        ),
      },
    ],
  },
  {
    id: 'map/map-zoom-probe',
    title: 'MapZoomProbe',
    covers: ['MapZoomProbe'],
    notes: 'Draws nothing: it reports the map’s zoom to the page after every move and zoom. The reading here is the gallery’s, from its onZoom.',
    frame: 'fill',
    states: [
      {
        id: 'reporting',
        title: 'the zoom it reports, after a zoom in',
        golden: 'MapZoomProbe on a map that arrives late',
        ...withMap(() => <ZoomProbeOnAMap />, {
          act: async (map) => {
            map.zoomTo(4.5, { duration: 0 });
            await until(() => document.querySelector('[data-zoom-reading]')?.textContent?.includes('4.50') ?? false, 'the probe’s report');
          },
        }),
      },
    ],
  },
  {
    id: 'map/circle-layer',
    title: 'CircleLayer',
    covers: ['CircleLayer'],
    notes: 'Each point as a circle of its own radius in km (10 km without one), never smaller than a few pixels, so it stays clickable at any zoom.',
    frame: 'fill',
    states: [
      {
        id: 'interactive',
        title: 'the defaults, interactive',
        golden: 'CircleLayer: both handlers, the data signature, paint updates, the cursor',
        ...withMap(
          () => (
            <MapComponent center={EUROPE} zoom={3.3}>
              <CircleLayer
                id="circles"
                points={scatter(24, 11, [38, 58], [-6, 26], [80, 320])}
                color={T['accent-blue']}
                onClick={() => {}}
                onContextMenu={() => {}}
              />
            </MapComponent>
          ),
          { ready: drawn('circles-layer') },
        ),
      },
      {
        id: 'thick-stroke',
        title: 'not interactive, a thick stroke, twice the radius',
        golden: 'CircleLayer: not interactive, a thick stroke',
        ...withMap(
          () => (
            <MapComponent center={EUROPE} zoom={3.3}>
              <CircleLayer
                id="plain"
                points={scatter(12, 12, [38, 58], [-6, 26], [40, 160])}
                color={T['accent-purple']}
                strokeWidth={3}
                radiusScale={2}
                opacity={0.45}
              />
            </MapComponent>
          ),
          { ready: drawn('plain-layer') },
        ),
      },
    ],
  },
  {
    id: 'map/batched-circle-layer',
    title: 'BatchedCircleLayer',
    covers: ['BatchedCircleLayer'],
    notes: 'Many groups of circles in one layer, each group its own colour and opacity: how a page draws every player’s points at once.',
    frame: 'fill',
    states: [
      {
        id: 'groups',
        title: 'three groups, one fainter',
        golden: 'BatchedCircleLayer: groups, both handlers, lookups, empty groups',
        ...withMap(
          () => (
            <MapComponent center={EUROPE} zoom={3.3}>
              <BatchedCircleLayer
                id="groups"
                groups={[
                  { id: 'player-a', points: scatter(30, 21, [42, 58], [-6, 12], [20, 120]), color: T['accent-blue'] },
                  { id: 'player-b', points: scatter(30, 22, [40, 56], [8, 28], [20, 120]), color: T['accent-purple'] },
                  { id: 'player-c', points: scatter(20, 23, [38, 50], [-6, 20], [20, 120]), color: T['accent-green'], opacity: 0.4 },
                ]}
                onClick={() => {}}
              />
            </MapComponent>
          ),
          { ready: drawn('groups-batched-circle-layer') },
        ),
      },
    ],
  },
  {
    id: 'map/marker-layer',
    title: 'MarkerLayer',
    covers: ['MarkerLayer'],
    notes: 'Points as fixed-size dots with a white stroke, the same at every zoom; for the few highlighted points over a batched layer.',
    frame: 'fill',
    states: [
      {
        id: 'markers',
        title: 'markers with a menu',
        golden: 'MarkerLayer: a menu (its click action ignored), paint updates, the cursor',
        ...withMap(
          () => (
            <MapComponent center={EUROPE} zoom={3.3}>
              <MarkerLayer id="m" points={scatter(10, 31, [40, 57], [-4, 24])} color={T['accent-orange']} size={8} onContextMenu={() => {}} />
            </MapComponent>
          ),
          { ready: drawn('m-layer') },
        ),
      },
    ],
  },
  {
    id: 'map/batched-marker-layer',
    title: 'BatchedMarkerLayer',
    covers: ['BatchedMarkerLayer'],
    notes: 'Many markers in one layer, each with its own colour, size, opacity and stroke; a hollow one is only its ring (a secondary “scored here” spot).',
    frame: 'fill',
    states: [
      {
        id: 'markers',
        title: 'hollow, stroke colours, sizes',
        golden: 'BatchedMarkerLayer: hollow, stroke colours, sizes, both handlers',
        ...withMap(
          () => (
            <MapComponent center={EUROPE} zoom={3.3}>
              <BatchedMarkerLayer
                id="bm"
                markers={scatter(18, 41, [40, 57], [-4, 24]).map((p, i) => ({
                  id: `m${i}`,
                  point: p,
                  color: i % 2 ? T['accent-blue'] : T['accent-purple'],
                  hollow: i % 5 === 1,
                  strokeColor: i % 5 === 2 ? T['accent-yellow'] : undefined,
                  size: i % 4 === 0 ? 10 : undefined,
                  opacity: i % 6 === 3 ? 0.5 : undefined,
                }))}
                onClick={() => {}}
              />
            </MapComponent>
          ),
          { ready: drawn('bm-batched-marker-layer') },
        ),
      },
    ],
  },
  {
    id: 'map/clustered-marker-layer',
    title: 'ClusteredMarkerLayer',
    covers: ['ClusteredMarkerLayer'],
    notes: 'Markers that merge into counted clusters where they overlap; a click on a cluster eases the map in until it splits.',
    frame: 'fill',
    states: [
      {
        id: 'zoomed-out',
        title: 'zoomed out: clusters',
        golden: 'ClusteredMarkerLayer: a cluster click eases in; a point click; paint updates',
        ...withMap(
          () => (
            <MapComponent center={EUROPE} zoom={3.3}>
              <ClusteredMarkerLayer
                id="cl"
                points={clumps([PARIS, BRUSSELS, LYON, { lat: 52.52, lng: 13.4 }, { lat: 41.9, lng: 12.5 }, { lat: 40.42, lng: -3.7 }], 14, 1.2, 51)}
                color={T['accent-cyan']}
              />
            </MapComponent>
          ),
          { ready: drawn('cl-clusters') },
        ),
      },
      {
        id: 'zoomed-in',
        title: 'zoomed in: the points apart',
        golden: 'ClusteredMarkerLayer: a cluster click eases in; a point click; paint updates',
        ...withMap(
          () => (
            <MapComponent center={{ lat: 48.86, lng: 2.3 }} zoom={8.5}>
              <ClusteredMarkerLayer
                id="cl"
                points={clumps([PARIS, BRUSSELS, LYON, { lat: 52.52, lng: 13.4 }, { lat: 41.9, lng: 12.5 }, { lat: 40.42, lng: -3.7 }], 14, 1.2, 51)}
                color={T['accent-cyan']}
              />
            </MapComponent>
          ),
          { ready: drawn('cl-unclustered') },
        ),
      },
    ],
  },
  {
    id: 'map/pin-layer',
    title: 'PinLayer',
    covers: ['PinLayer'],
    notes: 'Teardrop pins in the site logo’s shape, anchored at the tip: for the few points that are a destination (targets), not for data.',
    frame: 'fill',
    states: [
      {
        id: 'pins',
        title: 'a colour and a height each',
        golden: 'PinLayer: an image per colour and height, reused; a style reload',
        ...withMap(
          () => (
            <MapComponent center={EUROPE} zoom={3.6}>
              <PinLayer id="pins" points={[PARIS, LYON]} color={T['accent-red']} />
              <PinLayer id="tall" points={[BRUSSELS, { lat: 52.52, lng: 13.4 }]} color={T['accent-blue']} height={44} />
            </MapComponent>
          ),
          { ready: drawn('pins-layer', 'tall-layer') },
        ),
      },
    ],
  },
  {
    id: 'map/arc-layer',
    title: 'ArcLayer',
    covers: ['ArcLayer'],
    notes: 'One great-circle arc between two places, split cleanly across the antimeridian and dense enough near the poles.',
    frame: 'fill',
    states: [
      {
        id: 'defaults-and-styled',
        title: 'the defaults across the antimeridian; one styled, near the pole',
        golden: 'ArcLayer: defaults, then styled; across the antimeridian and near a pole',
        ...withMap(
          () => (
            <MapComponent center={{ lat: 40, lng: -175 }} zoom={1.4}>
              <ArcLayer id="arc" start={{ lat: 10.5, lng: 140.5 }} end={{ lat: 35.5, lng: -130.25 }} />
              <ArcLayer id="polar" start={{ lat: 10.5, lng: 170.5 }} end={{ lat: 89.5, lng: -10.5 }} color="#ff00ff" width={3} opacity={0.6} />
            </MapComponent>
          ),
          { ready: drawn('arc-arc-layer', 'polar-arc-layer') },
        ),
      },
      {
        id: 'dashed',
        title: 'dashed, a colour of its own',
        golden: 'ArcLayer: dashed, on a map that arrives late',
        ...withMap(
          () => (
            <MapComponent center={{ lat: -10, lng: 85 }} zoom={1.4}>
              <ArcLayer id="dash" start={{ lat: 10.5, lng: 20.25 }} end={{ lat: -33.75, lng: 151.125 }} dashArray={[2, 2]} color="#abcdef" width={2} />
            </MapComponent>
          ),
          { ready: drawn('dash-arc-layer') },
        ),
      },
    ],
  },
  {
    id: 'map/batched-arc-layer',
    title: 'BatchedArcLayer',
    covers: ['BatchedArcLayer'],
    notes: 'Many great-circle arcs in one layer, coloured by group or arc by arc; adaptive arcs get enough points to stay true when zoomed in.',
    frame: 'fill',
    states: [
      {
        id: 'grouped',
        title: 'grouped, the group colours',
        golden: 'BatchedArcLayer: grouped, the signature, paint updates, per-arc styling and back',
        ...withMap(
          () => (
            <MapComponent center={{ lat: 25, lng: 15 }} zoom={1.2}>
              <BatchedArcLayer id="arcs" arcs={HUB_ARCS} groupColors={{ g1: T['accent-cyan'], g2: T['accent-purple'] }} resolution={24} width={2} />
            </MapComponent>
          ),
          { ready: drawn('arcs-batched-arc-layer') },
        ),
      },
      {
        id: 'per-arc',
        title: 'per-arc colours and opacities, dashed, adaptive',
        golden: 'BatchedArcLayer: per-arc colours, default resolution, adaptive, dashed, a sampled signature',
        ...withMap(
          () => (
            <MapComponent center={{ lat: 25, lng: 15 }} zoom={1.2}>
              <BatchedArcLayer
                id="styled"
                arcs={HUB_ARCS.map((a, i) => ({
                  start: a.start,
                  end: a.end,
                  color: i % 2 ? T['accent-orange'] : T['accent-yellow'],
                  opacity: i === 0 ? 1 : 0.35,
                }))}
                adaptive
                width={2}
              />
              <BatchedArcLayer
                id="plain"
                arcs={[
                  { start: LYON, end: { lat: -33.9, lng: 18.4 } },
                  { start: LYON, end: { lat: 40.7, lng: -74 } },
                ]}
                dashArray={[3, 1]}
              />
            </MapComponent>
          ),
          { ready: drawn('styled-batched-arc-layer', 'plain-batched-arc-layer') },
        ),
      },
    ],
  },
  {
    id: 'map/voronoi-layer',
    title: 'VoronoiLayer',
    covers: ['VoronoiLayer'],
    notes:
      'The spherical Voronoi diagram of the points: each one’s region of the globe, coloured so no two neighbours match, with exact great-circle edges. Computed in WASM; empty until it’s in and there are three points.',
    frame: 'fill',
    states: [
      {
        id: 'eight-cells',
        title: 'eight cells, every palette colour',
        golden: 'VoronoiLayer: eight cells, every palette colour',
        ...withMap(
          () => (
            <MapComponent center={{ lat: 15, lng: 0 }} zoom={1}>
              <VoronoiLayer id="v8" midpoints={Array.from({ length: 8 }, (_, i) => ({ lat: -60 + i * 15, lng: -150 + i * 40 }))} />
            </MapComponent>
          ),
          { ready: drawn('v8-fill') },
        ),
      },
      {
        id: 'selected',
        title: 'many cells, one selected, fainter',
        golden: 'VoronoiLayer: empty until WASM and three points; selection, opacity, the click highlight, a cell click',
        ...withMap(
          () => (
            <MapComponent center={EUROPE} zoom={3.3}>
              <VoronoiLayer id="vor" midpoints={scatter(30, 61, [36, 60], [-10, 30])} selectedIndex={4} opacity={0.3} onCellClick={() => {}} />
            </MapComponent>
          ),
          { ready: drawn('vor-fill', 'vor-selected') },
        ),
      },
    ],
  },
  {
    id: 'map/player-voronoi-layer',
    title: 'PlayerVoronoiLayer',
    covers: ['PlayerVoronoiLayer'],
    notes:
      'The Voronoi diagram of several players’ points, each cell in its owner’s colour: who is closest from anywhere on the map. Selecting a player brings their cells forward.',
    frame: 'fill',
    states: [
      {
        id: 'two-players',
        title: 'two players, one selected',
        golden: 'PlayerVoronoiLayer: two players, the selected player, opacity, a cell click and the highlight',
        ...withMap(
          () => (
            <MapComponent center={EUROPE} zoom={3.3}>
              <PlayerVoronoiLayer
                id="pv"
                players={[
                  { id: 'p1', name: 'player-a', color: T['accent-blue'], points: scatter(14, 71, [38, 60], [-10, 30]) },
                  { id: 'p2', name: 'player-b', color: T['accent-purple'], points: scatter(14, 72, [38, 60], [-10, 30]) },
                ]}
                selectedPlayerId="p2"
                opacity={0.35}
              />
            </MapComponent>
          ),
          { ready: drawn('pv-fill') },
        ),
      },
    ],
  },
  {
    id: 'map/heatmap-layer',
    title: 'HeatmapLayer',
    covers: ['HeatmapLayer'],
    notes:
      'Cells coloured by a value (the distance by default) over a range: a green-to-red gradient, or binary, green below the range’s top and red at or above it.',
    frame: 'fill',
    states: [
      {
        id: 'gradient',
        title: 'the gradient',
        golden: 'HeatmapLayer: the gradient, binary, another property, a new range',
        ...withMap(
          () => (
            <MapComponent center={EUROPE} zoom={3.3}>
              <HeatmapLayer id="heat" data={heatGrid()} minDistance={0} maxDistance={2000} opacity={0.4} />
            </MapComponent>
          ),
          { ready: drawn('heat-fill') },
        ),
      },
      {
        id: 'binary',
        title: 'binary, at 800 km',
        golden: 'HeatmapLayer: the gradient, binary, another property, a new range',
        ...withMap(
          () => (
            <MapComponent center={EUROPE} zoom={3.3}>
              <HeatmapLayer id="heat" data={heatGrid()} minDistance={0} maxDistance={800} colorMode="binary" opacity={0.35} />
            </MapComponent>
          ),
          { ready: drawn('heat-fill') },
        ),
      },
    ],
  },
  {
    id: 'map/penalty-fill-layer',
    title: 'PenaltyFillLayer',
    covers: ['PenaltyFillLayer'],
    notes:
      'Penalty areas in one colour, each at its own opacity, in one layer so overlaps composite: the survivor is the product of the weights, as the sampler computes it.',
    frame: 'fill',
    states: [
      {
        id: 'theme-default',
        title: 'the theme default, overlapping',
        golden: 'KmlOverlayLayer and PenaltyFillLayer: the theme defaults, new data',
        ...withMap(
          () => (
            <MapComponent center={EUROPE} zoom={3.3}>
              <PenaltyFillLayer
                id="pen"
                features={[
                  polygon([ring(PARIS, 600)], { opacity: 0.5 }),
                  polygon([ring({ lat: 47.5, lng: 11 }, 700)], { opacity: 0.35 }),
                  polygon([ring({ lat: 44, lng: 2 }, 450)], { opacity: 0.6 }),
                ]}
              />
            </MapComponent>
          ),
          { ready: drawn('pen-fill') },
        ),
      },
    ],
  },
  {
    id: 'map/kml-overlay-layer',
    title: 'KmlOverlayLayer',
    covers: ['KmlOverlayLayer'],
    notes:
      'An imported KML (a file or a My Maps link) drawn as it came: areas, lines, pins and names, in the file’s own colours where it has them and the theme’s orange where it doesn’t.',
    frame: 'fill',
    states: [
      {
        id: 'theme-defaults',
        title: 'areas, a route, named pins',
        golden: 'KmlOverlayLayer and PenaltyFillLayer: the theme defaults, new data',
        ...withMap(
          () => (
            <MapComponent center={{ lat: 49, lng: 5 }} zoom={4.6}>
              <KmlOverlayLayer id="kml" data={KML} />
            </MapComponent>
          ),
          { ready: drawn('kml-fill', 'kml-line') },
        ),
      },
    ],
  },
  {
    id: 'map/contour-layer',
    title: 'ContourLayer',
    covers: ['ContourLayer'],
    notes: 'Contour lines in their own colours with a label along each; a closed line gets a faint wash inside, an open one doesn’t.',
    frame: 'fill',
    states: [
      {
        id: 'rings',
        title: 'closed lines filled, an open one not',
        golden: 'ContourLayer: closed lines filled, open and short ones not; polygons kept as they are',
        ...withMap(
          () => (
            <MapComponent center={EUROPE} zoom={3.3}>
              <ContourLayer
                id="ct"
                data={fc([
                  line(ring(LYON, 400), { color: T['accent-green'], label: '400 km' }),
                  line(ring(LYON, 800), { color: T['accent-yellow'], label: '800 km' }),
                  line(ring(LYON, 1200), { color: T['accent-red'], label: '1,200 km' }),
                  line(
                    [
                      [-8, 56],
                      [4, 60],
                      [18, 58],
                      [28, 54],
                    ],
                    { color: T['accent-cyan'], label: 'open' },
                  ),
                ])}
                fillOpacity={0.12}
              />
            </MapComponent>
          ),
          { ready: drawn('ct-line', 'ct-fill') },
        ),
      },
    ],
  },
  {
    id: 'map/geojson-area-layer',
    title: 'GeoJsonAreaLayer',
    covers: ['GeoJsonAreaLayer'],
    notes: 'Polygon areas (a custom target area, a filter) as a wash with an outline: the theme’s colour by default, or one of its own.',
    frame: 'fill',
    states: [
      {
        id: 'theme-default',
        title: 'the theme default',
        golden: 'GeoJsonAreaLayer: no data, the theme default, a colour of its own',
        ...withMap(
          () => (
            <MapComponent center={EUROPE} zoom={3.3}>
              <GeoJsonAreaLayer
                id="ga"
                data={fc([polygon([ring({ lat: 47, lng: 8 }, 650, 7)], { name: 'Area 1' }), polygon([ring({ lat: 53, lng: 20 }, 300, 5)], { name: 'Area 2' })])}
              />
            </MapComponent>
          ),
          { ready: drawn('ga-fill') },
        ),
      },
      {
        id: 'own-colour',
        title: 'a colour, a wash and lines of its own',
        golden: 'GeoJsonAreaLayer: no data, the theme default, a colour of its own',
        ...withMap(
          () => (
            <MapComponent center={EUROPE} zoom={3.3}>
              <GeoJsonAreaLayer
                id="ga"
                data={fc([polygon([ring({ lat: 47, lng: 8 }, 650, 7)], { name: 'Area 1' }), polygon([ring({ lat: 53, lng: 20 }, 300, 5)], { name: 'Area 2' })])}
                color="#ec4899"
                fillOpacity={0.2}
                lineWidth={3}
                lineOpacity={0.9}
              />
            </MapComponent>
          ),
          { ready: drawn('ga-fill') },
        ),
      },
    ],
  },
  {
    id: 'map/radius-layer',
    title: 'RadiusLayer',
    covers: ['RadiusLayer'],
    notes:
      'Everywhere within a distance of the points, as one exact outline with a faint wash. The radius service cuts it into vector tiles served over its own tile protocol, so the page never holds the geometry. Here the service runs on the main thread.',
    frame: 'fill',
    states: [
      {
        id: 'no-label',
        title: 'no label',
        golden: 'RadiusLayer: no label, then one; a new tileset and colour (tpgradius:// URLs)',
        setup: () => radiusSetup('outline'),
        ...withMap(
          () => (
            <MapComponent center={EUROPE} zoom={3.3}>
              <RadiusLayer id="rad" tileset={radiusTileset} color={T['accent-cyan']} />
              <MarkerLayer id="sites" points={radiusPoints} color={T['accent-cyan']} size={4} strokeWidth={1} />
            </MapComponent>
          ),
          { ready: drawn('rad-line', 'rad-fill') },
        ),
      },
      {
        id: 'label',
        title: 'a label along the line, a stronger wash',
        golden: 'RadiusLayer: with a label from the start',
        setup: () => radiusSetup('outline'),
        ...withMap(
          () => (
            <MapComponent center={EUROPE} zoom={3.3}>
              <RadiusLayer id="radl" tileset={radiusTileset} color={T['accent-orange']} label="250 km" fillOpacity={0.2} />
            </MapComponent>
          ),
          { ready: drawn('radl-line', 'radl-label') },
        ),
      },
    ],
  },
  {
    id: 'map/distance-field-layer',
    title: 'DistanceFieldLayer',
    covers: ['DistanceFieldLayer'],
    notes:
      'How far the nearest point is, everywhere: the radius service draws exact distances into elevation tiles and a colour-relief layer maps them through the stops, under the basemap’s labels. New stops are a restyle, not a recompute.',
    frame: 'fill',
    states: [
      {
        id: 'under-the-labels',
        title: 'under the labels',
        golden: 'DistanceFieldLayer: under the labels; new stops, opacity and tileset',
        setup: () => radiusSetup('field'),
        ...withMap(
          () => (
            <MapComponent center={EUROPE} zoom={3.3}>
              <DistanceFieldLayer
                id="df"
                tileset={radiusTileset}
                stops={[
                  [0, T['accent-green']],
                  [400, T['accent-yellow']],
                  [900, T['accent-orange']],
                  [1600, T['accent-red']],
                ]}
                opacity={0.5}
              />
            </MapComponent>
          ),
          { ready: (m) => !!m.getLayer('df-relief') && sourceLoaded('df-source')(m) },
        ),
      },
    ],
  },
  {
    id: 'map/sharded-point-layer',
    title: 'ShardedPointLayer',
    covers: ['ShardedPointLayer'],
    notes:
      'Hundreds of thousands of editable points, split by id over GeoJSON sources of 12,500 each, one handed to MapLibre per frame. Past one shard the dots shrink, so a big dataset reads as a surface.',
    frame: 'fill',
    states: [
      {
        id: 'one-shard',
        title: 'one shard',
        golden: 'ShardedPointLayer: one shard; clicks, menus and hover; patches; restyled',
        ...withMap(
          () => (
            <MapComponent center={{ lat: 15, lng: 0 }} zoom={1}>
              <ShardedPointLayer id="sp" ref={(api) => api.reset(pointSet(600, 7))} color={T['accent-blue']} onClick={() => {}} />
            </MapComponent>
          ),
          { ready: drawn('sp-lyr-0') },
        ),
      },
      {
        id: 'dense',
        title: 'dense: 24,700 points in two shards',
        golden: 'ShardedPointLayer: dense shards over frames; a patch while loading reloads; a quick second reset; fewer shards',
        ...withMap(
          () => (
            <MapComponent center={{ lat: 15, lng: 0 }} zoom={1}>
              <ShardedPointLayer id="big" ref={(api) => api.reset(pointSet(24_700, 11))} color={T['accent-green']} />
            </MapComponent>
          ),
          { ready: drawn('big-lyr-0', 'big-lyr-1') },
        ),
      },
    ],
  },
];
