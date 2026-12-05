// The equivalence cases of the map widgets. GamesMap (a round's spectator map: the target, the
// submissions in the medal and accent colours, arcs from the best to the target, and a pin's
// context menu saying whose it is), CommunityMap (a community CSV's points in the user's map
// theme) and MapPreviewModal (the same, full screen). maps.equivalence.test.tsx plays them; a case
// uses only props, DOM events, map events and the Kit.
//
// The services and the map settings: each case builds its own createMockServices(), with
// localStorage as its storage as the shell passes it, and a MapSettings from @tpg-kit/map/mock built
// as the shell builds it (`mapSettingsFor`): its map theme and its four distance functions ARE the
// services' (D46: the shell fills MapSettings from the same functions it gives Services.settings),
// and its storage is localStorage too. Both go to the Kit's Provide: the ServicesProvider and
// MapSettingsProvider.
//
// The map: MapLibre is ui/map's recording fake (the test resolves 'maplibre-gl' to
// ui/map/src/fake-maplibre.test-utils.ts). Every call the components make of it
// goes into the case's log as it happens (`map …` lines): the map made and its options, the controls,
// which sources and layers are added with what paint and data and in what order, the camera, the
// listeners, and what goes on unmount. A map is made once its basemap style has loaded (`basemap`
// answers <Map>'s fetch with a small synthetic style; not logged, as <Map> caches it for the page's
// life), and its layers are drawn once it fires `load`, which a step sends (`load`). A right-click is
// a `contextmenu` event with the pins' layer hit, or nothing, under it.
//
// Both sides' test files make the map components see a desktop before loading them (`setDesktop`:
// jsdom has an `ontouchstart` on window, which they read when their modules load), install the
// geocoder over @tpg-kit/geodata's files (the context menu labels the place) and freeze Date (only
// Date) at CLOCK. Timers stay real; only the context menu's outside-press delay (100 ms) is waited
// for.
//
// All synthetic (D24): the mock's cast, public landmarks, invented scores. No number shown through
// toLocaleString() reaches 1,000.
import type { JSX } from '@solidjs/web';
import { createSignal, onCleanup } from 'solid-js';
import type { MapSettings } from '@tpg-kit/map';
import type { createMockMapSettings as CreateMockMapSettings } from '@tpg-kit/map/mock';
import { type Hit, maps, mouse, resetTrace, trace } from '../../map/src/fake-maplibre.test-utils';
import { $, type Case, click, key, type Log } from './equiv.test-utils';
import type { createMockServices as CreateMockServices, MockServicesControl, MockServicesOptions } from './mock';
import type { MapTheme, Services } from './services';

/** The components the cases play on (the Kit). */
// biome-ignore lint/suspicious/noExplicitAny: the components are taken as they are.
type C = (props: any) => JSX.Element;
export interface Kit {
  GamesMap: C;
  CommunityMap: C;
  MapPreviewModal: C;
  createMockServices: typeof CreateMockServices;
  createMockMapSettings: typeof CreateMockMapSettings;
  /** Puts the services and the map settings where the side's components read them. */
  Provide: (props: { services: Services; mapSettings: MapSettings; children: JSX.Element }) => JSX.Element;
}

/** The mock's clock (MOCK_EPOCH, 2030-03-14T12:00:00Z): Date is frozen here while the cases run. */
export const CLOCK = Date.UTC(2030, 2, 14, 12, 0, 0);

/**
 * A desktop, as the map components test it when their modules load (`'ontouchstart' in window ||
 * navigator.maxTouchPoints > 0`). jsdom puts an `ontouchstart` on window; each side's test file
 * calls this before it imports the components.
 */
export function setDesktop(): void {
  delete (window as { ontouchstart?: unknown }).ontouchstart;
  Object.defineProperty(navigator, 'maxTouchPoints', { configurable: true, get: () => 0 });
}

/**
 * The MapSettings a case renders the map with, built as the shell builds it: @tpg-kit/map/mock's,
 * over localStorage, with the services' own map theme and distance functions (the same accessors).
 */
