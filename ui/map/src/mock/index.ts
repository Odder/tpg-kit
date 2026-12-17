// @tpg-kit/map/mock: a whole MapSettings for the gallery and the tests (D46). The values are the
// settings' defaults (km, smart precision, the default map theme, the default "Copy TPG string"
// template); the distance functions are @tpg-kit/geo's with the mock's unit and precision, as the
// shell's are. Nothing
// here is read from the page: storage is an in-memory map unless a test passes its own.
//
// And createLayerPlace, the stand-in for the one `.` exports, for a test that replaces the whole package.
import { convertDistance, type DistanceUnit, formatDistance, getDistanceUnitLabel, kmFromDisplay, type PrecisionMode } from '@tpg-kit/geo';
import { DEFAULT_TPG_TEMPLATE } from '@tpg-kit/import';
import { DEFAULT_THEME, THEMES } from '@tpg-kit/tokens';
import type * as maplibregl from 'maplibre-gl';
import { createSignal, flush } from 'solid-js';
import type { LayerPlace } from '../place';
import type { MapSettings, MapStorage, MapTheme } from '../settings';

const theme = THEMES[DEFAULT_THEME];

/** The settings' default map theme; its theme colours read the tokens. */
export const DEFAULT_MAP_THEME: MapTheme = {
  targetColor: theme['accent-red'],
  colorA: theme['accent-blue'],
  colorADerived: '#22d3ee',
  colorB: theme['accent-purple'],
  colorBDerived: '#ec4899',
  colorABDerived: theme['accent-green'],
  pointSize: 5,
  targetSize: 10,
  highlightSize: 10,
  pointBorders: true,
  targetBorders: true,
  highlightBorders: true,
};

export interface MockMapSettingsOptions {
  /** The distance unit. Default 'km'. */
  unit?: DistanceUnit;
  /** The precision. Default 'smart'. */
  precision?: PrecisionMode;
  /** Overrides on the default map theme. */
  mapTheme?: Partial<MapTheme>;
  /** The "Copy TPG string" template. Default @tpg-kit/import's DEFAULT_TPG_TEMPLATE. */
  tpgCopyTemplate?: string;
  /** Where <Map> remembers things: a storage of the test's (localStorage), or an in-memory one seeded with these. */
  storage?: MapStorage | Record<string, string>;
  /** Called with each map <Map> makes, after the mock records it. */
  onMapCreated?(map: maplibregl.Map): void;
}

/**
 * The controls a test or the gallery changes the settings with. Each change is there when its call
 * returns: the control flushes Solid, so a read straight after it sees the new value and the effects
 * have run (a signal alone would show the write at the next flush).
 */
export interface MockMapSettingsControl {
  setUnit(unit: DistanceUnit): void;
  setPrecision(precision: PrecisionMode): void;
  setMapTheme(update: Partial<MapTheme>): void;
  setTpgCopyTemplate(template: string): void;
  /** What the in-memory storage holds (empty when a storage of the test's was passed). */
  storage(): Record<string, string>;
  /** The maps <Map> made, in order. */
  maps(): maplibregl.Map[];
}

function memoryStorage(seed: Record<string, string>): MapStorage & { entries(): Record<string, string> } {
  const data = new Map(Object.entries(seed));
  return {
    getItem: (key) => data.get(key) ?? null,
    setItem: (key, value) => void data.set(key, String(value)),
    removeItem: (key) => void data.delete(key),
    entries: () => Object.fromEntries(data),
  };
}

const isStorage = (s: MockMapSettingsOptions['storage']): s is MapStorage =>
  !!s && typeof (s as MapStorage).getItem === 'function' && typeof (s as MapStorage).setItem === 'function';

/** A MapSettings over signals, and its controls. */
export function createMockMapSettings(options: MockMapSettingsOptions = {}): { settings: MapSettings; control: MockMapSettingsControl } {
  const [unit, setUnit] = createSignal<DistanceUnit>(options.unit ?? 'km');
  const [precision, setPrecision] = createSignal<PrecisionMode>(options.precision ?? 'smart');
  const [mapTheme, setMapTheme] = createSignal<MapTheme>({ ...DEFAULT_MAP_THEME, ...options.mapTheme });
  const [template, setTemplate] = createSignal(options.tpgCopyTemplate ?? DEFAULT_TPG_TEMPLATE);
  const memory = isStorage(options.storage) ? null : memoryStorage(options.storage ?? {});
  const storage: MapStorage = isStorage(options.storage) ? options.storage : (memory as MapStorage);
  const maps: maplibregl.Map[] = [];
  const format = () => ({ unit: unit(), precision: precision() });
  /** A control: the write, then Solid flushed (see MockMapSettingsControl). */
  const now =
    <T>(write: (value: T) => unknown) =>
    (value: T) => {
      write(value);
      flush();
    };

  const settings: MapSettings = {
    settings: () => ({ tpgCopyTemplate: template() }),
    mapTheme,
    formatDistance: (km, options) => formatDistance(km, { ...format(), ...options }),
    convertDistance: (km) => convertDistance(km, format()),
    kmFromDisplay: (value) => kmFromDisplay(value, format()),
    getDistanceUnitLabel: () => getDistanceUnitLabel(format()),
    storage,
    onMapCreated: (map) => {
      maps.push(map);
      options.onMapCreated?.(map);
    },
  };
  return {
    settings,
    control: {
      setUnit: now(setUnit),
      setPrecision: now(setPrecision),
      setMapTheme: now((update) => setMapTheme((t) => ({ ...t, ...update }))),
      setTpgCopyTemplate: now(setTemplate),
      storage: () => memory?.entries() ?? {},
      maps: () => [...maps],
    },
  };
}

/**
 * `createLayerPlace` for a test that puts stand-ins in @tpg-kit/map's place: a tool's own layer
 * component imports it from there, so the stand-in module exports this one under the same name
 * (`export { createLayerPlace } from '@tpg-kit/map/mock'`). The same shape, and no placing: `add`
 * calls `m.addLayer(layer)`, or `m.addLayer(layer, stayUnder)` when it's given a layer to stay
 * under, and asks the map nothing else, so a stand-in map needs no more than it did. A test of
 * the stacking itself uses the real one.
 */
export function createLayerPlace(): LayerPlace {
  return {
    mark: document.createTextNode(''),
    add: (m, layer, stayUnder) => void (stayUnder === undefined ? m.addLayer(layer) : m.addLayer(layer, stayUnder)),
  };
}
