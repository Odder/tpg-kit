// What stands in for the classic Midpoint pages' map and widgets in their golden cases. Each
// probe writes the props the page hands it into the DOM (as JSON, functions left out, long lists and
// GeoJSON as a count and a digest, fractions to 6 decimals) and renders its children; the props it
// got last stay in `live` under the probe's name and id (or storage key), so a case can answer for it
// as a person would: type a target, pick a dataset, click the map, choose a menu entry, apply a link.
//
// - The map (@tpg-kit/map's Map, InfoPopup, MapDisplayOptions, LayerIcons and the layers the pages
//   draw): with goldens of their own in ui/map. Here what matters is what each page asks of them.
//   getKmlLayerOption and getPolygonFilterLayerOption stay the real ones, so the Layers panel's own
//   entries are compared too.
// - The widgets the pages open (TargetCard, DataSourcePicker, PolygonFilter, DatasetsTeams,
//   ImportModal, AddPointModal, VoronoiWarningModal, BackendSuggestionModal, CoordinateInput,
//   SimulatorCard): @tpg-kit/widgets', with goldens of their own in ui/widgets. The pages hand
//   PolygonFilter and DatasetsTeams the page's stores (`filter`, `roster`, `polygonFilter`), which
//   the recording's widgets imported themselves: those props are kept out of the JSON and noted in
//   `received`, and the equivalence test checks they are the stores' modules.
// midpoint.equivalence.test.tsx puts these in for @tpg-kit/map's and @tpg-kit/widgets' names.
import { createHash } from 'node:crypto';
import type { JSX } from '@solidjs/web';
import { omit, onCleanup } from 'solid-js';

const LONG = 40;

/** Values as JSON can hold them: no functions, fractions to 6 decimals, sets sorted, maps as entries, DOM nodes as their HTML. */
function plain(_key: string, value: unknown): unknown {
  if (typeof value === 'function') return undefined;
  if (typeof value === 'number') return Number.isInteger(value) || !Number.isFinite(value) ? value : Number(value.toFixed(6));
  if (value instanceof Set) return { set: [...value].map(String).sort() };
  if (value instanceof Map) return { map: [...value.entries()] };
  if (typeof Node !== 'undefined' && value instanceof Node) return `node ${(value as Element).outerHTML ?? value.textContent}`;
  return value;
}
const digest = (v: unknown): string => createHash('sha256').update(JSON.stringify(v, plain)).digest('hex').slice(0, 16);

/** plain, with GeoJSON and long lists written as a count and a digest of what they hold. */
function replacer(this: unknown, key: string, value: unknown): unknown {
  if (value && typeof value === 'object') {
    const o = value as { type?: unknown; features?: unknown[] };
    if (o.type === 'FeatureCollection' && Array.isArray(o.features)) return `geojson ${o.features.length} features ${digest(o)}`;
    if (Array.isArray(value) && value.length > LONG) return `${value.length} items ${digest(value)}`;
  }
  return plain(key, value);
}
/** Props as the probes write them. */
export const json = (v: unknown): string => JSON.stringify(v, replacer) ?? 'undefined';

/** The props each mounted probe got, by `Name` or `Name:id`. */
export const live = new Map<string, Record<string, unknown>>();
/** What the page passed that the recording's widgets imported themselves: `Name:key prop` → the value. */
export const received = new Map<string, unknown>();

/** The live props of a probe, or a failure naming it. */
export function the(key: string): Record<string, unknown> {
  const p = live.get(key);
  if (!p) throw new Error(`no ${key} on the page (mounted: ${[...live.keys()].join(', ')})`);
  return p;
}
/** Call a probe's handler prop. */
export function call(key: string, prop: string, ...args: unknown[]): unknown {
  const fn = the(key)[prop];
  if (typeof fn !== 'function') throw new Error(`${key} has no ${prop}`);
  return fn(...args);
}

interface Options {
  /** The prop that names the instance (`id`, `storageKey`). */
  by?: string;
  /** Props kept out of the JSON (the page passes them, the recording's widget imported them): noted in `received`. */
  omit?: string[];
  /** Props that are accessors, written as their value. */
  accessors?: string[];
  /** Props written as what this makes of them. */
  read?: Record<string, (v: unknown) => unknown>;
}