export function mapSettingsFor(k: Kit, s: Services): MapSettings {
  const { settings } = k.createMockMapSettings({ storage: localStorage });
  const { mapTheme, formatDistance, convertDistance, kmFromDisplay, getDistanceUnitLabel } = s.settings;
  return { ...settings, mapTheme, formatDistance, convertDistance, kmFromDisplay, getDistanceUnitLabel };
}

// ─── the map's side ───

/** <Map>'s basemap: its style fetch answered with a small synthetic style while the case is mounted. */
const STYLE = {
  version: 8,
  name: 'synthetic basemap',
  sources: { basemap: { type: 'vector', url: 'https://example.invalid/basemap/tiles.json' } },
  layers: [
    { id: 'background', type: 'background' },
    { id: 'water', type: 'fill', source: 'basemap' },
    { id: 'place_city_label', type: 'symbol', source: 'basemap' },
  ],
};
function basemap() {
  const original = globalThis.fetch;
  globalThis.fetch = (async () => ({ ok: true, status: 200, json: async () => JSON.parse(JSON.stringify(STYLE)) })) as unknown as typeof fetch;
  onCleanup(() => {
    globalThis.fetch = original;
  });
}

/**
 * A digit run of 12 or more (the arcs' great-circle points: 0.0140438233282793) in groups of six
 * (0.014043_823328_2793): still exact, and no fixture holds a number of 17 digits or more, which the
 * privacy sweep reads as an id (D24).
 */
export const groupDigits = (line: string) => line.replace(/\d{12,}/g, (run) => run.replace(/\d{6}(?=\d)/g, '$&_'));

/** Every call the components make of the fake MapLibre, into the case's log as it happens. */
function recordMap(log: Log) {
  resetTrace();
  const lines = trace;
  lines.push = (...entries: string[]) => {
    for (const e of entries) log(`map ${groupDigits(e)}`);
    return Array.prototype.push.apply(lines, entries);
  };
}

/** The last map <Map> made. */
const lastMap = () => {
  const m = maps[maps.length - 1];
  if (!m) throw new Error('no map made yet');
  return m;
};
const load = { name: 'the map loads', act: () => void lastMap().emit('load', {}, []) };
const rightClick = (name: string, x: number, y: number, hits: Hit[] = []) => ({ name, act: () => void lastMap().emit('contextmenu', mouse(x, y), hits) });
/** The context menu listens for a press outside only 100 ms after it opens. */
const settle = (ms: number) => new Promise<void>((r) => setTimeout(r, ms));
const wait = (ms: number, name = `wait ${ms} ms`) => ({ name, act: () => settle(ms) });
const escape = { name: 'Escape', act: () => void key(document.body, 'Escape') };

// ─── data: public landmarks ───

const ATOMIUM = { lat: 50.8949, lng: 4.3415 };
const BRANDENBURG_GATE = { lat: 52.5163, lng: 13.3777 };
const EIFFEL_TOWER = { lat: 48.8584, lng: 2.2945 };
const TOWER_BRIDGE = { lat: 51.5055, lng: -0.0754 };
const COLOSSEUM = { lat: 41.8902, lng: 12.4922 };
const COLOGNE_CATHEDRAL = { lat: 50.9413, lng: 6.9583 };
const RIJKSMUSEUM = { lat: 52.36, lng: 4.8852 };
const MONT_SAINT_MICHEL = { lat: 48.6361, lng: -1.5115 };
const SYDNEY_OPERA_HOUSE = { lat: -33.8568, lng: 151.2153 };
const TOKYO_TOWER = { lat: 35.6586, lng: 139.7454 };

/**
 * A scored round's field: the podium, two more places, and a pending submission, all within 1,000
 * km of the target (the context menu writes the distance to it with toLocaleString()).
 */
