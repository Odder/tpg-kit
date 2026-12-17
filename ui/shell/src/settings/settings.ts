// The user's settings, module-level (D47): its key, its stored format, its migrations and its
// reactivity. The stored settings are read by startSettings(), which the site install runs, so until
// then settings() is the defaults; the four distance functions and getSmallDistanceUnit are
// @tpg-kit/base's formatters, called with the unit to show and the precision (distanceFormat, D45); the
// geocoder's ready flag and the land check's version are Readables, read through fromReadable;
// MapTheme is @tpg-kit/map's type (D46) and the default theme's colours are the tokens' (D47).
import {
  convertDistance as convertDistanceIn,
  formatDistance as formatDistanceIn,
  getDistanceUnitLabel as getDistanceUnitLabelIn,
  getSmallDistanceUnit as getSmallDistanceUnitIn,
  isDistanceUnit,
  kmFromDisplay as kmFromDisplayIn,
  pickDistanceUnit,
  type DistanceFormatOptions,
  type DistanceUnit,
  type PrecisionMode,
} from '@tpg-kit/base';
import { geocode, geocoderReady as geocoderReadyReadable, landAt, landVersion } from '@tpg-kit/geocoder';
import { DEFAULT_TPG_TEMPLATE } from '@tpg-kit/import';
import type { MapTheme } from '@tpg-kit/map';
import { cell, fromReadable } from '@tpg-kit/solid';
import { DEFAULT_THEME, THEMES } from '@tpg-kit/tokens';
import { type Accessor, createMemo, createRoot, createSignal, onSettled } from 'solid-js';

// The geocoder's and the land check's Readables as accessors, made once here (outside any owner, so
// they live as long as the page).
const geocoderReady = fromReadable(geocoderReadyReadable);
const landTick = fromReadable(landVersion);
const theme = THEMES[DEFAULT_THEME];

// Types
export type { DistanceUnit, PrecisionMode };
export type DateFormat = 'local' | 'us' | 'eu' | 'relative';
export type ComputeBackend = 'wasm' | 'gpu' | 'delusional';
export type GeocodingSource = 'delusional' | 'openstreetmap';
export type PlayerSource = 'local' | 'tracker';

export type { MapTheme };