function probe(name: string, o: Options = {}) {
  // biome-ignore lint/suspicious/noExplicitAny: the pages' props, taken as they are.
  return (props: any): JSX.Element => {
    const own = props;
    const rest = omit(props, 'children', ...(o.omit ?? []));
    const key = o.by && props[o.by] !== undefined ? `${name}:${props[o.by]}` : name;
    live.set(key, props);
    for (const p of o.omit ?? []) if (p in props) received.set(`${key} ${p}`, props[p]);
    onCleanup(() => {
      if (live.get(key) === props) live.delete(key);
    });
    const data = () => {
      const out: Record<string, unknown> = {};
      for (const k of Object.keys(rest).sort()) {
        const v = (rest as Record<string, unknown>)[k];
        if (o.read?.[k]) out[k] = o.read[k](v);
        else if (o.accessors?.includes(k) && typeof v === 'function') out[k] = (v as () => unknown)();
        else out[k] = v;
      }
      return json(out);
    };
    return (
      <div data-probe={key} data-props={data()}>
        {own.children as JSX.Element}
      </div>
    );
  };
}

// ─── The map ───

/** The Layers panel's entries: their own fields, sub-settings' labels and values; onChange handlers live. */
const layerOptions = (v: unknown) =>
  Array.isArray(v)
    ? v.map((l) => {
        const { onChange, subSettings, ...fields } = l as Record<string, unknown>;
        return { ...fields, subSettings: Array.isArray(subSettings) ? subSettings.map((s) => json(s)) : subSettings };
      })
    : v;

const MapProbe = probe('Map');
export { MapProbe as Map };
export const InfoPopup = probe('InfoPopup');
export const MapDisplayOptions = probe('MapDisplayOptions', { read: { layers: layerOptions } });
/** The icons the pages pass, as names. */
export const LayerIcons = new Proxy({} as Record<string, string>, { get: (_, k) => `icon:${String(k)}` });
export const MarkerLayer = probe('MarkerLayer', { by: 'id' });
export const CircleLayer = probe('CircleLayer', { by: 'id' });
export const ArcLayer = probe('ArcLayer', { by: 'id' });
export const BatchedArcLayer = probe('BatchedArcLayer', { by: 'id' });
export const BatchedCircleLayer = probe('BatchedCircleLayer', { by: 'id' });
export const BatchedMarkerLayer = probe('BatchedMarkerLayer', { by: 'id' });
export const ClusteredMarkerLayer = probe('ClusteredMarkerLayer', { by: 'id' });
export const VoronoiLayer = probe('VoronoiLayer', { by: 'id' });
export const PlayerVoronoiLayer = probe('PlayerVoronoiLayer', { by: 'id' });
export const ContourLayer = probe('ContourLayer', { by: 'id' });
export const HeatmapLayer = probe('HeatmapLayer', { by: 'id' });
export const KmlOverlayLayer = probe('KmlOverlayLayer', { by: 'id' });

/** The map's names, as @tpg-kit/map exports them. */
export const mapProbes = {
  Map: MapProbe,
  InfoPopup,
  MapDisplayOptions,
  LayerIcons,
  MarkerLayer,
  CircleLayer,
  ArcLayer,
  BatchedArcLayer,
  BatchedCircleLayer,
  BatchedMarkerLayer,
  ClusteredMarkerLayer,
  VoronoiLayer,
  PlayerVoronoiLayer,
  ContourLayer,
  HeatmapLayer,
  KmlOverlayLayer,
};

// ─── The widgets ───

export const TargetCard = probe('TargetCard', { by: 'storageKey', accessors: ['value', 'provenance'] });
export const DataSourcePicker = probe('DataSourcePicker', { by: 'storageKey' });
export const PolygonFilter = probe('PolygonFilter', { by: 'storageKey', omit: ['filter'], accessors: ['totalPoints', 'filteredPoints'] });
export const DatasetsTeams = probe('DatasetsTeams', { by: 'storageKey', omit: ['roster', 'polygonFilter'] });
export const ImportModal = probe('ImportModal');
export const AddPointModal = probe('AddPointModal');
export const VoronoiWarningModal = probe('VoronoiWarningModal', {
  read: { gate: (g) => ({ warningOpen: (g as { warningOpen(): boolean }).warningOpen(), pointCount: (g as { pointCount(): number }).pointCount() }) },
});
export const BackendSuggestionModal = probe('BackendSuggestionModal');
export const CoordinateInput = probe('CoordinateInput');
export const SimulatorCard = probe('SimulatorCard', {
  by: 'storageKey',
  accessors: [
    'simulationType',
    'isSimulating',
    'simulationProgress',
    'inputValue',
    'tpgResults',
    'coverageResults',
    'distanceResults',
    'gauntletResults',
    'totalLandSamples',
  ],
});

export const widgetProbes = {
  TargetCard,
  DataSourcePicker,
  PolygonFilter,
  DatasetsTeams,
  ImportModal,
  AddPointModal,
  VoronoiWarningModal,
  BackendSuggestionModal,
  CoordinateInput,
  SimulatorCard,
};
