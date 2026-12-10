// What the Hashed TPG hands its map and two widgets, written into the DOM: the stand-ins for the map, its
// context (a recording map), its layers, TargetCard and DataSourcePicker (Analysis' probes,
// analysis.probes.test-utils.tsx, are the pattern, and its layer menu and TargetCard are used as they
// are). hash.equivalence.test.tsx puts them in for @tpg-kit/map's and @tpg-kit/widgets'.
//
// Each probe writes its props as JSON (`data-props`), every getter read so the attribute follows it, and
// the names of the functions it was given (`data-fns`); lists of more than eight are their length, their
// first and a digest; a GeoJSON collection its feature count and a digest. Buttons call back what a person
// would: a click on the map, a right-click on the map or on a layer's first point (the menu's lines, the
// page's contextStats, are then written down), a menu entry, a layer's first point or marker clicked, a
// dataset loaded. The map in the context is a recording one: what the field layer adds to it (two raster
// sources and their layers, their tiles and opacity) is a line in the case's log; "map: draw the field"
// asks the field's tiles MapLibre would, through the registered protocol (the world's askTile), and "map:
// draw the field where it flew" the same over where the page last flew the map; its view is a fixed box
// over Europe until "map: show the world" moves it.
import { createHash } from 'node:crypto';
import type { JSX } from '@solidjs/web';
import { createSignal, For, Show, omit, untrack } from 'solid-js';
import { askTile, log, PHOTOS, userPoints } from './hash.world.test-utils';

export {
  DistanceFieldLayer,
  getKmlLayerOption,
  getPolygonFilterLayerOption,
  KmlOverlayLayer,
  LayerIcons,
  MapDisplayOptions,
  PlayerVoronoiLayer,
  RadiusLayer,
  TargetCard,
  VoronoiLayer,
} from './analysis.probes.test-utils';

// biome-ignore lint/suspicious/noExplicitAny: the probes take the props the page passes
type Props = Record<string, any>;

const digest = (v: unknown) => createHash('sha256').update(JSON.stringify(v)).digest('hex').slice(0, 16);

function show(v: unknown): unknown {
  if (Array.isArray(v)) return v.length > 8 ? { n: v.length, first: show(v[0]), digest: digest(v) } : v.map(show);
  if (typeof v === 'function') return undefined;
  if (typeof Node !== 'undefined' && v instanceof Node) return '[node]';
  if (v && typeof v === 'object') {
    const o = v as Record<string, unknown>;
    if (o.type === 'FeatureCollection' && Array.isArray(o.features)) return { features: o.features.length, digest: digest(o) };
    const out: Record<string, unknown> = {};
    for (const k of Object.keys(o)) out[k] = show(o[k]);
    return out;
  }
  return v;
}
const json = (props: Props, omit: string[] = []) => {
  const out: Record<string, unknown> = {};
  for (const k of Object.keys(props)) if (!omit.includes(k) && typeof props[k] !== 'function') out[k] = show(props[k]);
  return JSON.stringify(out);
};
const fns = (props: Props) =>
  Object.keys(props)
    .filter((k) => typeof props[k] === 'function')
    .sort()
    .join(' ');

/** Every probe's last props, by probe: the equivalence test checks what the page hands over. */
export const seen: Record<string, Props> = {};

/** Where the map probe's clicks land: a place by Lake Geneva, written to nine places. */
export const MAP_CLICK = { lat: 46.204391234, lng: 6.143158765 };

// ── the map in the context: a recording one ──

type Handler = (e?: unknown) => void;
const EUROPE_VIEW = { west: -30, east: 50, south: 25, north: 72 };
/** The basemap's layers: the field goes under the first symbol layer (its labels). */
const STYLE_LAYERS = [
  { id: 'background', type: 'background' },
  { id: 'place-labels', type: 'symbol' },
];

interface RasterSource {
  tiles: string[];
  maxzoom: number;
  tileSize: number;
}