export const defaultMapTheme: MapTheme = {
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

export interface Settings {
  /** The unit the user picked. Absent until they pick one: distanceUnit() says what to show. */
  pickedUnit?: DistanceUnit;
  dateFormat: DateFormat;
  precisionMode: PrecisionMode;
  landOnlyDerived: boolean; // Only show midpoints/reflections on land
  tpgCopyTemplate: string; // Template for "Copy TPG string" in context menu
  computeBackend: ComputeBackend;
  geocodingSource: GeocodingSource;
  playerSource: PlayerSource; // Where player search data comes from
  autoUpdateTracker: boolean; // Silently re-import a stale tracker dataset once a day
  mapTheme: MapTheme;
}

const STORAGE_KEY = 'tpg_settings';
// One-time forced switch off the Delusional compute backend while it's broken.
// Runs once per browser. Anyone re-selecting Delusional afterwards keeps it.
// Bump this key's suffix to re-trigger the forced switch for everyone.
const FORCE_WASM_KEY = 'tpg_force_wasm_off_delusional';

// ─── Unit conversion ────────────────────────────────────────
// Everything is stored and computed in kilometres internally; units only
// affect how distances are displayed and how distance *inputs* are read back.
// The units and their formatting are @tpg-kit/base's (distance-format.ts).

// Round-number presets, expressed in the *display* unit. Smoots are tiny
// (~588 per km), so they get their own large values — otherwise a "100 smoot"
// contour interval would try to draw tens of thousands of rings.
const PRESET_NUMBERS: Record<DistanceUnit, { interval: number[]; ring: number[] }> = {
  km: { interval: [100, 200, 500, 1000, 2000], ring: [500, 1000, 2000, 3000, 5000, 7500, 10000] },
  miles: { interval: [100, 200, 500, 1000, 2000], ring: [500, 1000, 2000, 3000, 5000, 7500, 10000] },
  smoots: { interval: [50000, 100000, 250000, 500000, 1000000], ring: [250000, 500000, 1000000, 2000000, 3000000, 5000000, 6000000] },
};

// Default settings
const defaultSettings: Settings = {
  dateFormat: 'relative',
  precisionMode: 'smart',
  landOnlyDerived: false,
  tpgCopyTemplate: DEFAULT_TPG_TEMPLATE,
  computeBackend: 'wasm' as ComputeBackend,
  geocodingSource: 'openstreetmap' as GeocodingSource,
  playerSource: 'tracker' as PlayerSource,
  autoUpdateTracker: true,
  mapTheme: { ...defaultMapTheme },
};

// Load settings from localStorage
function loadSettings(): Settings {
  try {
    const stored = localStorage.getItem(STORAGE_KEY);
    if (stored) {
      const parsed = JSON.parse(stored);
      // Migrate a retired playerSource (and any unknown value) → tracker.
      if (parsed.playerSource !== 'local' && parsed.playerSource !== 'tracker') {
        parsed.playerSource = 'tracker';
      }
      // 'natural-earth' (and anything unknown) is now OpenStreetMap.
      if (parsed.geocodingSource !== 'delusional') parsed.geocodingSource = 'openstreetmap';
      // The unit used to be `distanceUnit`, which was saved as km with any other setting. So a saved
      // km may be nobody's choice, and only miles and smoots carry over as a pick.
      if (parsed.distanceUnit !== 'km') parsed.pickedUnit ??= parsed.distanceUnit;
      delete parsed.distanceUnit;
      if (!isDistanceUnit(parsed.pickedUnit)) delete parsed.pickedUnit;
      // Forced one-time switch off the (currently broken) Delusional backend.
      // Only fires the first time per browser; once done, a manual re-select of
      // Delusional sticks because the flag stays set.
      let migrated = false;
      if (!localStorage.getItem(FORCE_WASM_KEY)) {
        if (parsed.computeBackend === 'delusional') {
          parsed.computeBackend = 'wasm';
          migrated = true;
        }
        localStorage.setItem(FORCE_WASM_KEY, '1');
      }
      const result = {
        ...defaultSettings,
        ...parsed,
        mapTheme: { ...defaultMapTheme, ...(parsed.mapTheme ?? {}) },
      };
      // Persist immediately so the switch survives a reload even if the user
      // never opens Settings (otherwise the flag would block re-migration and
      // the stale `delusional` value would come back).
      if (migrated) saveSettings(result);
      return result;
    }
  } catch {}
  return defaultSettings;
}

// Save settings to localStorage
function saveSettings(settings: Settings): void {
  try {
    localStorage.setItem(STORAGE_KEY, JSON.stringify(settings));
  } catch {}
}

// Create reactive settings store (the defaults until the site install loads the stored ones). Kept
// twice, as the shell's other stores are (cell): the signal for what renders from the settings, and
// the plain value for what asks from where Solid tracks nothing (settingsNow, below).
const [settings, writeSettings, settingsNow] = cell<Settings>(defaultSettings);

/**
 * Load the stored settings, running the migrations (the site install, once, with no owner). The
 * settings' signal shows them at the next flush, which startStores makes once every store has started.
 */
export function startSettings(): void {
  writeSettings(loadSettings());
}

/**
 * Update settings with persistence. A function gets the settings with every write so far, where
 * settings() shows a write only at the next flush.
 */
export function setSettings(update: Partial<Settings> | ((now: Settings) => Partial<Settings>)): void {
  const prev = settingsNow();
  const newSettings = { ...prev, ...(typeof update === 'function' ? update(prev) : update) };
  saveSettings(newSettings);
  writeSettings(newSettings);
}

// Export settings signal
export { settings };

// ─── The unit on the page ───────────────────────────────────
// Which unit: the one the user picked, else the one of the TPG on the page (useTpgUnit), else km.
// Everything that shows a distance on the site asks distanceUnit() or one of the functions over it,
// the maps and the widgets too (services.ts), so a page says what its TPG uses once and no
// component under it has to know.

/** The units of the TPGs on the page, the latest last: a page that's leaving may overlap the next. */
const [tpgUnits, setTpgUnits] = createSignal<readonly Accessor<DistanceUnit | undefined>[]>([]);

/**
 * This page is about one TPG: while it's mounted, distances show in that TPG's unit for everyone
 * who hasn't picked their own. Call it at a component's setup, once the TPG has loaded.
 */
export function useTpgUnit(unit: Accessor<DistanceUnit | undefined>): void {
  onSettled(() => {
    setTpgUnits((all) => [...all, unit]);
    return () => {
      setTpgUnits((all) => all.filter((u) => u !== unit));
    };
  });
}

/**
 * The unit to show distances in: the user's, else the page's TPG's, else km. Reactive, and a memo, so
 * a page that comes or goes without changing the unit changes nothing that shows a distance.
 */
export const distanceUnit: Accessor<DistanceUnit> = createRoot(() => createMemo(() => pickDistanceUnit(settings().pickedUnit, tpgUnits().at(-1)?.())));

/** The unit to show distances in and the user's precision, as @tpg-kit/base's formatters take them. Reactive. */
export function distanceFormat(): DistanceFormatOptions {
  return { unit: distanceUnit(), precision: settings().precisionMode };
}

// The two settings the platform's slots ask (platform.ts), as they are now and read plainly: current
// as soon as they're set, and no signal is read. The kernels and the geocoder ask on every call, from
// wherever they were called: an effect's second half or a promise, where a signal's accessor would be
// a read nothing tracks (Solid warns of one). What renders from the settings reads the getters below.
export const computeBackendNow = () => settingsNow().computeBackend;
export const geocodingSourceNow = () => settingsNow().geocodingSource;

// Convenience getters
export const dateFormat = () => settings().dateFormat;
export const precisionMode = () => settings().precisionMode;
export const landOnlyDerived = () => settings().landOnlyDerived;
export const computeBackend = () => settings().computeBackend;
export const geocodingSource = () => settings().geocodingSource;
export const playerSource = () => settings().playerSource;
export const autoUpdateTracker = () => settings().autoUpdateTracker;
export const mapTheme = () => settings().mapTheme;

export function setMapTheme(update: Partial<MapTheme>): void {
  setSettings((now) => ({ mapTheme: { ...now.mapTheme, ...update } }));
}

export function resetMapTheme(): void {
  setSettings({ mapTheme: { ...defaultMapTheme } });
}

/**
 * Format distance for display based on current settings
 * @param km - Distance in kilometers
 * @param options - `decimals`: exactly this many, in place of the user's precision
 */
export function formatDistance(km: number, options?: Pick<DistanceFormatOptions, 'decimals'>): string {
  return formatDistanceIn(km, { ...distanceFormat(), ...options });
}

/**
 * Get raw distance value in current unit
 * @param km - Distance in kilometers
 */
export function convertDistance(km: number): number {
  return convertDistanceIn(km, distanceFormat());
}

/** A distance as the number in a field, in the current unit, to three decimals. kmFromDisplay reads it back. */
export function displayFromKm(km: number): number {
  return Math.round(convertDistance(km) * 1000) / 1000;
}

/**
 * Inverse of convertDistance: read a value typed by the user (in the current
 * display unit) back into kilometres for internal storage / geometry.
 */
export function kmFromDisplay(value: number): number {
  return kmFromDisplayIn(value, distanceFormat());
}

/**
 * Get the current distance unit label
 */
export function getDistanceUnitLabel(): string {
  return getDistanceUnitLabelIn(distanceFormat());
}

/** The sub-unit for short distances (m, ft, …): its label and how many make a kilometre. */
export function getSmallDistanceUnit(): { label: string; perKm: number } {
  return getSmallDistanceUnitIn(distanceFormat());
}

// ─── Date formatting ────────────────────────────────────────
// Dates arrive as raw "M/D/YYYY" strings (e.g. "6/11/2026"). We let the user
// pick how they're shown — the same digits read differently to American vs.
// European eyes, and some people just want "in 3 days".

/** Parse a raw date label into a midnight-local timestamp, or null if unreadable. */
function parseDateValue(s: string): number | null {
  const trimmed = s.trim();
  if (!trimmed) return null;
  // Source format is M/D/YYYY. Parse explicitly so it never depends on locale.
  const mdy = trimmed.match(/^(\d{1,2})\/(\d{1,2})\/(\d{4})$/);
  if (mdy) {
    const t = new Date(Number(mdy[3]), Number(mdy[1]) - 1, Number(mdy[2])).getTime();
    return Number.isFinite(t) ? t : null;
  }
  const t = Date.parse(trimmed);
  return Number.isFinite(t) ? t : null;
}

/** Local midnight for a timestamp — lets us compare whole calendar days. */
function startOfDay(t: number): number {
  const d = new Date(t);
  d.setHours(0, 0, 0, 0);
  return d.getTime();
}

/**
 * "in 5 hours", "tomorrow", "2 weeks ago". When `precise` is true the moment is
 * a real instant (e.g. a known kick-off time) so we can talk in hours/minutes;
 * otherwise it's a bare calendar date and we round to whole days.
 */
function relativeDate(t: number, precise: boolean): string {
  const rtf = new Intl.RelativeTimeFormat(undefined, { numeric: 'auto' });
  const min = 60_000,
    hour = 60 * min,
    day = 24 * hour;
  if (precise) {
    const diff = t - Date.now();
    const abs = Math.abs(diff);
    if (abs < hour) return rtf.format(Math.round(diff / min), 'minute');
    if (abs < day) return rtf.format(Math.round(diff / hour), 'hour');
    if (abs < 7 * day) return rtf.format(Math.round(diff / day), 'day');
    if (abs < 30 * day) return rtf.format(Math.round(diff / day / 7), 'week');
    if (abs < 365 * day) return rtf.format(Math.round(diff / day / 30), 'month');
    return rtf.format(Math.round(diff / day / 365), 'year');
  }
  const days = Math.round((startOfDay(t) - startOfDay(Date.now())) / day);
  const abs = Math.abs(days);
  if (abs < 7) return rtf.format(days, 'day');
  if (abs < 30) return rtf.format(Math.round(days / 7), 'week');
  if (abs < 365) return rtf.format(Math.round(days / 30), 'month');
  return rtf.format(Math.round(days / 365), 'year');
}

/**
 * Format a raw date label for display based on the user's chosen format.
 *
 * Pass `atMs` when you know the exact instant the date refers to (e.g. a match
 * kick-off time) — relative mode then reports hours/minutes, not just days.
 * Unparseable or empty input is returned untouched so callers' own "TBD"
 * fallbacks (e.g. `formatDate(d) || 'Date TBD'`) keep working.
 */
export function formatDate(s: string, atMs?: number): string {
  const t = parseDateValue(s);
  if (t === null) return s.trim();
  const fmt = settings().dateFormat;
  if (fmt === 'relative') return relativeDate(atMs ?? t, atMs !== undefined);
  const d = new Date(t);
  if (fmt === 'local') return d.toLocaleDateString();
  const dd = String(d.getDate()).padStart(2, '0');
  const mm = String(d.getMonth() + 1).padStart(2, '0');
  const yyyy = d.getFullYear();
  return fmt === 'eu' ? `${dd}/${mm}/${yyyy}` : `${mm}/${dd}/${yyyy}`;
}

/** Round-number contour-interval presets for the current unit. */
export function intervalPresets(): { display: number; km: number }[] {
  return PRESET_NUMBERS[distanceUnit()].interval.map((n) => ({ display: n, km: kmFromDisplay(n) }));
}

/** Round-number distance-ring presets for the current unit. */
export function ringPresets(): { display: number; km: number }[] {
  return PRESET_NUMBERS[distanceUnit()].ring.map((n) => ({ display: n, km: kmFromDisplay(n) }));
}

/**
 * Is a point on land? With OpenStreetMap: inside the coastline (within 10 m;
 * lakes and rivers count as land, lib/geo/land.ts), loading the coastline
 * where it's needed. With Delusional: inside a country.
 * True while that isn't known yet (fail-open). Reactive: a memo that calls it
 * re-runs once the data arrives.
 */
export function isPointOnLand(lat: number, lng: number): boolean {
  if (settings().geocodingSource === 'delusional') {
    return geocoderReady() ? geocode(lat, lng) !== null : true;
  }
  landTick(); // read the land check's version: re-run when the coastline arrives
  return landAt(lat, lng) ?? true;
}

/**
 * Normalize longitude to [-180, 180] range
 */
function normalizeLng(lng: number): number {
  while (lng > 180) lng -= 360;
  while (lng < -180) lng += 360;
  return lng;
}

/**
 * Filter an array of coordinates to only include points on land
 */
export function filterLandOnly<T extends { lat: number; lng: number }>(points: T[]): T[] {
  if (!settings().landOnlyDerived) {
    return points;
  }
  return points.filter((p) => isPointOnLand(p.lat, normalizeLng(p.lng)));
}