const FIELD = [
  { coord: BRANDENBURG_GATE, place: 1, name: 'player-a', points: 120, distanceKm: 651.3 },
  { coord: EIFFEL_TOWER, place: 2, name: 'player-b', points: 95, distanceKm: 264.2 },
  { coord: TOWER_BRIDGE, place: 3, name: 'player-c', points: 80, distanceKm: 321.9 },
  { coord: COLOGNE_CATHEDRAL, place: 4, name: 'player-d', points: 41.6, distanceKm: 940.4 },
  { coord: RIJKSMUSEUM, place: 5, name: 'player-e', points: 12, distanceKm: 999.4 },
  { coord: MONT_SAINT_MICHEL, place: 0, pending: true, name: 'player-f', distanceKm: 588.5 },
];
/** The fake projects lng/lat to x = lng * 2 + 400, y = 300 - lat * 2. */
const at = (c: { lat: number; lng: number }) => [c.lng * 2 + 400, 300 - c.lat * 2] as const;
/** The pins' layer hit at a pin: its group (`games-field-<colour>`) and its index there. */
const pin = (color: string, pointIndex: number): Hit[] => [
  { layer: 'games-field-batched-circle-layer', features: [{ properties: { groupId: `games-field-${color}`, pointIndex } }] },
];
const GOLD = '#fcd34d';
const BLUE = '#3b82f6';
const ORANGE = '#f97316';

const POINTS = [
  { lat: EIFFEL_TOWER.lat, lng: EIFFEL_TOWER.lng, description: 'Eiffel Tower' },
  { lat: COLOSSEUM.lat, lng: COLOSSEUM.lng, description: 'Colosseum' },
  { lat: TOKYO_TOWER.lat, lng: TOKYO_TOWER.lng, description: 'Tokyo Tower' },
  { lat: SYDNEY_OPERA_HOUSE.lat, lng: SYDNEY_OPERA_HOUSE.lng, description: 'Sydney Opera House' },
];