function recordingMap() {
  const sources = new globalThis.Map<string, RasterSource | unknown>();
  const layers = new Set<string>();
  const handlers = new globalThis.Map<string, Set<Handler>>();
  let view = { ...EUROPE_VIEW };
  // The map's own element, in none of the page: the field's place asks for it (and finds no layer of
  // @tpg-kit/map's to go under: here those are the probes below).
  const element = document.createElement('div');
  const m = {
    getContainer: () => element,
    getCenter: () => ({ lat: (view.south + view.north) / 2, lng: (view.west + view.east) / 2 }),
    getZoom: () => 3,
    getBounds: () => ({ getWest: () => view.west, getEast: () => view.east, getSouth: () => view.south, getNorth: () => view.north }),
    on: (ev: string, fn: Handler) => {
      if (!handlers.has(ev)) handlers.set(ev, new Set());
      handlers.get(ev)!.add(fn);
    },
    off: (ev: string, fn: Handler) => void handlers.get(ev)?.delete(fn),
    getStyle: () => ({ layers: STYLE_LAYERS }),
    getSource: (id: string) => {
      if (!sources.has(id)) return undefined;
      const s = sources.get(id) as RasterSource;
      return {
        get tiles() {
          return s.tiles;
        },
        get maxzoom() {
          return s.maxzoom;
        },
        setTiles: (tiles: string[]) => {
          log(`map.setTiles ${id} ${JSON.stringify(tiles)}`);
          s.tiles = tiles;
        },
      };
    },
    addSource: (id: string, spec: RasterSource & { type: string }) => {
      log(`map.addSource ${id} ${JSON.stringify(spec)}`);
      sources.set(id, { tiles: spec.tiles, maxzoom: spec.maxzoom, tileSize: spec.tileSize });
    },
    removeSource: (id: string) => {
      log(`map.removeSource ${id}`);
      sources.delete(id);
    },
    getLayer: (id: string) => (layers.has(id) ? { id } : STYLE_LAYERS.find((l) => l.id === id)),
    addLayer: (spec: { id: string }, before?: string) => {
      log(`map.addLayer ${JSON.stringify(spec)} before ${before}`);
      layers.add(spec.id);
    },
    removeLayer: (id: string) => {
      log(`map.removeLayer ${id}`);
      layers.delete(id);
    },
    setPaintProperty: (layer: string, prop: string, value: unknown) => log(`map.setPaintProperty ${layer} ${prop} ${JSON.stringify(value)}`),
    /** The probe's: the view moves to the whole world, then 'moveend'. */
    showWorld: () => {
      view = { west: -180, east: 180, south: -85, north: 85 };
      for (const fn of [...(handlers.get('moveend') ?? [])]) fn();
    },
    /** The probe's: the tiles MapLibre would ask its raster sources for, two of each at `z` over `at`, wash before marks. */
    tileUrls: (at: { lat: number; lng: number }, z: number): string[] => {
      const urls: string[] = [];
      for (const [, s] of sources) {
        const src = s as RasterSource;
        const zoom = Math.min(z, src.maxzoom);
        const n = 2 ** zoom;
        const sl = Math.sin((at.lat * Math.PI) / 180);
        const x = Math.floor(((at.lng + 180) / 360) * n);
        const y = Math.floor((0.5 - Math.log((1 + sl) / (1 - sl)) / (4 * Math.PI)) * n);
        for (const dx of [0, 1])
          urls.push(
            src.tiles[0]
              .replace('{z}', String(zoom))
              .replace('{x}', String(x + dx))
              .replace('{y}', String(y)),
          );
      }
      return urls;
    },
  };
  return m;
}
let map = recordingMap();
/** A fresh recording map for the next case (the cases' reset). */
export function resetMap(): void {
  map = recordingMap();
}
export const useMapContext = () => ({ map: () => map, isReady: () => true });
export const MapProvider = (props: { children?: JSX.Element }) => props.children;

/** Where "map: draw the field" asks for tiles: over the map click, at street level and zoomed out (where 100 m spots light up). */
const TILE_ZOOMS = [19, 6];
/** …and "map: draw the field where it flew": over where the page last flew the map, at street level. */
const FLOWN_ZOOMS = [20, 17];

// ── the map ──

/** The tiles MapLibre would ask the field's sources for, at each zoom over a place, asked for together. */
function drawField(at: { lat: number; lng: number }, zooms: number[]): void {
  for (const z of zooms) for (const url of map.tileUrls(at, z)) void askTile(url);
}

export function Map(props: Props) {
  const own = props;
  const rest = omit(props, 'children');
  seen.Map = props;
  // The menu open on the map (not on a point): its lines are the page's contextStats for the click.
  const [menuAt, setMenuAt] = createSignal<{ lat: number; lng: number } | null>(null);
  const stats = () => {
    const cp = rest.clickedPoint;
    if (cp) return rest.contextStats?.(cp.point, cp.point) ?? [];
    const at = menuAt();
    return at ? (rest.contextStats?.(at, null) ?? []) : [];
  };
  return (
    <div data-probe="Map" data-props={json(rest)} data-fns={fns(rest)}>
      <button type="button" onClick={() => rest.onMapClick?.(MAP_CLICK)}>
        map: click
      </button>
      <button type="button" onClick={() => setMenuAt(MAP_CLICK)}>
        map: right-click
      </button>
      <button type="button" onClick={() => rest.onSetTarget?.(MAP_CLICK)}>
        map: set the target here
      </button>
      <button type="button" onClick={() => rest.clickedPoint && rest.onIgnorePoint?.(rest.clickedPoint.point, rest.clickedPoint.listType)}>
        map: ignore the point
      </button>
      <button type="button" onClick={() => rest.clickedPoint && rest.onUnignorePoint?.(rest.clickedPoint.point, rest.clickedPoint.listType)}>
        map: unignore the point
      </button>
      <button
        type="button"
        onClick={() => {
          setMenuAt(null);
          rest.onContextMenuClose?.();
        }}
      >
        map: close the menu
      </button>
      <button type="button" onClick={() => map.showWorld()}>
        map: show the world
      </button>
      <button type="button" onClick={() => drawField(MAP_CLICK, TILE_ZOOMS)}>
        map: draw the field
      </button>
      <button type="button" onClick={() => rest.flyTo && drawField(rest.flyTo.center, FLOWN_ZOOMS)}>
        map: draw the field where it flew
      </button>
      <Show when={rest.clickedPoint || menuAt()}>
        <div data-probe="menu" data-stats={JSON.stringify(stats())}>
          <For each={(rest.contextMenuExtraOptions ?? []) as Props[]}>
            {(o) => <button type="button" onClick={() => o.action(MAP_CLICK)}>{`menu: ${o.label}`}</button>}
          </For>
        </div>
      </Show>
      {own.children}
    </div>
  );
}

