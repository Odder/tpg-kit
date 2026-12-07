// What the classic Closest hands its map and five widgets, written into the DOM: the stand-ins for the
// map, its layer menu, its layers and their two option builders, TargetCard, DataSourcePicker,
// PolygonFilter, DatasetsPlayers and TeamManagementModal (data-lab's probe is the pattern).
// closest.equivalence.test.tsx puts them in for @tpg-kit/map's and @tpg-kit/widgets'. The real ones have
// goldens of their own (ui/map, ui/widgets); here what
// matters is what the page draws and hands over, and what it does when they call back.
//
// Each probe writes its props as JSON (`data-props`), every getter read so the attribute follows it,
// and the names of the functions it was given (`data-fns`). Lists of more than eight are their length,
// their first and a digest; a GeoJSON collection its feature count and a digest; a Set its sorted
// values. Accessor props a widget reads (TargetCard's mode, radius and provenance) are read. The
// widgets' state props the page passes and the recording's widgets read from the stores themselves (the
// roster, the polygon filter) aren't written: `seen` keeps every probe's last props, for the
// equivalence test to check them. Buttons call back what a person would: a click on the map, a right-click on a
// layer's first point, a layer switched in the menu, a target typed, a dataset loaded.
import { createHash } from 'node:crypto';
import type { JSX } from '@solidjs/web';
import { For, omit, untrack } from 'solid-js';
import { DATASETS, userPoints } from './closest.world.test-utils';

// biome-ignore lint/suspicious/noExplicitAny: the probes take the props the page passes
type Props = Record<string, any>;

const digest = (v: unknown) => createHash('sha256').update(JSON.stringify(v)).digest('hex').slice(0, 16);

/** A prop's value as the probe writes it down. */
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

/** Where the map probe's "click" and the Voronoi probes' right-click land: Zürich. */
export const MAP_CLICK = { lat: 47.3769, lng: 8.5417 };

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
      <button type="button" onClick={() => rest.onAddToDataset?.(MAP_CLICK)}>
        map: add to the dataset
      </button>
      <button type="button" onClick={() => rest.clickedPoint && rest.onIgnorePoint?.(rest.clickedPoint.point)}>
        map: ignore the point
      </button>
      <button type="button" onClick={() => rest.clickedPoint && rest.onUnignorePoint?.(rest.clickedPoint.point)}>
        map: unignore the point
      </button>
      <button type="button" onClick={() => rest.onContextMenuClose?.()}>
        map: close the menu
      </button>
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
        <select data-probe-sub={name} value={s.value} onChange={(e) => s.onChange(e.currentTarget.value)}>
          <For each={s.options as { label: string; value: string }[]}>{(o) => <option value={o.value}>{o.label}</option>}</For>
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
  // As Analysis' stand-in for the menu (analysis.probes.test-utils.tsx): the page hands new option objects
  // for the same layers and settings at every change, and a row is kept by its option's id, a layer's
  // settings by their place.
  return (
    <div data-probe="MapDisplayOptions" data-props={json(rest)}>
      <For each={own.layers as Props[]} keyed={(l) => l.id}>
        {(l) => (
          <div data-probe-layer={l().id} data-props={json(l(), ['subSettings'])}>
            <button type="button" onClick={() => l().onChange(!l().checked)}>{`layer ${l().id}`}</button>
            <For each={(l().subSettings ?? []) as Props[]} keyed={false}>
              {(s) => <span data-props={json(s(), ['options'])}>{sub(l(), s())}</span>}
            </For>
          </div>
        )}
      </For>
      <For each={(own.settings ?? []) as Props[]} keyed={(s) => s.id}>
        {(s) => (
          <button type="button" data-probe-setting={s().id} data-props={json(s())} onClick={() => s().onChange(!s().checked)}>
            {`setting ${s().id}`}
          </button>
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

/** A layer: its props written down, and the buttons that call back what a right-click or a click would. */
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

export const MarkerLayer = layer('MarkerLayer', (p) => (p.onClick ? [[`click ${p.id}`, () => p.onClick(p.points?.[0])]] : []));
export const CircleLayer = layer('CircleLayer', (p) =>
  p.onContextMenu && p.points?.length ? [[`right-click ${p.id}`, () => p.onContextMenu(p.points[0])]] : [],
);
export const ArcLayer = layer('ArcLayer');
export const BatchedArcLayer = layer('BatchedArcLayer');
export const BatchedCircleLayer = layer('BatchedCircleLayer', (p) =>
  p.onContextMenu
    ? (p.groups as Props[]).slice(0, 2).map((g, i): [string, () => void] => [`right-click ${p.id} group ${i + 1}`, () => p.onContextMenu(g.points[0], g.id)])
    : [],
);
export const BatchedMarkerLayer = layer('BatchedMarkerLayer', (p) =>
  p.onClick ? (p.markers as Props[]).slice(0, 3).map((m, i): [string, () => void] => [`click ${p.id} #${i + 1}`, () => p.onClick(m)]) : [],
);
export const VoronoiLayer = layer('VoronoiLayer', (p) =>
  p.onCellContextMenu ? [[`right-click ${p.id} cell 1`, () => p.onCellContextMenu(0, MAP_CLICK)]] : [],
);
export const PlayerVoronoiLayer = layer('PlayerVoronoiLayer', (p) =>
  p.onCellContextMenu && p.players?.length ? [[`right-click ${p.id} cell 1`, () => p.onCellContextMenu(p.players[0].id, 0, MAP_CLICK)]] : [],
);
export const ContourLayer = layer('ContourLayer');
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
      <button type="button" onClick={() => props.onCancelPick()}>
        target: cancel the pick
      </button>
      <For each={['point', 'line', 'circle']}>{(m) => <button type="button" onClick={() => props.onTargetModeChange(m)}>{`target: ${m}`}</button>}</For>
      <button type="button" onClick={() => props.onCircleRadiusChange(250)}>
        target: radius 250
      </button>
    </div>
  );
}

export function DataSourcePicker(props: Props) {
  seen.DataSourcePicker = props;
  return (
    <div data-probe="DataSourcePicker" data-props={json(props)} data-fns={fns(props)}>
      <For each={Object.keys(DATASETS)}>
        {(name) => (
          <button
            type="button"
            onClick={() =>
              props.onDataLoaded(
                DATASETS[name].map((p) => ({ ...p })),
                'csv',
                name,
              )
            }
          >
            {`picker: load ${name}`}
          </button>
        )}
      </For>
      <button
        type="button"
        onClick={() => {
          const r = props.userRequest;
          if (!r) return;
          props.onDataLoaded(userPoints(r.id), 'user', r.name, r.id);
          props.onUserRequestConsumed?.();
        }}
      >
        picker: load the requested player
      </button>
    </div>
  );
}

export function PolygonFilter(props: Props) {
  seen.PolygonFilter = props;
  return <div data-probe="PolygonFilter" data-props={json(props, ['filter'])} />;
}

export function DatasetsPlayers(props: Props) {
  seen.DatasetsPlayers = props;
  return <div data-probe="DatasetsPlayers" data-props={json(props, ['roster', 'polygonFilter'])} />;
}

export function TeamManagementModal(props: Props) {
  seen.TeamManagementModal = props;
  return (
    <div data-probe="TeamManagementModal" data-props={json(props, ['roster'])}>
      <button type="button" onClick={() => props.onClose()}>
        teams: close
      </button>
    </div>
  );
}