export function cases(k: Kit): Case[] {
  const out: Case[] = [];
  const add = (c: Case) => out.push(c);
  type Control = MockServicesControl;
  /** A case over fresh mock services and the map settings built from them, recording the map. */
  const onMap =
    (view: (log: Log) => JSX.Element, options: MockServicesOptions = {}, setup?: (c: Control, s: Services) => void) =>
    (log: Log) => {
      const made = k.createMockServices(options);
      const services = { ...made.services, storage: localStorage };
      setup?.(made.control, services);
      const mapSettings = mapSettingsFor(k, services);
      recordMap(log);
      basemap();
      return (
        <k.Provide services={services} mapSettings={mapSettings}>
          {view(log)}
        </k.Provide>
      );
    };

  // ─── GamesMap ───

  add({ id: 'GamesMap: no target and no field', view: onMap(() => <k.GamesMap target={null} />), steps: [load] });
  add({ id: 'GamesMap: the target only, before any submission', view: onMap(() => <k.GamesMap target={ATOMIUM} field={[]} />), steps: [load] });
  add({
    id: 'GamesMap: a scored field, the podium in the medal colours, a pending submission in orange',
    view: onMap(() => <k.GamesMap target={ATOMIUM} field={FIELD} />),
    steps: [load],
  });
  add({
    id: 'GamesMap: the field before the map loads, then after',
    view: onMap(() => <k.GamesMap target={ATOMIUM} field={FIELD.slice(0, 2)} />),
    steps: [wait(30, 'nothing drawn yet'), load],
  });
  add({
    id: 'GamesMap: a field without a target (no arcs, the bounds from the field)',
    view: onMap(() => <k.GamesMap target={null} field={FIELD.slice(0, 4)} arcsForTop={3} />),
    steps: [load],
  });
  add({
    id: 'GamesMap: arcs from the top three to the target (pending left out)',
    view: onMap(() => <k.GamesMap target={ATOMIUM} field={[FIELD[5], ...FIELD.slice(0, 5).reverse()]} arcsForTop={3} />),
    steps: [load],
  });
  add({
    id: 'GamesMap: more arcs than scored submissions, and a place past the medals',
    view: onMap(() => <k.GamesMap target={ATOMIUM} field={FIELD.slice(2)} arcsForTop={10} />),
    steps: [load],
  });
  add({
    id: 'GamesMap: explicit pin colours (one per game on a profile), and a tie for first',
    view: onMap(() => (
      <k.GamesMap
        target={ATOMIUM}
        field={[
          { coord: EIFFEL_TOWER, place: 1, color: '#22d3ee', name: 'player-a' },
          { coord: TOWER_BRIDGE, place: 1, color: '#22d3ee', name: 'player-a' },
          { coord: COLOSSEUM, place: 2, color: '#ec4899', name: 'player-a' },
          { coord: BRANDENBURG_GATE, place: 3, pending: true, color: '#10b981' },
        ]}
        arcsForTop={2}
      />
    )),
    steps: [load],
  });
  add({ id: 'GamesMap: a class for its wrapper', view: onMap(() => <k.GamesMap target={ATOMIUM} class="h-96 w-full rounded-xl" />), steps: [load] });
  add({
    id: 'GamesMap: right-clicking pins (whose it is), the place, and closing the menu',
    view: onMap(() => <k.GamesMap target={ATOMIUM} field={FIELD} />),
    steps: [
      load,
      rightClick('right-click the winner', ...at(BRANDENBURG_GATE), pin(GOLD, 0)),
      wait(120, 'the menu settles'),
      escape,
      rightClick('right-click a place past the medals', ...at(COLOGNE_CATHEDRAL), pin(BLUE, 0)),
      wait(120, 'the menu settles (2)'),
      { name: 'press outside the menu', act: () => void document.body.dispatchEvent(new MouseEvent('mousedown', { bubbles: true })) },
      rightClick('right-click the pending submission', ...at(MONT_SAINT_MICHEL), pin(ORANGE, 0)),
      wait(120, 'the menu settles (3)'),
      escape,
      rightClick('right-click the map off the pins', 405, 203),
      wait(120, 'the menu settles (4)'),
      escape,
    ],
  });
  add({
    id: 'GamesMap: a pin with no name, place, points or distance',
    view: onMap(() => <k.GamesMap target={ATOMIUM} field={[{ coord: EIFFEL_TOWER, place: 0 }]} />),
    steps: [load, rightClick('right-click it', ...at(EIFFEL_TOWER), pin(BLUE, 0)), wait(120, 'the menu settles'), escape],
  });
  {
    let setField: (f: typeof FIELD) => void = () => {};
    let setTarget: (t: { lat: number; lng: number } | null) => void = () => {};
    add({
      id: 'GamesMap: following its props (submissions arrive, the target moves, the field empties)',
      view: onMap(() => {
        const [field, setF] = createSignal(FIELD.slice(0, 1));
        const [target, setT] = createSignal<{ lat: number; lng: number } | null>(ATOMIUM);
        setField = setF;
        setTarget = setT;
        return <k.GamesMap target={target()} field={field()} arcsForTop={2} />;
      }),
      steps: [
        load,
        { name: 'two more submissions', act: () => setField(FIELD.slice(0, 3)) },
        { name: 'one scored, one pending', act: () => setField([...FIELD.slice(0, 3), FIELD[5]]) },
        { name: 'the target moves', act: () => setTarget(COLOSSEUM) },
        { name: 'the target goes', act: () => setTarget(null) },
        { name: 'the field empties', act: () => setField([]) },
        { name: 'the target comes back', act: () => setTarget(ATOMIUM) },
      ],
    });
  }

  // ─── CommunityMap ───

  const variants: [string, Partial<MapTheme>][] = [
    ['the default theme', {}],
    ['a colour of its own for list A', { colorA: '#e11d48' }],
    ['bigger points', { pointSize: 8 }],
    ['no point borders', { pointBorders: false }],
    ['all three, the rest of the theme changed too', { colorA: '#0ea5e9', pointSize: 3, pointBorders: false, colorB: '#111111', targetColor: '#222222' }],
  ];
  for (const [label, theme] of variants)
    add({
      id: `CommunityMap: points in ${label}`,
      view: onMap(
        () => <k.CommunityMap points={POINTS} class="h-72 w-full" />,
        {},
        (c, s) => c.setSettings({ mapTheme: { ...s.settings.mapTheme(), ...theme } }),
      ),
      steps: [load],
    });
  add({ id: 'CommunityMap: no points to preview', view: onMap(() => <k.CommunityMap points={[]} class="h-72 w-full" />) });
  add({ id: 'CommunityMap: no class, no badge', view: onMap(() => <k.CommunityMap points={POINTS.slice(0, 2)} />), steps: [load] });
  add({ id: 'CommunityMap: the count badge', view: onMap(() => <k.CommunityMap points={POINTS} showCountBadge />), steps: [load] });
  add({ id: 'CommunityMap: no points, with the badge asked for', view: onMap(() => <k.CommunityMap points={[]} showCountBadge fitToBounds />) });
  add({ id: 'CommunityMap: fitted to its points', view: onMap(() => <k.CommunityMap points={POINTS} fitToBounds />), steps: [load] });
  add({ id: 'CommunityMap: fitted to a single point (padded)', view: onMap(() => <k.CommunityMap points={POINTS.slice(2, 3)} fitToBounds />), steps: [load] });
  {
    let ctl: Control | undefined;
    let base: MapTheme | undefined;
    const theme = (patch: Partial<MapTheme>) => ctl?.setSettings({ mapTheme: { ...(base as MapTheme), ...patch } });
    add({
      id: 'CommunityMap: following the map theme live',
      view: onMap(
        () => <k.CommunityMap points={POINTS} />,
        {},
        (c, s) => {
          ctl = c;
          base = s.settings.mapTheme();
        },
      ),
      steps: [
        load,
        { name: 'list A recoloured', act: () => theme({ colorA: '#e11d48' }) },
        { name: 'bigger points', act: () => theme({ colorA: '#e11d48', pointSize: 9 }) },
        { name: 'borders off', act: () => theme({ colorA: '#e11d48', pointSize: 9, pointBorders: false }) },
        { name: 'another field of the theme only', act: () => theme({ colorA: '#e11d48', pointSize: 9, pointBorders: false, colorB: '#111111' }) },
        { name: 'back to the default', act: () => theme({}) },
      ],
    });
  }
  {
    let setPoints: (p: typeof POINTS) => void = () => {};
    add({
      id: 'CommunityMap: following its points (fewer, one, none, back)',
      view: onMap(() => {
        const [points, setP] = createSignal(POINTS);
        setPoints = setP;
        return <k.CommunityMap points={points()} showCountBadge fitToBounds />;
      }),
      steps: [
        load,
        { name: 'two points', act: () => setPoints(POINTS.slice(0, 2)) },
        { name: 'one point', act: () => setPoints(POINTS.slice(1, 2)) },
        { name: 'no points', act: () => setPoints([]) },
        { name: 'three points again', act: () => setPoints(POINTS.slice(0, 3)) },
        load,
      ],
    });
  }

  // ─── MapPreviewModal ───

  const preview = (log: Log, points: typeof POINTS, open = true) => {
    const [isOpen, setIsOpen] = createSignal(open);
    return {
      open: () => setIsOpen(true),
      view: (
        <k.MapPreviewModal
          isOpen={isOpen()}
          onClose={() => {
            log('onClose');
            setIsOpen(false);
          }}
          title="European landmarks"
          points={points}
        />
      ),
    };
  };
  const dialog = () => $('[role="dialog"]');
  add({ id: 'MapPreviewModal: closed', view: onMap((log) => preview(log, POINTS, false).view) });
  add({
    id: 'MapPreviewModal: open, then closed with ×',
    view: onMap((log) => preview(log, POINTS).view),
    steps: [load, { name: '×', act: () => click(dialog()?.querySelector('h2 + button') ?? null) }],
  });
  add({ id: 'MapPreviewModal: closed with Escape', view: onMap((log) => preview(log, POINTS.slice(0, 2)).view), steps: [load, escape] });
  add({
    id: 'MapPreviewModal: closed from the backdrop',
    view: onMap((log) => preview(log, POINTS.slice(3)).view),
    steps: [load, { name: 'the backdrop', act: () => click(dialog()?.previousElementSibling ?? null) }],
  });
  add({ id: 'MapPreviewModal: open with no points', view: onMap((log) => preview(log, []).view), steps: [escape] });
  {
    let open: () => void = () => {};
    add({
      id: 'MapPreviewModal: opened later, closed, opened again',
      view: onMap((log) => {
        const p = preview(log, POINTS, false);
        open = p.open;
        return p.view;
      }),
      steps: [{ name: 'open it', act: () => open() }, load, escape, { name: 'open it again', act: () => open() }, load],
    });
  }

  return out;
}
