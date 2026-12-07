// What Analysis hands its map and three widgets, written into the DOM: the stand-ins for the map, its
// layer menu, its context (a recording map), its layers and two option builders, TargetCard,
// DataSourcePicker and PolygonFilter (the classic Closest's probes are the pattern).
// analysis.equivalence.test.tsx puts them in for @tpg-kit/map's and @tpg-kit/widgets'. The real ones
// have goldens of their own (ui/map, ui/widgets); here
// what matters is what the page draws and hands over, and what it does when they call back.
//
// Each probe writes its props as JSON (`data-props`), every getter read so the attribute follows it,
// and the names of the functions it was given (`data-fns`). Lists of more than eight are their length,
// their first and a digest; a GeoJSON collection its feature count and a digest; a Set its sorted
// values. Buttons call back what a person would: a click on the map, a right-click or a click on a
// layer's first point, a menu entry, a layer switched in the menu, a target typed, a dataset loaded.
// The map in the context is a recording one: what the deadzones add to it (sources, layers, images,
// a flight) is a line in the case's log; its view is a fixed box over Europe until "map: show the
// world" moves it.
import { createHash } from 'node:crypto';
import type { JSX } from '@solidjs/web';
import { For, omit, untrack } from 'solid-js';
import { DATASETS, log, userPoints } from './analysis.world.test-utils';

// biome-ignore lint/suspicious/noExplicitAny: the probes take the props the page passes
type Props = Record<string, any>;

const digest = (v: unknown) => createHash('sha256').update(JSON.stringify(v)).digest('hex').slice(0, 16);