// ── the layers ──

function layer(name: string, actions: (props: Props) => [string, () => void][] = () => []) {
  return (props: Props): JSX.Element => {
    // a layer's id is its own for good: read once, never followed
    seen[`${name} ${untrack(() => props.id)}`] = props;
    return (
      <div data-probe={name} data-props={json(props)} data-fns={fns(props)}>
        <For each={actions(props)}>
          {([label, act]) => (
            <button type="button" onClick={act}>
              {label}
            </button>
          )}
        </For>
      </div>
    );
  };
}

const first = (p: Props) => p.points?.[0];
export const MarkerLayer = layer('MarkerLayer', (p) => (p.onClick && first(p) ? [[`click ${p.id}`, () => p.onClick(first(p), { x: 0, y: 0 }, 0)]] : []));
export const CircleLayer = layer('CircleLayer', (p) => [
  ...(p.onClick && first(p) ? ([[`click ${p.id}`, () => p.onClick(first(p))]] as [string, () => void][]) : []),
  ...(p.onContextMenu && first(p) ? ([[`right-click ${p.id}`, () => p.onContextMenu(first(p))]] as [string, () => void][]) : []),
]);
export const ArcLayer = layer('ArcLayer');
export const BatchedArcLayer = layer('BatchedArcLayer');
export const BatchedCircleLayer = layer('BatchedCircleLayer', (p) =>
  (p.groups as Props[]).slice(0, 2).flatMap((g, i): [string, () => void][] =>
    g.points.length
      ? [
          [`click ${p.id} group ${i + 1}`, () => p.onClick?.(g.points[0], g.id)],
          [`right-click ${p.id} group ${i + 1}`, () => p.onContextMenu?.(g.points[0], g.id)],
        ]
      : [],
  ),
);
export const BatchedMarkerLayer = layer('BatchedMarkerLayer', (p) =>
  p.onClick ? (p.markers as Props[]).slice(0, 3).map((m, i): [string, () => void] => [`click ${p.id} #${i + 1}`, () => p.onClick(m)]) : [],
);
export const PinLayer = layer('PinLayer');
export const ContourLayer = layer('ContourLayer');
export const GeoJsonAreaLayer = layer('GeoJsonAreaLayer');

// ── the picker ──

/** The picker as the page sees it: photos or a player loaded, with the selection the real picker stores (`tpg_selection_<key>`). */
export function DataSourcePicker(props: Props) {
  seen[`DataSourcePicker ${props.storageKey ?? 'member'}`] = props;
  const who = props.storageKey ?? 'member';
  const select = (sel: object) => {
    if (props.storageKey) localStorage.setItem(`tpg_selection_${props.storageKey}`, JSON.stringify(sel));
  };
  return (
    <div data-probe="DataSourcePicker" data-props={json(props)} data-fns={fns(props)}>
      <For each={Object.keys(PHOTOS)}>
        {(name) => (
          <button
            type="button"
            onClick={() => {
              select({ mode: 'csv', csvSourceType: 'upload', filename: `${name}.csv` });
              props.onDataLoaded(
                PHOTOS[name].map((p) => ({ ...p })),
                'csv',
                `${name}.csv`,
              );
            }}
          >
            {`picker ${who}: load ${name}`}
          </button>
        )}
      </For>
      <button
        type="button"
        onClick={() => {
          select({ mode: 'user', discordId: 'mock-user-n', userName: 'player-n' });
          props.onDataLoaded(userPoints('mock-user-n'), 'user', 'player-n', 'mock-user-n');
        }}
      >
        {`picker ${who}: load player-n`}
      </button>
    </div>
  );
}