function show(v: unknown): unknown {
  if (v instanceof Set) return show([...v].sort());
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

/** Every probe's last props, by probe: the equivalence test checks the state the page hands over. */
export const seen: Record<string, Props> = {};

/** Where the map probe's clicks land: Zürich. */
export const MAP_CLICK = { lat: 47.3769, lng: 8.5417 };

// ── the map in the context: a recording one ──

type Handler = (e?: unknown) => void;
const EUROPE_VIEW = { west: -30, east: 50, south: 25, north: 72 };

function recordingMap() {
  const sources = new globalThis.Map<string, unknown>();
  const layers = new Set<string>();
  const handlers = new globalThis.Map<string, Set<Handler>>();
  let view = { ...EUROPE_VIEW };
  const data = (d: unknown) => JSON.stringify(show(d));
  // The map's own element, in none of the page, 800 by 600: the deadzones' hit test measures it, and
  // their marks' place asks for it (and finds no layer of @tpg-kit/map's to go under: here those are probes).
  const element = Object.assign(document.createElement('div'), {
    getBoundingClientRect: () => ({ left: 0, top: 0, right: 800, bottom: 600 }) as DOMRect,
  });
  const m = {
    getCenter: () => ({ lat: (view.south + view.north) / 2, lng: (view.west + view.east) / 2 }),
    getZoom: () => 3,
    getBounds: () => ({ getWest: () => view.west, getEast: () => view.east, getSouth: () => view.south, getNorth: () => view.north }),
    on: (ev: string, fn: Handler) => {
      if (!handlers.has(ev)) handlers.set(ev, new Set());
      handlers.get(ev)!.add(fn);
    },
    off: (ev: string, fn: Handler) => void handlers.get(ev)?.delete(fn),
    getSource: (id: string) =>
      sources.has(id)
        ? {
            setData: (d: unknown) => {
              log(`map.setData ${id} ${data(d)}`);
              sources.set(id, d);
            },
          }
        : undefined,
    addSource: (id: string, spec: { data?: unknown }) => {
      log(`map.addSource ${id} ${data(spec.data)}`);
      sources.set(id, spec.data);
    },
    removeSource: (id: string) => {
      log(`map.removeSource ${id}`);
      sources.delete(id);
    },
    getLayer: (id: string) => (layers.has(id) ? { id } : undefined),
    addLayer: (spec: { id: string; type: string }) => {
      log(`map.addLayer ${spec.id} ${digest(spec)}`);
      layers.add(spec.id);
    },
    removeLayer: (id: string) => {
      log(`map.removeLayer ${id}`);
      layers.delete(id);
    },
    hasImage: () => true,
    addImage: (id: string) => log(`map.addImage ${id}`),
    queryRenderedFeatures: () => [],
    getCanvas: () => ({ style: {} as Record<string, string> }),
    getContainer: () => element,
    fitBounds: (b: unknown, opts: unknown) => log(`map.fitBounds ${JSON.stringify(b)} ${JSON.stringify(opts)}`),
    /** The probe's: the view moves to the whole world, then 'moveend'. */
    showWorld: () => {
      view = { west: -180, east: 180, south: -85, north: 85 };
      for (const fn of [...(handlers.get('moveend') ?? [])]) fn();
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

// ── the map ──

/** Stand-ins for the layer menu's icons: the page passes them through, so a word each will do. */
export const LayerIcons = new Proxy({} as Record<string, string>, { get: (_, k) => `icon:${String(k)}` });

export function Map(props: Props) {
  const own = props;
  const rest = omit(props, 'children');
  seen.Map = props;
  return (
    <div data-probe="Map" data-props={json(rest)} data-fns={fns(rest)}>
      <button type="button" onClick={() => rest.onMapClick?.(MAP_CLICK)}>
        map: click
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
      <button type="button" onClick={() => rest.onContextMenuClose?.()}>
        map: close the menu
      </button>
      <button type="button" onClick={() => map.showWorld()}>
        map: show the world
      </button>
      <For each={(rest.contextMenuExtraOptions ?? []) as Props[]}>
        {(o) => <button type="button" onClick={() => o.action(MAP_CLICK)}>{`menu: ${o.label}`}</button>}
      </For>
      {own.children}
    </div>
  );
}

export function MapDisplayOptions(props: Props) {
  const own = props;
  const rest = omit(props, 'layers', 'settings');
  const sub = (layer: Props, s: Props) => {
    const name = `${layer.id}:${s.label}`;
    if (s.type === 'toggle') return <button type="button" data-probe-sub={name} onClick={() => s.onChange(!s.value)}>{`${name} ${s.value}`}</button>;
    if (s.type === 'select')
      return (
        <select data-probe-sub={name} value={String(s.value)} onChange={(e) => s.onChange(e.currentTarget.value)}>
          <For each={s.options as { label: string; value: string }[]}>{(o) => <option value={String(o.value)}>{o.label}</option>}</For>
        </select>
      );
    if (s.type === 'number')
      return <input type="number" data-probe-sub={name} data-props={json(s)} value={s.value} onChange={(e) => s.onChange(Number(e.currentTarget.value))} />;
    return (
      <button type="button" data-probe-sub={name} onClick={() => s.onChange(s.value)}>
        {name}
      </button>
    );
  };
  // The pages hand the menu new option objects for the same layers at every change. A layer option is a
  // record with an id, so a row is kept by it (a row kept by its object would be built again each time),
  // its settings by their place and its children by their id: as ui/map's own menu keeps them
  // (MapDisplayOptions.tsx).
  return (
    <div data-probe="MapDisplayOptions" data-props={json(rest)}>
      <For each={own.layers as Props[]} keyed={(l) => l.id}>
        {(l) => (
          <div data-probe-layer={l().id} data-props={json(l(), ['subSettings', 'children'])}>
            <button type="button" onClick={() => l().onChange(!l().checked)}>{`layer ${l().id}`}</button>
            <For each={(l().subSettings ?? []) as Props[]} keyed={false}>
              {(s) => <span data-props={json(s(), ['options'])}>{sub(l(), s())}</span>}
            </For>
            <For each={(l().children ?? []) as Props[]} keyed={(c) => c.id}>
              {(c, i) => (
                <button
                  type="button"
                  data-props={json(c())}
                  onClick={() => l().onChildrenChange?.((l().children as Props[]).filter((x) => (x.id === c().id ? !x.checked : x.checked)).map((x) => x.id))}
                >{`layer ${l().id} child ${i() + 1}`}</button>
              )}
            </For>
          </div>
        )}
      </For>
    </div>
  );
}

/** ui/map's option builders (they take the stores, D46): a fixed option each. */
export const getKmlLayerOption = (_state?: unknown) => ({
  id: 'kml-overlay',
  label: 'Geo Overlay',
  icon: 'icon:kml',
  checked: false,
  onChange: () => {},
  description: 'the probe',
});
export const getPolygonFilterLayerOption = (_state?: unknown) => ({
  id: 'polygon-filter',
  label: 'Polygon Filter',
  icon: 'icon:polygon',
  checked: false,
  onChange: () => {},
  description: 'the probe',
});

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
export const MarkerLayer = layer('MarkerLayer');
export const CircleLayer = layer('CircleLayer', (p) => [
  ...(p.onClick && first(p) ? ([[`click ${p.id}`, () => p.onClick(first(p))]] as [string, () => void][]) : []),
  ...(p.onContextMenu && first(p) ? ([[`right-click ${p.id}`, () => p.onContextMenu(first(p))]] as [string, () => void][]) : []),
]);
export const ArcLayer = layer('ArcLayer');
export const BatchedArcLayer = layer('BatchedArcLayer');
export const BatchedCircleLayer = layer('BatchedCircleLayer', (p) =>
  (p.groups as Props[]).slice(0, 2).flatMap((g, i): [string, () => void][] => [
    [`click ${p.id} group ${i + 1}`, () => p.onClick?.(g.points[0], g.id)],
    [`right-click ${p.id} group ${i + 1}`, () => p.onContextMenu?.(g.points[0], g.id)],
  ]),
);
export const BatchedMarkerLayer = layer('BatchedMarkerLayer', (p) =>
  p.onClick ? (p.markers as Props[]).slice(0, 3).map((m, i): [string, () => void] => [`click ${p.id} #${i + 1}`, () => p.onClick(m)]) : [],
);
export const PinLayer = layer('PinLayer');
export const VoronoiLayer = layer('VoronoiLayer', (p) => (p.onCellClick ? [[`click ${p.id} cell 1`, () => p.onCellClick(0)]] : []));
export const PlayerVoronoiLayer = layer('PlayerVoronoiLayer', (p) =>
  p.onCellClick && p.players?.length ? [[`click ${p.id} cell 1`, () => p.onCellClick(p.players[0].id, 0)]] : [],
);
export const ContourLayer = layer('ContourLayer');
export const RadiusLayer = layer('RadiusLayer');
export const DistanceFieldLayer = layer('DistanceFieldLayer');
export const KmlOverlayLayer = layer('KmlOverlayLayer');

// ── the widgets ──

export function TargetCard(props: Props) {
  seen.TargetCard = props;
  let input!: HTMLInputElement;
  const values = () =>
    JSON.stringify(
      show({
        targets: props.targets,
        activePickTargetId: props.activePickTargetId,
        activePickField: props.activePickField,
        storageKey: props.storageKey,
        frameless: props.frameless,
        showModeSelector: props.showModeSelector,
        enableRoundImport: props.enableRoundImport,
        targetMode: props.targetMode?.(),
        circleRadius: props.circleRadius?.(),
        provenance: props.provenance?.(),
      }),
    );
  const id = (i: number) => props.targets[i]?.id;
  return (
    <div data-probe="TargetCard" data-props={values()} data-fns={fns(props)}>
      <input data-probe="target-input" ref={input} />
      <button type="button" onClick={() => props.onUpdateTarget(id(0), input.value)}>
        target: type #1
      </button>
      <button type="button" onClick={() => props.onUpdateTarget(id(1), input.value)}>
        target: type #2
      </button>
      <button type="button" onClick={() => props.onUpdateTargetLineEnd(id(0), input.value)}>
        target: type the line end #1
      </button>
      <button type="button" onClick={() => props.onAddTarget()}>
        target: add
      </button>
      <button type="button" onClick={() => props.onRemoveTarget(id(props.targets.length - 1))}>
        target: remove the last
      </button>
      <button type="button" onClick={() => props.onClearAll()}>
        target: clear
      </button>
      <button type="button" onClick={() => props.onPickTarget(id(0), 'coord')}>
        target: pick #1 on the map
      </button>
      <For each={['point', 'line', 'circle']}>{(m) => <button type="button" onClick={() => props.onTargetModeChange(m)}>{`target: ${m}`}</button>}</For>
      <button type="button" onClick={() => props.onCircleRadiusChange(250)}>
        target: radius 250
      </button>
    </div>
  );
}

/** The picker as the page sees it: a dataset or a player loaded, with the selection the real picker stores (`tpg_selection_<key>`). */
export function DataSourcePicker(props: Props) {
  seen[`DataSourcePicker ${props.storageKey ?? 'member'}`] = props;
  const who = props.storageKey ?? 'member';
  const select = (sel: object) => {
    if (props.storageKey) localStorage.setItem(`tpg_selection_${props.storageKey}`, JSON.stringify(sel));
  };
  return (
    <div data-probe="DataSourcePicker" data-props={json(props)} data-fns={fns(props)}>
      <For each={Object.keys(DATASETS)}>
        {(name) => (
          <button
            type="button"
            onClick={() => {
              select({ mode: 'csv', csvSourceType: 'upload', filename: `${name}.csv` });
              props.onDataLoaded(
                DATASETS[name].map((p) => ({ ...p })),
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

export function PolygonFilter(props: Props) {
  seen.PolygonFilter = props;
  return (
    <div
      data-probe="PolygonFilter"
      data-props={JSON.stringify({ total: props.totalPoints?.(), filtered: props.filteredPoints?.(), storageKey: props.storageKey })}
    />
  );
}
