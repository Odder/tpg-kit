// @tpg-kit/widgets/gallery: the TPG components' gallery entries (D4), which tools/gallery
// renders. A separate entry: `.` never imports this file (tools/gallery's no-ship test, and
// src/entry.test.ts for the mocks). Every state makes its own Services (createMockServices: the mock
// backend, synthetic data, D24) and renders inside them, so no two states share a sign-in. The props
// mirror the golden cases (src/*.cases.test-utils.tsx); nothing here imports test code.
//
// At most three states per component, picked for looking most different.
// What the gallery's browser run can't take, and so isn't shown:
// - a failing player list (DataSourcePicker, UserSearch, the Datasets pasting): the component logs it
//   with console.error, and the run fails a state on any console error;
// - a URL written out: this is a runtime file, so src/hard-coded.test.ts holds it to no URL (D44).
//   A link points at the page's own origin, and the "photo" is a Twemoji picture (the site's
//   Twemoji folder, as the flags), so a state never reaches a host that isn't there.
// Times on a card are relative to now (props); the mock backend's own clock stays at its epoch, so
// what the services work out (a tracker dataset's age) is as in the golden cases.
import { getColor } from '@tpg-kit/base';
import type { Game, Round, ScoredSubmission, SeasonStanding } from '@tpg-kit/board';
import type { CommunityCsvMeta } from '@tpg-kit/client';
import { CAST, MOCK_EPOCH } from '@tpg-kit/client/mock';
import {
  type ClosestGroup,
  type ClosestGroupMember,
  type ClosestPlayer,
  type PlayerData,
  type Point,
  parseCoordinate,
  type TargetMode,
  type Team,
} from '@tpg-kit/geo';
import type { URLState } from '@tpg-kit/links';
import { type MapSettings, MapSettingsProvider } from '@tpg-kit/map';
import { createMockMapSettings } from '@tpg-kit/map/mock';
import { DEFAULT_THEME, THEMES } from '@tpg-kit/tokens';
import { countryCodeToTwemojiUrl, type GalleryEntry, type GalleryState } from '@tpg-kit/ui';
import type { JSX } from '@solidjs/web';
import { createSignal, createStore, For, untrack } from 'solid-js';
import {
  AddPointModal,
  AirgapBadge,
  Avatar,
  BackendSuggestionModal,
  Collapsible,
  CommunityCsvCard,
  CommunityMap,
  CoordinateInput,
  createRoundSource,
  DataSourcePicker,
  DatasetsPlayers,
  DatasetsTeams,
  DisclaimerBanner,
  EntityCard,
  EntropyProgress,
  FormatChip,
  GameCard,
  GamesMap,
  Hero,
  ImportModal,
  Leaderboard,
  LeaderboardItemGroup,
  LeaderboardItemMidpoint,
  LeaderboardItemPoint,
  LiveBadge,
  ManualBeacon,
  type MapField,
  MapPreviewModal,
  OverviewCard,
  PlayerCombobox,
  PointDetailRow,
  PolygonFilter,
  type PolygonFilterWidgetState,
  PreGamePanel,
  ProvenanceBar,
  PublishFromEditorPicker,
  RoundLeaderboard,
  RoundSelector,
  SeasonCard,
  ServerSelect,
  ShareLinkButton,
  SIMULATION_CONFIGS,
  type SimulationTypeConfig,
  SimulatorCard,
  SimulatorContent,
  SoonBadge,
  StandingsTable,
  Stat,
  SubmissionTag,
  TargetCard,
  TeamManagementModal,
  TerritoryMap,
  TrackerPausedNotice,
  UserSearch,
  VisibilityBadge,
  VisibilityPanel,
  VoronoiWarningModal,
} from './index';
import { createMockServices, DEFAULT_MAP_THEME, type MockDataset, type MockServicesOptions } from './mock';
import { type Services, ServicesProvider } from './services';
import type { RoundProvenance, TargetEntry } from './types';
// The board's look (PlayerCombobox's lb-combo classes), as a board page imports it. Its classes are all
// lb-prefixed, so nothing else here changes.
import './leaderboard.css';

// ─── the frame around a state ───

/**
 * A view inside fresh mock services; `wrap` stands in for one of them (a slow player list). The
 * solo page calls render inside its own effect, so the services are made untracked: a signal they
 * read as they're made must not re-run the render when it changes.
 */
const withServices =
  (view: () => JSX.Element, options: MockServicesOptions = {}, wrap?: (s: Services) => Services) =>
  () => {
    const { services } = untrack(() => createMockServices(options));
    return <ServicesProvider services={wrap ? wrap(services) : services}>{view()}</ServicesProvider>;
  };

// ─── DOM events after the mount, the way a person causes them ───

const settle = (ms = 50) => new Promise<void>((resolve) => setTimeout(resolve, ms));

/** Waits until `get` finds something (portals included: it reads the document), or fails after `ms`. */
async function find<T>(what: string, get: () => T | null | undefined, ms = 10_000): Promise<T> {
  const until = Date.now() + ms;
  for (;;) {
    const found = get();
    if (found) return found;
    if (Date.now() > until) throw new Error(`the gallery state never showed ${what}`);
    await settle(25);
  }
}
const all = (selector: string) => [...document.querySelectorAll<HTMLElement>(selector)];
const byText = (selector: string, text: string) => all(selector).find((e) => e.textContent?.trim() === text) ?? null;
const byTitle = (title: string) => document.querySelector<HTMLElement>(`[title="${title}"]`);
const byPlaceholder = (text: string | RegExp) =>
  all('input').find((e) => {
    const p = e.getAttribute('placeholder') ?? '';
    return typeof text === 'string' ? p === text : text.test(p);
  }) ?? null;
const typeInto = (input: HTMLElement, value: string) => {
  (input as HTMLInputElement).value = value;
  input.dispatchEvent(new InputEvent('input', { bubbles: true }));
};
/** A paste as a browser does it: the event carries the text whole, the field shows it without line breaks. */
const pasteInto = (input: HTMLElement, text: string) => {
  const event = new Event('paste', { bubbles: true, cancelable: true });
  Object.defineProperty(event, 'clipboardData', { value: { getData: () => text } });
  input.dispatchEvent(event);
  typeInto(input, text.replace(/[\r\n]/g, ''));
};

// ─── places (public landmarks) ───

type LatLng = { lat: number; lng: number };
const EIFFEL = '48.8584, 2.2945';
const COLOSSEUM = '41.8902, 12.4922';
const TOWER_BRIDGE = '51.5055, -0.0754';
const BRANDENBURG = '52.5163, 13.3777';
const TOKYO_TOWER = '35.6586, 139.7454';
const E: LatLng = { lat: 48.8584, lng: 2.2945 };
const C: LatLng = { lat: 41.8902, lng: 12.4922 };
const TB: LatLng = { lat: 51.5055, lng: -0.0754 };
const BG: LatLng = { lat: 52.5163, lng: 13.3777 };
const TT: LatLng = { lat: 35.6586, lng: 139.7454 };
const OH: LatLng = { lat: -33.8568, lng: 151.2153 };
const SL: LatLng = { lat: 40.6892, lng: -74.0445 };
const DAY = 24 * 60 * 60 * 1000;
const NOW = Date.now();
const theme = THEMES[DEFAULT_THEME];
/** A picture for a point's description: a Twemoji (🌉) from the site's Twemoji folder, as the flags are. */
const photoUrl = () => countryCodeToTwemojiUrl('GB').replace(/[^/]+\.svg$/, '1f309.svg');
/** A link that isn't a picture, on the page's own origin. */
const pageLink = (path: string) => `${location.origin}${path}`;

// ─── the Fair Draw ───

/** QuickNet (drand's 3-second chain): its hash, and a recorded round (pilots.cases.test-utils.tsx's). */
const CHAIN_HASH = '52db9ba70e0cc0f6eaf7803dd07447a1f5477735fd3f661792ba94600c84e971';
const ROUND = 29168212;
/** ROUND's scheduled time in ms: genesis 1692803367 + (ROUND - 1) × 3 s. */
const ROUND_MS = (1692803367 + (ROUND - 1) * 3) * 1000;
const FIVE_ROUNDS = [0, 1, 2, 3, 4].map((i) => ROUND + i);
const THREE_ROUNDS = FIVE_ROUNDS.slice(0, 3);

// ─── TargetCard: a page's target store ───

interface MultiOptions {
  targets?: { input: string; lineEndInput?: string }[];
  modes?: boolean;
  mode?: TargetMode;
  radius?: number;
  bulk?: boolean;
  round?: boolean;
  provenance?: RoundProvenance | null;
  clearAll?: boolean;
}

/** A page's multi-target store (stores/closest.ts and the rest, as targets.cases.test-utils.tsx's). */
function MultiHost(p: { o: MultiOptions }) {
  const o = p.o;
  let n = 0;
  const make = (e: { input: string; lineEndInput?: string }): TargetEntry => ({
    id: `t${++n}`,
    input: e.input,
    coord: parseCoordinate(e.input),
    lineEndInput: e.lineEndInput ?? '',
    lineEnd: parseCoordinate(e.lineEndInput ?? ''),
  });
  const [targets, setTargets] = createStore<TargetEntry[]>((o.targets?.length ? o.targets : [{ input: '' }]).map(make));
  const [pick, setPick] = createSignal<{ id: string; field: 'coord' | 'lineEnd' } | null>(null);
  const [mode, setMode] = createSignal<TargetMode>(o.mode ?? 'point');
  const [radius, setRadius] = createSignal(o.radius ?? 500);
  const [provenance, setProvenance] = createSignal<RoundProvenance | null>(o.provenance ?? null);
  const patch = (id: string, change: Partial<TargetEntry>) =>
    setTargets((list) => {
      for (const t of list) if (t.id === id) Object.assign(t, change);
    });
  return (
    <TargetCard
      targets={targets}
      onUpdateTarget={(id, input) => patch(id, { input, coord: parseCoordinate(input) })}
      onUpdateTargetLineEnd={(id, input) => patch(id, { lineEndInput: input, lineEnd: parseCoordinate(input) })}
      onAddTarget={() => {
        const added = make({ input: '' });
        setTargets((list) => {
          list.push(added);
        });
        return added;
      }}
      onRemoveTarget={(id) => setTargets((list) => list.filter((t) => t.id !== id))}
      onClearAll={o.clearAll ? () => setTargets(() => [make({ input: '' })]) : undefined}
      activePickTargetId={pick()?.id ?? null}
      activePickField={pick()?.field ?? null}
      onPickTarget={(id, field) => setPick({ id, field })}
      onCancelPick={() => setPick(null)}
      showModeSelector={o.modes}
      targetMode={o.modes ? mode : undefined}
      onTargetModeChange={o.modes ? setMode : undefined}
      circleRadius={o.modes ? radius : undefined}
      onCircleRadiusChange={o.modes ? setRadius : undefined}
      onBulkImport={o.bulk ? (entries) => setTargets(() => (entries.length ? entries : [{ input: '' }]).map(make)) : undefined}
      enableRoundImport={o.round}
      provenance={o.round ? provenance : undefined}
      onProvenanceChange={o.round ? setProvenance : undefined}
    />
  );
}
const multi = (o: MultiOptions, options?: MockServicesOptions) => withServices(() => <MultiHost o={o} />, options);
/** The smart input: the card's own on a desktop, the overlay's on a phone. */
const targetInput = () => find('the target input', () => byPlaceholder(/target — type, paste or pick$/));
const sigOf = (...inputs: string[]) =>
  inputs
    .map((s) =>
      s
        .split(',')
        .map((x) => Number(x).toFixed(4))
        .join(','),
    )
    .sort()
    .join('|');
/** game-1's live round on the mock's official API (S2·R4), as a page saved it after importing it. */
const API_PROVENANCE: RoundProvenance = {
  kind: 'api',
  gameId: 1,
  gameName: 'game-1',
  season: 2,
  round: 4,
  live: true,
  follow: true,
  sig: sigOf('44.8584, 6.2945'),
};
/** ProvenanceBar on its own, over the round source TargetCard makes for it (createRoundSource). */
function ProvenanceHost(p: { provenance: RoundProvenance; edited?: boolean }) {
  const rs = createRoundSource({ provenance: () => p.provenance, onImport: () => {} });
  return <ProvenanceBar provenance={p.provenance} edited={p.edited ?? false} rs={rs} onOpenSwitch={() => {}} />;
}
const message = (coords: string[]) => `Round targets:\n${coords.map((c, i) => `${i + 1}. ${c}`).join('\n')}\ngood luck`;

// ─── the data-source pickers ───

/** The picker's selection, as it keeps it under its storage key. */
const selection = (key: string, value: unknown) => ({ [`tpg_selection_${key}`]: JSON.stringify(value) });
const pickerInput = () => find('the picker’s field', () => byPlaceholder('Search players, community & files…'));
/** A row of an open list (the dropdown, or the overlay on a phone), by its label. */
const listRow = (label: string) =>
  find(`the row “${label}”`, () => all('.z-\\[9999\\] span.text-sm, .z-\\[9999\\] div.text-sm').find((e) => e.textContent?.trim() === label) ?? null);
/** A community CSV as the list gives it. */
const csvMeta = (o: Partial<CommunityCsvMeta> = {}): CommunityCsvMeta => ({
  schema_version: 1,
  discord_id: CAST.member.id,
  display_name: 'player-b',
  display_name_source: 'discord_username',
  username: 'player-b',
  point_count: 214,
  countries: ['DE', 'GB'],
  country_count: 2,
  continents: ['EU'],
  continent_count: 1,
  last_updated_ms: NOW - 3 * DAY,
  visibility: 'public',
  ...o,
});
const COMMUNITY: CommunityCsvMeta[] = [
  csvMeta({ point_count: 2, countries: ['FR'], country_count: 1, last_updated_ms: NOW - DAY }),
  csvMeta({
    discord_id: CAST.host.id,
    display_name: 'Player F',
    username: 'player-f',
    point_count: 1,
    countries: ['FR'],
    country_count: 1,
    last_updated_ms: NOW - DAY,
  }),
  csvMeta({
    discord_id: CAST.owner.id,
    display_name: 'Spring set',
    username: 'player-a',
    point_count: 3,
    countries: ['FR'],
    country_count: 1,
    last_updated_ms: NOW - DAY,
  }),
];
/** The player list never answering: its loading row stays. */
const neverAnswering = (s: Services): Services => ({ ...s, sources: { ...s.sources, fetchPlayers: () => new Promise(() => {}) } });

// ─── the polygon filter: a page's state ───

/** Squares (1° a side) around public landmarks, as a GeoJSON or KML file gives them. */
const SQUARE_CENTRES = [E, C, TT, TB];
function squares(n: number) {
  return {
    type: 'FeatureCollection' as const,
    features: Array.from({ length: n }, (_, i) => {
      const c = SQUARE_CENTRES[i % SQUARE_CENTRES.length];
      const ring = [
        [-1, -1],
        [1, -1],
        [1, 1],
        [-1, 1],
        [-1, -1],
      ].map(([dx, dy]) => [c.lng + dx * 0.5, c.lat + dy * 0.5]);
      return { type: 'Feature' as const, properties: { name: `Area ${i + 1}` }, geometry: { type: 'Polygon' as const, coordinates: [ring] } };
    }),
  };
}
type Mode = 'inside' | 'outside';
/** The page's polygon filter, off or with `polygons` squares loaded and active (the polygon-filter store's shape). */
function polygonFilter(o: { polygons?: number; fileName?: string; loading?: boolean; mode?: Mode } = {}) {
  const on = o.polygons !== undefined;
  const [data, setData] = createSignal<ReturnType<typeof squares> | null>(on ? squares(o.polygons as number) : null);
  const [fileName, setFileName] = createSignal<string | null>(on ? (o.fileName ?? 'areas.geojson') : null);
  const [visible, setVisible] = createSignal(on);
  const [active, setActive] = createSignal(on);
  const [mode, setMode] = createSignal<Mode>(o.mode ?? 'inside');
  const inside = (p: Point) =>
    SQUARE_CENTRES.slice(0, data()?.features.length ?? 0).some((c) => Math.abs(p.lat - c.lat) <= 0.5 && Math.abs(p.lng - c.lng) <= 0.5);
  return {
    polygonFilterData: data,
    polygonFilterFileName: fileName,
    polygonFilterVisible: visible,
    setPolygonFilterVisible: setVisible,
    polygonFilterLoading: () => o.loading ?? false,
    polygonFilterActive: active,
    polygonFilterMode: mode,
    setPolygonFilterMode: setMode,
    promptPolygonFilterUpload: () => {},
    clearPolygonFilter: () => {
      setData(null);
      setFileName(null);
      setVisible(false);
      setActive(false);
    },
    loadPolygonFilterFromMyMaps: async () => {},
    applyPolygonFilter: (points: Point[]) => (active() && data() ? points.filter((p) => inside(p) === (mode() === 'inside')) : points),
  } satisfies PolygonFilterWidgetState & { applyPolygonFilter(points: Point[]): Point[] };
}
/** PolygonFilter over a filter made once (a call in its prop would make one per read), with the page's counts. */
const polygonRow = (o: Parameters<typeof polygonFilter>[0], counts?: [total: number, kept: number]) => () => {
  const filter = polygonFilter(o);
  return (
    <PolygonFilter
      filter={filter}
      storageKey="polygon-test"
      totalPoints={counts ? () => counts[0] : undefined}
      filteredPoints={counts ? () => counts[1] : undefined}
    />
  );
};

// ─── the results ───

const LABELS: Record<string, string> = {
  [`${E.lat},${E.lng}`]: '🇫🇷 France, Paris',
  [`${C.lat},${C.lng}`]: '🇮🇹 Italy, Rome',
  [`${TB.lat},${TB.lng}`]: '🇬🇧 United Kingdom, London',
  '45.6,7.6': '🇮🇹 Italy, Aosta Valley',
  [`${SL.lat},${SL.lng}`]: 'United States, New York',
};
/** The page's location cache: a label for the places it knows, undefined for the rest. */
const locate = (c: LatLng): string | undefined => LABELS[`${c.lat},${c.lng}`];
type Pt = LatLng & { description?: string; location?: string };
/** One point of each kind the compact line tells apart (results.cases.test-utils.tsx's POINTS). */
const points = (): Pt[] => [
  { ...E, description: 'Eiffel Tower' },
  { ...C },
  { ...BG },
  { ...TB, description: photoUrl() },
  { ...TT, description: '🇯🇵 Tokyo Tower' },
  { ...OH, description: pageLink('/round/4') },
];
const DISTANCES = [0.4321, 5.678, 12.345, 345.6, 0.0004, 99.96];
const PLAYER_A = { name: 'player-a', color: '#e11d48' };
const PLAYER_B = { name: 'player-b', color: '#0ea5e9' };
const TEAM = { name: 'player-a & player-b', color: '#84cc16' };
/** The page's leaderboard: its selection held here. */
function Board(p: {
  children: JSX.Element;
  accentColor?: 'green' | 'blue' | 'orange';
  highlightCount?: number;
  selected?: number;
  totalCount?: number;
  visibleCount?: number;
  showMore?: boolean;
}) {
  const [selected, setSelected] = createSignal<number | null>(p.selected ?? null);
  return (
    <Leaderboard
      selectedIndex={selected}
      setSelectedIndex={setSelected}
      accentColor={p.accentColor}
      highlightCount={p.highlightCount}
      totalCount={p.totalCount}
      visibleCount={p.visibleCount}
      onShowMore={p.showMore ? () => {} : undefined}
    >
      {p.children}
    </Leaderboard>
  );
}
const pointItems = (entity?: { name: string; color: string }, multiTarget?: boolean) => (
  <For each={points()}>
    {(point, i) => (
      <LeaderboardItemPoint
        index={i()}
        point={point}
        distance={DISTANCES[i()]}
        getCachedLocation={locate}
        entity={entity}
        isMultiTarget={multiTarget}
        matchedTargetIndex={multiTarget ? i() % 3 : undefined}
      />
    )}
  </For>
);
/** Clicks the leaderboard's n-th row: it expands (or is selected). */
const expandRow = (n: number) => async () => (await find(`row ${n + 1}`, () => all('div.cursor-pointer')[n])).click();
const midpoints = () => [
  { pointA: points()[0], pointB: points()[1], midpoint: { lat: 45.6, lng: 7.6 }, distance: 5.678, distanceAB: 345.6 },
  {
    pointA: { ...BG, location: '🇩🇪 Germany, Berlin' },
    pointB: { ...OH, description: 'Opera House' },
    midpoint: { lat: 9.5, lng: 82.4, location: 'Indian Ocean' },
    distance: 99.96,
    distanceAB: 0.4321,
  },
  { pointA: points()[3], pointB: { ...SL }, midpoint: { lat: 52.1, lng: -37.2, description: 'not shown' }, distanceAB: 12.345 },
];
const midpointItems = (entity?: { name: string; color: string }, multiTarget?: boolean) => (
  <For each={midpoints()}>
    {(m, i) => (
      <LeaderboardItemMidpoint
        index={i()}
        pointA={m.pointA}
        pointB={m.pointB}
        midpoint={m.midpoint}
        distance={m.distance}
        distanceAB={m.distanceAB}
        getCachedLocation={locate}
        entity={entity}
        isMultiTarget={multiTarget}
        matchedTargetIndex={multiTarget ? i() : undefined}
      />
    )}
  </For>
);

// ─── the Simulator ───

const participant = (n: string, color: string) => ({ id: `id-${n}`, name: `player-${n}`, color });
const PARTICIPANTS = [participant('a', '#e11d48'), participant('b', '#0ea5e9'), participant('c', '#84cc16'), participant('d', '#f472b6')];
const TPG_RESULTS = [
  {
    participant: PARTICIPANTS[0],
    configurationsPlayed: 200,
    avgPosition: 1.875,
    avgPoints: 812.4,
    winRate: 41.5,
    podiumRate: 88.25,
    positionDistribution: [83, 60, 34, 16, 4, 1, 2],
  },
  {
    participant: PARTICIPANTS[1],
    configurationsPlayed: 200,
    avgPosition: 2.4,
    avgPoints: 640.5,
    winRate: 29.25,
    podiumRate: 70,
    positionDistribution: [60, 50, 30, 40, 20, 0],
  },
  {
    participant: PARTICIPANTS[2],
    configurationsPlayed: 200,
    avgPosition: 3.95,
    avgPoints: 99.49,
    winRate: 0,
    podiumRate: 12.5,
    positionDistribution: [0, 5, 20, 50, 125],
  },
];
const COVERAGE_RESULTS = [
  { participant: PARTICIPANTS[0], totalWins: 412, landWins: 287, totalPercent: 41.2, landPercent: 41.0 },
  { participant: PARTICIPANTS[1], totalWins: 350, landWins: 266, totalPercent: 35.05, landPercent: 38.0 },
];
const DISTANCE_RESULTS = [
  { participant: PARTICIPANTS[0], avgDistance: 345.6, avgLandDistance: 0.4321 },
  { participant: PARTICIPANTS[1], avgDistance: 99.96, avgLandDistance: 12.345 },
  { participant: PARTICIPANTS[2], avgDistance: 5.678, avgLandDistance: 5.6789 },
];
const GAUNTLET_RESULTS = [
  { participant: PARTICIPANTS[0], gauntletsPlayed: 40, avgRank: 1.9, winRate: 45, avgRoundsLasted: 7.25, rankDistribution: [18, 10, 6, 4, 2] },
  { participant: PARTICIPANTS[1], gauntletsPlayed: 40, avgRank: 2.35, winRate: 25, avgRoundsLasted: 5.5, rankDistribution: [10, 12, 9, 6, 2, 1] },
];
const SIM_TYPES: SimulationTypeConfig[] = [SIMULATION_CONFIGS.tpg, SIMULATION_CONFIGS.coverage, SIMULATION_CONFIGS.distance, SIMULATION_CONFIGS.gauntlet];
interface SimOptions {
  type?: string;
  simulating?: boolean;
  progress?: number;
  input?: number;
  tpg?: typeof TPG_RESULTS;
  coverage?: typeof COVERAGE_RESULTS;
  distance?: typeof DISTANCE_RESULTS;
  gauntlet?: typeof GAUNTLET_RESULTS;
  land?: number;
  header?: boolean;
  /** SimulatorCard around it, with these props; else SimulatorContent alone. */
  card?: { title?: string; storageKey?: string; defaultCollapsed?: boolean };
}
/** A page's simulator state (results.cases.test-utils.tsx's makeSim), as SimulatorContent's and SimulatorCard's props. */
function simProps(o: SimOptions) {
  const [type, setType] = createSignal(o.type ?? 'tpg');
  const [input, setInput] = createSignal(o.input ?? 100);
  return {
    simulationTypes: SIM_TYPES,
    simulationType: type,
    setSimulationType: setType,
    isSimulating: () => o.simulating ?? false,
    simulationProgress: () => o.progress ?? 0,
    runSimulation: () => {},
    inputValue: input,
    setInputValue: setInput,
    tpgResults: () => o.tpg ?? [],
    coverageResults: () => o.coverage ?? [],
    distanceResults: () => o.distance ?? [],
    gauntletResults: () => o.gauntlet ?? [],
    totalLandSamples: () => o.land ?? 0,
    headerContent: o.header ? <div class="text-sm text-text-secondary">Two teams loaded</div> : undefined,
  };
}
/** The simulator over its state, made once (a spread call would make it per read), in fresh services. */
const simulator = (o: SimOptions) =>
  withServices(() => {
    const props = simProps(o);
    return o.card ? <SimulatorCard {...props} {...o.card} /> : <SimulatorContent {...props} />;
  });

// ─── the import modal ───

const FULL_STATE: URLState = {
  targets: {
    type: 'c',
    entries: [
      [48.8584, 2.2945, 250],
      [41.8902, 12.4922, 0.4],
    ],
  },
  players: [
    { name: 'player-a', points: [E, C] },
    { name: 'player-b', points: [TB] },
  ],
  playerNames: ['player-c'],
  view: { lat: 48.85837, lng: 2.29448, zoom: 4.25 },
  style: 'dark',
  projection: 'globe',
  filter: { mode: 'i', mid: 'mid-a' },
  overlay: { mid: 'mid-b' },
  layers: { voronoi: true, arcs: false },
  scoring: 'closest',
};
const names = (n: number) => Array.from({ length: n }, (_, i) => `player-${String.fromCharCode(97 + i)}`);
const importModal = (state: URLState, options: MockServicesOptions = {}) =>
  withServices(() => <ImportModal isOpen state={state} onClose={() => {}} onApply={() => {}} />, options);

// ─── the Datasets: the rosters a page keeps (datasets.cases.test-utils.tsx's fakes, unlogged) ───

const empty = (): PlayerData => ({ source: null, name: '', points: [] });
const EIFFEL_PT = { ...E, description: 'Eiffel Tower' };
const COLOSSEUM_PT = { ...C, description: 'Colosseum' };
const TOKYO_PT = { ...TT, description: 'Tokyo Tower' };
const LIBERTY_PT = { ...SL, description: 'Statue of Liberty' };
const OPERA_PT = { ...OH, description: 'Sydney Opera House' };

function closestRoster(seed: { players?: ClosestPlayer[]; groups?: ClosestGroup[] } = {}) {
  const [players, setPlayers] = createStore<ClosestPlayer[]>(seed.players ?? []);
  const [groups, setGroups] = createStore<ClosestGroup[]>(seed.groups ?? []);
  let ids = 0;
  const id = () => `gallery-${++ids}`;
  // Each change is one draft write: what it adds or removes, and the colours by position after it.
  const recolor = (list: { color: string }[]) => {
    for (const [i, x] of list.entries()) if (x.color !== getColor(i)) x.color = getColor(i);
  };
  const drop = (list: { id: string }[], gone: string) => {
    const i = list.findIndex((x) => x.id === gone);
    if (i >= 0) list.splice(i, 1);
  };
  /** One draft write on the member `mid` of the group `gid`. */
  const onMember = (gid: string, mid: string, change: (m: ClosestGroupMember) => void) =>
    setGroups((gs) => {
      const m = gs.find((g) => g.id === gid)?.members.find((x) => x.id === mid);
      if (m) change(m);
    });
  const reassignGroupColors = () => setGroups(recolor);
  return {
    players,
    setPlayers,
    addPlayer: (player?: ClosestPlayer) => {
      const p = player ?? { id: id(), name: `Player ${players.length + 1}`, color: getColor(players.length), data: empty() };
      setPlayers((ps) => {
        ps.push(p);
        recolor(ps);
      });
      return p;
    },
    removePlayer: (pid: string) => {
      setPlayers((ps) => {
        drop(ps, pid);
        recolor(ps);
      });
    },
    updatePlayer: (pid: string, data: Partial<PlayerData>) => {
      setPlayers((ps) => {
        const p = ps.find((x) => x.id === pid);
        if (!p) return;
        Object.assign(p.data, data);
        const name = p.data.name.replace(/\.[^.]+$/, '').slice(0, 8);
        if (name) p.name = name;
      });
    },
    savePlayersToStorage: () => {},
    groups,
    setGroups,
    addGroup: (group?: ClosestGroup) => {
      const g = group ?? { id: id(), name: `Team ${groups.length + 1}`, color: getColor(groups.length), members: [] };
      setGroups((gs) => {
        gs.push(g);
        recolor(gs);
      });
      return g;
    },
    removeGroup: (gid: string) => {
      setGroups((gs) => {
        drop(gs, gid);
        recolor(gs);
      });
    },
    renameGroup: (gid: string, name: string) =>
      setGroups((gs) => {
        const g = gs.find((x) => x.id === gid);
        if (g) g.name = name;
      }),
    addMemberToGroup: (gid: string, member?: ClosestGroupMember) => {
      const m = member ?? { id: id(), name: '', enabled: true, data: empty() };
      setGroups((gs) => {
        gs.find((g) => g.id === gid)?.members.push(m);
      });
      return m;
    },
    removeMemberFromGroup: (gid: string, mid: string) =>
      setGroups((gs) => {
        const g = gs.find((x) => x.id === gid);
        if (g) drop(g.members, mid);
      }),
    toggleMemberEnabled: (gid: string, mid: string) =>
      onMember(gid, mid, (m) => {
        m.enabled = !m.enabled;
      }),
    renameMember: (gid: string, mid: string, name: string) =>
      onMember(gid, mid, (m) => {
        m.name = name;
      }),
    updateMemberData: (gid: string, mid: string, data: Partial<PlayerData>) =>
      onMember(gid, mid, (m) => {
        Object.assign(m.data, data);
      }),
    reassignGroupColors,
    saveGroupsToStorage: () => {},
  };
}

function teamsRoster(seed: Team[] = []) {
  const [teams, setTeams] = createStore<Team[]>(seed);
  let ids = 0;
  // Each change is one draft write: what it adds or removes, and the colours by position after it.
  const recolor = (list: Team[]) => {
    for (const [i, team] of list.entries()) if (team.color !== getColor(i)) team.color = getColor(i);
  };
  const short = (d: PlayerData) => d.name.replace(/\.[^.]+$/, '').slice(0, 4);
  return {
    teams,
    setTeams,
    addTeam: (team?: Team) => {
      const t = team ?? { id: `gallery-${++ids}`, name: `Team ${teams.length + 1}`, color: getColor(teams.length), playerA: empty(), playerB: empty() };
      setTeams((ts) => {
        ts.push(t);
        recolor(ts);
      });
      return t;
    },
    removeTeam: (tid: string) => {
      setTeams((ts) => {
        const i = ts.findIndex((t) => t.id === tid);
        if (i >= 0) ts.splice(i, 1);
        recolor(ts);
      });
    },
    updateTeamPlayer: (tid: string, which: 'A' | 'B', data: Partial<PlayerData>) => {
      setTeams((ts) => {
        const team = ts.find((t) => t.id === tid);
        if (!team) return;
        Object.assign(which === 'A' ? team.playerA : team.playerB, data);
        const a = short(team.playerA);
        const b = short(team.playerB);
        const name = a && b ? `${a}-${b}` : a || b;
        if (name) team.name = name;
      });
    },
    saveTeamsToStorage: () => {},
  };
}

const threePlayers = (): ClosestPlayer[] => [
  {
    id: 'player-1',
    name: 'player-a',
    color: getColor(0),
    data: { source: 'user', name: 'player-a', discordId: 'tracker:player-a', points: [EIFFEL_PT, COLOSSEUM_PT, TOKYO_PT] },
  },
  { id: 'player-2', name: 'Harbours', color: getColor(1), data: { source: 'csv', name: 'Harbours', points: [OPERA_PT, LIBERTY_PT] } },
  { id: 'player-3', name: 'Player 3', color: getColor(2), data: empty() },
];
const twoTeams = (): Team[] => [
  {
    id: 'team-1',
    name: 'play-play',
    color: getColor(0),
    playerA: { source: 'user', name: 'player-a', discordId: 'tracker:player-a', points: [EIFFEL_PT, COLOSSEUM_PT] },
    playerB: { source: 'csv', name: 'Harbours', points: [OPERA_PT, LIBERTY_PT, TOKYO_PT] },
  },
  {
    id: 'team-2',
    name: 'Team 2',
    color: getColor(1),
    playerA: empty(),
    playerB: { source: 'user', name: 'player-c', discordId: 'tracker:player-c', points: [TOKYO_PT] },
  },
];
const member = (id: string, name: string, data: PlayerData, enabled = true): ClosestGroupMember => ({ id, name, enabled, data });
const twoGroups = (): ClosestGroup[] => [
  {
    id: 'group-1',
    name: 'Team 1',
    color: getColor(0),
    members: [
      member('member-1', 'player-a', { source: 'user', name: 'player-a', discordId: 'tracker:player-a', points: [EIFFEL_PT, COLOSSEUM_PT] }),
      member('member-2', 'Harbours', { source: 'csv', name: 'Harbours', points: [OPERA_PT] }, false),
      member('member-3', 'Player F', { source: 'community', name: 'Player F', communityId: CAST.host.id, points: [LIBERTY_PT] }),
    ],
  },
  { id: 'group-2', name: 'Team 2', color: getColor(1), members: [member('member-4', '', empty())] },
];
const playersCard = (o: { players?: () => ClosestPlayer[]; polygons?: number } = {}) =>
  withServices(() => {
    // Built once, as a page's store is: a call in a prop would be a getter, a new store per read.
    const roster = closestRoster({ players: o.players?.() });
    const filter = polygonFilter(o);
    return <DatasetsPlayers roster={roster} polygonFilter={filter} />;
  });
const teamsCard = (o: { teams?: () => Team[]; polygons?: number } = {}) =>
  withServices(() => {
    const roster = teamsRoster(o.teams?.());
    const filter = polygonFilter(o);
    return <DatasetsTeams roster={roster} polygonFilter={filter} />;
  });
/** A row of the collection's smart input (its dropdown, or the overlay on a phone), by its label. */
const smartRow = (label: string) =>
  find(`the row “${label}”`, () => all('.z-\\[9999\\] div.cursor-pointer').find((d) => d.querySelector('div.text-sm')?.textContent?.trim() === label) ?? null);
const teamModal = (o: { groups?: () => ClosestGroup[] } = {}) =>
  withServices(() => {
    const [open, setOpen] = createSignal(true);
    const roster = closestRoster({ groups: o.groups?.() });
    return <TeamManagementModal isOpen={open()} onClose={() => setOpen(false)} roster={roster} />;
  });
/** A member's button in the team modal, by the member's name and the button's title. */
const memberButton = (name: string, title: string) =>
  find(`${name}’s “${title}”`, () =>
    all('div.rounded.overflow-hidden')
      .find((d) => d.querySelector('span.flex-1')?.textContent?.trim() === name)
      ?.querySelector<HTMLElement>(`button[title="${title}"]`),
  );

// ─── the community cards ───

const dataset = (id: string, name: string, pts: Point[], modifiedAt = MOCK_EPOCH - DAY): MockDataset => ({
  id,
  name,
  points: pts,
  createdAt: MOCK_EPOCH - 10 * DAY,
  modifiedAt,
});
const COASTS = dataset('dataset-3', 'Coasts', [TOKYO_PT], MOCK_EPOCH - 2 * 60 * 60 * 1000);
/** A dataset the community CSV check refuses (a latitude past the pole). */
const OFF_THE_MAP = dataset('dataset-bad', 'Off the map', [EIFFEL_PT, { lat: 95, lng: 2.2945, description: 'Past the pole' }]);
/** The class My CSV passes the server picker. */
const MY_CSV_SELECT_CLASS =
  'shrink-0 bg-bg-tertiary border border-white/10 rounded-lg px-2.5 py-1.5 text-xs text-text-primary focus:outline-none focus:border-accent-blue/50';
function visibilityPanel(o: { visibility: 'public' | 'private' | 'list'; allowed?: string[]; saveError?: string }) {
  return (
    <VisibilityPanel
      initialVisibility={o.visibility}
      initialAllowedUsers={o.allowed ?? []}
      isSaving={false}
      saveError={o.saveError ?? null}
      onSave={() => {}}
    />
  );
}
/** navigator.share as the state wants it: absent (a desktop), or a share sheet that does nothing. */
function stubShare(share: 'none' | 'ok'): void {
  Object.defineProperty(navigator, 'share', { configurable: true, value: share === 'ok' ? async () => {} : undefined });
  // The page isn't focused while it's shot: the real clipboard would refuse the copy.
  Object.defineProperty(navigator, 'clipboard', { configurable: true, value: { writeText: async () => {} } });
}

// ─── the Games cards ───

const GAME: Game = { id: 7, name: 'Example TPG', admDivisionName: null, leaderboardLink: null, serverId: null, submissionsChannel: null };
const round = (number: number, country: string | null, o: Partial<Round> = {}): Round => ({
  number,
  game: 7,
  target: { lat: 48.8584, lng: 2.2945 },
  season: 2,
  ongoing: false,
  country,
  startTs: NOW - (10 - number) * DAY,
  endTs: NOW - (9 - number) * DAY,
  water: false,
  ...o,
});
/** Round 4, live: ongoing and ending tomorrow. */
const LIVE = round(4, 'FR', { ongoing: true, endTs: NOW + DAY });
const ROUNDS = [round(1, 'FR'), round(2, 'IT'), round(3, 'US-OR', { ongoing: true }), LIVE, round(5, null, { ongoing: true, endTs: null })];
const roster = (n: number) =>
  Array.from({ length: n }, (_, i) => ({ key: `competitor-${String.fromCharCode(97 + i)}`, name: `player-${String.fromCharCode(97 + i)}` }));
const standing = (name: string, discordId: string, rank: number, totalPoints: number, o: Partial<SeasonStanding> = {}): SeasonStanding => ({
  discordId,
  name,
  rank,
  totalPoints,
  roundsPlayed: 6,
  wins: Math.max(0, 4 - rank),
  podiums: Math.max(0, 6 - rank),
  fives: rank === 1 ? 2 : 0,
  avgPlace: rank + 0.5,
  bestPlace: 1,
  ...o,
});
const STANDINGS: SeasonStanding[] = [
  standing('Player A', CAST.owner.id, 1, 842),
  standing('player-b', CAST.member.id, 2, 612),
  standing('Player C', CAST.outsider.id, 3, 471),
  standing('player-d', CAST.admin.id, 4, 395),
  standing('player-e', CAST.noScope.id, 5, 125, { avgPlace: 4.25 }),
];
const submission = (discordId: string, place: number, distanceKm: number, total: number, o: Partial<ScoredSubmission> = {}): ScoredSubmission => ({
  discordId,
  coord: { lat: 48.8584, lng: 2.2945 },
  place,
  isTie: false,
  is5k: false,
  isAntipode5k: false,
  distanceKm,
  points: { distance: total * 0.75, ranking: total * 0.25, bonus: 0, total },
  ...o,
});
const FIELD: ScoredSubmission[] = [
  submission(CAST.owner.id, 1, 0.42, 612, { is5k: true, points: { distance: 450, ranking: 125, bonus: 37.5, total: 612.5 } }),
  submission(CAST.member.id, 2, 9.95, 471),
  submission(CAST.outsider.id, 3, 10, 395, { isAntipode5k: true }),
  submission(CAST.admin.id, 4, 214.6, 125),
  submission(CAST.noScope.id, 5, 842.4, 87, { points: { distance: 0, ranking: 87, bonus: 0, total: 87 } }),
];
const NAMES = new Map([
  [CAST.owner.id, 'Player A'],
  [CAST.member.id, 'player-b'],
  [CAST.outsider.id, 'Player C'],
  [CAST.admin.id, ''],
]);
const WINNER = { name: 'Player A', discordId: CAST.owner.id, points: 842.4 };
const collapsible = (props: { defaultOpen?: boolean; accent?: string }) =>
  withServices(() => (
    <Collapsible header={<span class="font-medium">Season 2</span>} {...props}>
      <div class="text-sm text-text-secondary">rounds</div>
    </Collapsible>
  ));

// ─── the maps ───

type MapInstance = Parameters<NonNullable<MapSettings['onMapCreated']>>[0];
/** How long a state waits for its map to be made and to settle before it fails. */
const MAP_TIMEOUT_MS = 25_000;
const timeout = <T,>(what: string, p: Promise<T>) =>
  Promise.race([p, new Promise<never>((_, reject) => setTimeout(() => reject(new Error(`${what} within ${MAP_TIMEOUT_MS / 1000} s`)), MAP_TIMEOUT_MS))]);
/** Resolves on the map's first idle: at once if it's already loaded. */
const idle = (map: MapInstance) =>
  timeout("the map didn't settle", new Promise<void>((resolve) => (map.loaded() ? resolve() : map.once('idle', () => resolve()))));

/**
 * A map widget's render and play: fresh services, and the map settings built from them as the shell
 * builds them (D46: their map theme and distance functions ARE the services'); play waits for the
 * map the view made, then for its first idle, then runs `afterIdle`. With `map: false` nothing is waited for.
 */
function onMap(
  view: () => JSX.Element,
  o: {
    options?: MockServicesOptions;
    theme?: Partial<ReturnType<Services['settings']['mapTheme']>>;
    map?: boolean;
    afterIdle?: (map: MapInstance) => Promise<void>;
  } = {},
): Pick<GalleryState, 'render' | 'play'> {
  // Each render waits for a map of its own: a state rendered again in the same tab (Open alone,
  // Back, Open alone) plays on its new, live map, never on the one the last render made.
  let map: Promise<MapInstance> | null = null;
  return {
    render: () => {
      let made: (map: MapInstance) => void = () => {};
      map = new Promise<MapInstance>((resolve) => (made = resolve));
      // The theme goes in with the settings: read, then set, inside render would re-run it (the read is tracked).
      const options = o.theme ? { ...o.options, settings: { ...o.options?.settings, mapTheme: { ...DEFAULT_MAP_THEME, ...o.theme } } } : o.options;
      const { services } = untrack(() => createMockServices(options));
      const { settings } = createMockMapSettings({ onMapCreated: (m) => made(m) });
      const { mapTheme, formatDistance, convertDistance, kmFromDisplay, getDistanceUnitLabel } = services.settings;
      const mapSettings: MapSettings = { ...settings, mapTheme, formatDistance, convertDistance, kmFromDisplay, getDistanceUnitLabel };
      return (
        <ServicesProvider services={services}>
          <MapSettingsProvider settings={mapSettings}>{view()}</MapSettingsProvider>
        </ServicesProvider>
      );
    },
    play:
      o.map === false
        ? undefined
        : async () => {
            if (!map) throw new Error('the state played before it rendered');
            const m = await timeout('no map was made', map);
            await idle(m);
            await o.afterIdle?.(m);
          },
  };
}

const ATOMIUM = { lat: 50.8949, lng: 4.3415 };
const MAP_FIELD: MapField[] = [
  { coord: BG, place: 1, name: 'player-a', points: 120, distanceKm: 651.3 },
  { coord: E, place: 2, name: 'player-b', points: 95, distanceKm: 264.2 },
  { coord: TB, place: 3, name: 'player-c', points: 80, distanceKm: 321.9 },
  { coord: { lat: 50.9413, lng: 6.9583 }, place: 4, name: 'player-d', points: 41.6, distanceKm: 940.4 },
  { coord: { lat: 52.36, lng: 4.8852 }, place: 5, name: 'player-e', points: 12, distanceKm: 999.4 },
  { coord: { lat: 48.6361, lng: -1.5115 }, place: 0, pending: true, name: 'player-f', distanceKm: 588.5 },
];
/** Resolves once the camera has stopped (GamesMap flies to its field's bounds after the first idle) and the map is idle again. */
async function still(map: MapInstance): Promise<void> {
  await settle(100);
  while (map.isMoving()) await timeout('the map kept moving', new Promise<void>((resolve) => map.once('moveend', () => resolve())));
  await idle(map);
}
/**
 * Right-clicks the map's canvas where `at` is, as a person does on Windows: the right button down,
 * up, then the contextmenu event. MapLibre ignores a contextmenu that no mousedown came before
 * (its BlockableMapEventHandler), and turns this one into the map's contextmenu, the pins' layer's
 * too. Tried a few times, re-aimed each time, until `shown` finds the menu.
 */
async function rightClick(map: MapInstance, at: LatLng, shown: () => Element | null | undefined): Promise<void> {
  for (let attempt = 0; attempt < 5; attempt++) {
    await still(map);
    const canvas = map.getCanvas();
    const box = canvas.getBoundingClientRect();
    const p = map.project([at.lng, at.lat]);
    const where = { bubbles: true, cancelable: true, button: 2, clientX: box.left + p.x, clientY: box.top + p.y };
    canvas.dispatchEvent(new MouseEvent('mousedown', { ...where, buttons: 2 }));
    canvas.dispatchEvent(new MouseEvent('mouseup', { ...where, buttons: 0 }));
    canvas.dispatchEvent(new MouseEvent('contextmenu', { ...where, buttons: 0 }));
    await settle(300);
    if (shown()) return;
  }
  throw new Error('the right-click on the map opened no menu');
}
const COMMUNITY_POINTS = [EIFFEL_PT, COLOSSEUM_PT, TOKYO_PT, OPERA_PT];

// ─── the tools' shared pieces: the board's player picker, the World Cup's territory map ───

/** Five players, as the golden cases' (synthetic, D24): a seed hint, an alias, a Cyrillic name, a flag. */
const COMBO_OPTIONS = [
  { key: 'c', label: 'player-c', hint: '#3' },
  { key: 'a', label: 'player-a', aliases: ['Harbour Lights'] },
  { key: 'l', label: 'Лиса' },
  { key: 'f', label: 'player-f 🇫🇷', hint: '(out)' },
  { key: 'b', label: 'player-b' },
];

/** A picker whose value follows its onChange, with room below it for the open list. */
function Combo(props: { value?: string; large?: boolean; color?: string }) {
  const [value, setValue] = createSignal(() => props.value ?? '');
  return (
    <div style={{ 'min-height': '22rem', 'max-width': '22rem' }}>
      <PlayerCombobox options={COMBO_OPTIONS} value={value()} onChange={setValue} large={props.large} color={props.color} ariaLabel="Player" />
    </div>
  );
}
const openCombo = async () => (await find('the picker', () => document.querySelector<HTMLElement>('.lb-combo-trigger'))).click();

/** The golden cases' seeds (public landmarks) and colours (the theme's accents). */
const TERRITORY_SEEDS: LatLng[] = [E, C, SL, OH, TT, { lat: -22.9519, lng: -43.2105 }];
const TERRITORY_COLOURS = [
  theme['accent-blue'],
  theme['accent-purple'],
  theme['accent-green'],
  theme['accent-red'],
  theme['accent-orange'],
  theme['accent-cyan'],
];

export const gallery: GalleryEntry[] = [
  // ─── the pilots: the Fair Draw badges, the warning modals, AddPointModal ───
  {
    id: 'widgets/airgap-badge',
    title: 'AirgapBadge',
    covers: ['AirgapBadge'],
    notes: 'The Fair Draw’s “air-gapped” badge: the round was drawn without the network.',
    frame: 'inline',
    states: [{ id: 'badge', title: 'the badge', golden: 'AirgapBadge', render: () => <AirgapBadge /> }],
  },
  {
    id: 'widgets/entropy-progress',
    title: 'EntropyProgress',
    covers: ['EntropyProgress'],
    notes: 'How far the drand rounds a Fair Draw waits for have come: published by the clock, then fetched.',
    frame: 'block',
    states: [
      {
        id: 'one-round',
        title: 'one round, not fetching',
        golden: 'EntropyProgress one round, not fetching',
        render: () => <EntropyProgress rounds={[ROUND]} nowMs={ROUND_MS + 60_000} />,
      },
      {
        id: 'two-published',
        title: 'five rounds, two published',
        golden: 'EntropyProgress five rounds, two published',
        render: () => <EntropyProgress rounds={FIVE_ROUNDS} nowMs={ROUND_MS + 3000} />,
      },
      {
        id: 'fetching',
        title: 'fetching three of five',
        golden: 'EntropyProgress fetching three of five',
        render: () => <EntropyProgress rounds={FIVE_ROUNDS} nowMs={ROUND_MS} fetching={{ done: 3, total: 5 }} />,
      },
    ],
  },
  {
    id: 'widgets/manual-beacon',
    title: 'ManualBeacon',
    covers: ['ManualBeacon'],
    notes: 'Paste a drand round’s randomness by hand, when the relays can’t be reached.',
    frame: 'block',
    states: [
      {
        id: 'one-round',
        title: 'one round',
        golden: 'ManualBeacon one round',
        render: () => <ManualBeacon rounds={[ROUND]} chainHash={CHAIN_HASH} onVerify={() => {}} />,
      },
      {
        id: 'three-offline',
        title: 'three rounds, offline',
        golden: 'ManualBeacon three rounds, offline',
        render: () => <ManualBeacon rounds={THREE_ROUNDS} chainHash={CHAIN_HASH} onVerify={() => {}} offline />,
      },
      {
        id: 'busy',
        title: 'busy',
        golden: 'ManualBeacon busy',
        render: () => <ManualBeacon rounds={[ROUND]} chainHash={CHAIN_HASH} onVerify={() => {}} busy />,
      },
    ],
  },
  {
    id: 'widgets/add-point-modal',
    title: 'AddPointModal',
    covers: ['AddPointModal'],
    notes: 'Adds a point: at a coordinate the page gives (a map click), or typed in; optionally into list A or B.',
    frame: 'overlay',
    states: [
      {
        id: 'preset',
        title: 'preset: a description',
        golden: 'AddPointModal preset: a description, then Enter',
        render: () => <AddPointModal coordinate={E} onSave={() => {}} onCancel={() => {}} />,
        play: async () => typeInto(await find('the description', () => byPlaceholder(/^e\.g\./)), 'Tower top'),
      },
      {
        id: 'lists',
        title: 'preset with lists: the second list',
        golden: 'AddPointModal preset with lists: the second list',
        render: () => <AddPointModal coordinate={E} showListSelection listAName="North list" listBName="South list" onSave={() => {}} onCancel={() => {}} />,
        play: async () => (await find('South list', () => byText('button', 'South list'))).click(),
      },
      {
        id: 'manual-junk',
        title: 'manual: junk typed, then Add Point',
        golden: 'AddPointModal manual: nothing, junk, then a coordinate',
        render: () => <AddPointModal coordinate={null} manualEntry onSave={() => {}} onCancel={() => {}} />,
        play: async () => {
          typeInto(await find('the coordinate field', () => byPlaceholder(/^40\.7128/)), 'not a place');
          (await find('Add Point', () => byText('button', 'Add Point'))).click();
        },
      },
    ],
  },
  {
    id: 'widgets/backend-suggestion-modal',
    title: 'BackendSuggestionModal',
    covers: ['BackendSuggestionModal'],
    notes: 'Suggests a faster backend before a big midpoint run: Delusional, and WebGPU where the browser has it.',
    frame: 'overlay',
    states: [
      {
        id: 'without-webgpu',
        title: 'without WebGPU',
        golden: 'BackendSuggestionModal desktop: switch',
        render: () => <BackendSuggestionModal isOpen combinations={640} onSwitchDelusional={() => {}} onDismiss={() => {}} />,
      },
      {
        id: 'with-webgpu',
        title: 'with WebGPU',
        golden: 'BackendSuggestionModal desktop, with WebGPU: switch',
        render: () => <BackendSuggestionModal isOpen combinations={640} onSwitchDelusional={() => {}} onSwitchGpu={() => {}} onDismiss={() => {}} />,
      },
    ],
  },
  {
    id: 'widgets/voronoi-warning-modal',
    title: 'VoronoiWarningModal',
    covers: ['VoronoiWarningModal'],
    notes: 'Asks before drawing Voronoi cells over a dataset past useVoronoiGate’s threshold.',
    frame: 'overlay',
    states: [
      {
        id: 'open',
        title: 'open',
        golden: 'VoronoiWarningModal desktop: never mind',
        render: () => (
          <VoronoiWarningModal
            gate={{ active: () => false, request: () => {}, warningOpen: () => true, acceptWarning: () => {}, dismissWarning: () => {}, pointCount: () => 750 }}
          />
        ),
      },
    ],
  },

  // ─── the target widgets ───
  {
    id: 'widgets/coordinate-input',
    title: 'CoordinateInput',
    covers: ['CoordinateInput'],
    notes: 'A coordinate field with an optional “pick on the map” button, coloured while picking.',
    frame: 'block',
    states: [
      {
        id: 'label-and-pick',
        title: 'with a label and the pick button',
        golden: 'CoordinateInput with a label and the pick button',
        render: () => <CoordinateInput value={EIFFEL} label="Target" placeholder="where?" onInput={() => {}} onPickModeToggle={() => {}} />,
      },
      {
        id: 'picking-red',
        title: 'picking, red',
        golden: 'CoordinateInput picking, red',
        render: () => <CoordinateInput value="" onInput={() => {}} isPickMode pickModeColor="red" onPickModeToggle={() => {}} />,
      },
      {
        id: 'no-pick-button',
        title: 'without the pick button',
        golden: 'CoordinateInput without the pick button',
        render: () => <CoordinateInput value="" onInput={() => {}} showPickButton={false} onPickModeToggle={() => {}} />,
      },
    ],
  },
  {
    id: 'widgets/target-card',
    title: 'TargetCard',
    covers: ['TargetCard', 'ProvenanceBar'],
    notes:
      'The targets: chips, a smart input that takes a coordinate, a pasted message, a recent target or a game’s round, and Point / Line / Circle. ProvenanceBar is its strip for a round it came from.',
    frame: 'block',
    states: [
      {
        id: 'circle-miles',
        title: 'modes: the circle’s radius in miles',
        golden: "TargetCard modes: the circle's radius in miles",
        render: multi({ targets: [{ input: EIFFEL }], modes: true, mode: 'circle', radius: 500 }, { settings: { distanceUnit: 'miles' } }),
      },
      {
        id: 'dropdown',
        title: 'multi: the dropdown open, three pasted',
        golden: 'TargetCard multi: the dropdown, keyboard and outside presses',
        // A phone has no field in the card, only a tap target and the overlay (the next state).
        widths: ['desktop'],
        render: multi({ targets: [{ input: EIFFEL }, { input: COLOSSEUM }], bulk: true }),
        play: async () => {
          const input = await targetInput();
          input.click();
          pasteInto(input, message([TOWER_BRIDGE, BRANDENBURG, TOKYO_TOWER]));
          await find('the dropdown', () => document.querySelector('.z-\\[9999\\]'));
        },
      },
      {
        id: 'phone-overlay',
        title: 'phone: the overlay, a coordinate typed',
        golden: 'TargetCard phone: the overlay, a coordinate typed',
        widths: ['phone'],
        render: multi({}),
        play: async (root) => {
          (await find('the tap target', () => root.querySelector<HTMLElement>('[role="button"]'))).click();
          typeInto(await targetInput(), COLOSSEUM);
          await settle();
        },
      },
      {
        id: 'provenance-game-round',
        title: 'ProvenanceBar alone: a saved game round, its rounds arrived',
        golden: 'TargetCard provenance: a saved game round steps on its own',
        render: withServices(() => <ProvenanceHost provenance={API_PROVENANCE} />, { signedInAs: 'member' }),
        play: async () => void (await find('the previous round’s button', () => byTitle('Previous round (R3)'))),
      },
      {
        id: 'provenance-edited',
        title: 'ProvenanceBar in the card: edited since the import',
        golden: 'TargetCard provenance: edited since the import',
        render: multi(
          { targets: [{ input: '44.8584, 6.2945' }, { input: EIFFEL }], bulk: true, round: true, provenance: API_PROVENANCE },
          { signedInAs: 'member' },
        ),
        play: () => settle(300),
      },
    ],
  },

  // ─── the data-source widgets ───
  {
    id: 'widgets/data-source-picker',
    title: 'DataSourcePicker',
    covers: ['DataSourcePicker'],
    notes: 'One search over the tracker’s players, the community CSVs and the CSV editor’s datasets, with recents; a loaded one shows as a chip.',
    frame: 'block',
    states: [
      {
        id: 'restored-chip',
        title: 'a player restored (the chip)',
        golden: 'DataSourcePicker restores: a player',
        render: withServices(() => <DataSourcePicker storageKey="r" onDataLoaded={() => {}} />, {
          storage: selection('r', { mode: 'user', discordId: 'tracker:player-b', userName: 'player-b' }),
        }),
        play: () => settle(200),
      },
      {
        id: 'browse-signed-in',
        title: 'browse, signed in (the list-only CSV too)',
        golden: 'DataSourcePicker browse: signed in, the list-only CSV too',
        widths: ['desktop'],
        render: withServices(() => <DataSourcePicker onDataLoaded={() => {}} />, { signedInAs: 'host' }),
        play: async () => {
          (await pickerInput()).focus();
          await listRow('player-a');
          await settle(200);
        },
      },
      {
        id: 'phone-overlay',
        title: 'phone: the overlay, a search',
        golden: 'DataSourcePicker phone: the overlay, a search, a row',
        widths: ['phone'],
        render: withServices(() => <DataSourcePicker storageKey="p" onDataLoaded={() => {}} />),
        play: async (root) => {
          (await find('the tap target', () => root.querySelector<HTMLElement>('div[role="button"]'))).click();
          typeInto(await pickerInput(), 'harb');
          await listRow('Harbours');
        },
      },
    ],
  },
  {
    id: 'widgets/user-search',
    title: 'UserSearch',
    covers: ['UserSearch'],
    notes: 'A search over the tracker’s players, and the community CSVs under them when a page passes some.',
    frame: 'block',
    states: [
      {
        id: 'community',
        title: 'community CSVs under their players',
        golden: 'UserSearch: community CSVs under their players, and alone',
        render: withServices(() => <UserSearch onSelect={() => {}} communityEntries={COMMUNITY} onSelectCommunity={() => {}} />),
        play: async (root) => {
          const input = await find('the search', () => root.querySelector<HTMLElement>('input'));
          input.focus();
          typeInto(input, 'player');
          await listRow('player-b');
        },
      },
      {
        id: 'nothing-imported',
        title: 'nothing imported',
        golden: 'UserSearch: nothing imported',
        render: withServices(() => <UserSearch onSelect={() => {}} />, { trackerImportedAt: null }),
        play: async (root) => {
          const input = await find('the search', () => root.querySelector<HTMLElement>('input'));
          input.focus();
          typeInto(input, 'zz');
          await find('the import link', () => byText('a', 'Go to import →'));
        },
      },
      {
        id: 'loading',
        title: 'the list still loading',
        golden: 'UserSearch: the list is slow',
        render: withServices(() => <UserSearch onSelect={() => {}} />, {}, neverAnswering),
        play: async (root) => {
          (await find('the search', () => root.querySelector<HTMLElement>('input'))).focus();
          await settle(100);
        },
      },
    ],
  },
  {
    id: 'widgets/tracker-paused-notice',
    title: 'TrackerPausedNotice',
    covers: ['TrackerPausedNotice'],
    notes: 'Shown when the tracker’s data is over a day old and nobody is signed in to refresh it. Fresh data, or a sign-in, shows nothing.',
    frame: 'block',
    states: [
      {
        id: 'mock',
        title: 'signed out, on the mock (sign-in disabled)',
        golden: 'TrackerPausedNotice: signed out, on the mock (sign-in disabled)',
        render: withServices(() => <TrackerPausedNotice class="m-2 mb-1" />, { trackerImportedAt: MOCK_EPOCH - 2 * DAY }),
      },
      {
        id: 'real-backend',
        title: 'signed out, a real backend (sign-in works)',
        golden: 'TrackerPausedNotice: signed out, a real backend (sign-in works)',
        render: withServices(
          () => <TrackerPausedNotice />,
          { trackerImportedAt: MOCK_EPOCH - 2 * DAY },
          (s) => ({ ...s, api: { ...s.api, kind: 'worker' } }),
        ),
      },
    ],
  },
  {
    id: 'widgets/polygon-filter',
    title: 'PolygonFilter',
    covers: ['PolygonFilter'],
    notes: 'Keeps the points inside (or outside) a GeoJSON, KML or My Maps file’s polygons: a one-line row that opens.',
    frame: 'block',
    states: [
      { id: 'off', title: 'off: the row', golden: 'PolygonFilter off: the row, opened and closed', render: polygonRow({}) },
      {
        id: 'on-counts',
        title: 'on: inside three, with counts',
        golden: 'PolygonFilter on: inside three, with counts',
        render: polygonRow({ polygons: 3 }, [999, 214]),
      },
      {
        id: 'opened',
        title: 'on: opened',
        golden: 'PolygonFilter on: opened, the mode switched, replaced, cleared',
        render: polygonRow({ polygons: 3, fileName: 'a-long-file-name-for-the-areas.kml' }, [40, 12]),
        play: async (root) => (await find('the row', () => root.querySelector<HTMLElement>('button'))).click(),
      },
    ],
  },

  // ─── the results ───
  {
    id: 'widgets/leaderboard',
    title: 'Leaderboard',
    covers: ['Leaderboard'],
    notes: 'The list a page’s results go in: resizable on a desktop (its height remembered), natural height on a phone, with “show more”.',
    frame: 'fill',
    states: [
      {
        id: 'defaults',
        title: 'the defaults',
        golden: 'Leaderboard: the defaults',
        widths: ['desktop'],
        render: withServices(() => <Board>{pointItems()}</Board>),
      },
      {
        id: 'show-more',
        title: 'show more, when there is more and a handler',
        golden: 'Leaderboard: show more, when there is more and a handler',
        widths: ['desktop'],
        render: withServices(() => (
          <Board totalCount={45} visibleCount={20} showMore>
            {pointItems()}
          </Board>
        )),
      },
      {
        id: 'phone',
        title: 'on a phone: natural height, no handle',
        golden: 'Leaderboard: on a phone, natural height and no handle',
        widths: ['phone'],
        render: withServices(() => <Board>{pointItems()}</Board>),
      },
    ],
  },
  {
    id: 'widgets/leaderboard-item-point',
    title: 'LeaderboardItemPoint',
    covers: ['LeaderboardItemPoint'],
    notes: 'A point’s row: its description, place or coordinates, the distance, and the details when expanded.',
    frame: 'block',
    states: [
      {
        id: 'kinds',
        title: 'each kind of point, the first expanded',
        golden: 'LeaderboardItemPoint: each kind of point, highlighted and expanded one by one',
        render: withServices(() => <Board>{pointItems()}</Board>),
        play: expandRow(0),
      },
      {
        id: 'entity-multi-blue',
        title: 'an entity, a multi-target badge, blue',
        golden: 'LeaderboardItemPoint: with an entity, a multi-target badge, blue, one highlighted',
        render: withServices(() => (
          <Board accentColor="blue" highlightCount={1}>
            {pointItems(PLAYER_A, true)}
          </Board>
        )),
      },
      {
        id: 'miles-orange',
        title: 'in miles, entity orange, one selected',
        golden: 'LeaderboardItemPoint: in miles, entity orange, a selection to start with',
        render: withServices(
          () => (
            <Board accentColor="orange" selected={3}>
              {pointItems(PLAYER_B)}
            </Board>
          ),
          { settings: { distanceUnit: 'miles' } },
        ),
      },
    ],
  },
  {
    id: 'widgets/leaderboard-item-midpoint',
    title: 'LeaderboardItemMidpoint',
    covers: ['LeaderboardItemMidpoint'],
    notes: 'A pair’s row: the midpoint between two points, its distance to the target and the pair’s distance apart.',
    frame: 'block',
    states: [
      {
        id: 'pairs',
        title: 'three pairs, the first expanded',
        golden: 'LeaderboardItemMidpoint: three pairs, expanded one by one',
        render: withServices(() => <Board highlightCount={2}>{midpointItems()}</Board>),
        play: expandRow(0),
      },
      {
        id: 'team-multi-miles',
        title: 'a team, multi-target, blue, in miles',
        golden: 'LeaderboardItemMidpoint: a team, multi-target, blue, in miles',
        render: withServices(() => <Board accentColor="blue">{midpointItems(TEAM, true)}</Board>, { settings: { distanceUnit: 'miles' } }),
      },
    ],
  },
  {
    id: 'widgets/leaderboard-item-group',
    title: 'LeaderboardItemGroup',
    covers: ['LeaderboardItemGroup'],
    notes: 'A group member’s row: the group’s colour and name, the member (or “unnamed”), and the point.',
    frame: 'block',
    states: [
      {
        id: 'members',
        title: 'named and unnamed members, one expanded, multi-target',
        golden: 'LeaderboardItemGroup: named and unnamed members, expanded, multi-target',
        render: withServices(() => {
          const groupMember = (name: string) => ({ id: `m-${name || 'none'}`, name, enabled: true, data: { source: null, name, points: [] } });
          const one = { id: 'g1', name: 'Group One', color: '#e11d48', members: [] };
          const two = { id: 'g2', name: 'Group Two', color: '#0ea5e9', members: [] };
          const p = points();
          return (
            <Board accentColor="orange" highlightCount={1}>
              <LeaderboardItemGroup index={0} group={one} member={groupMember('player-a')} point={p[0]} distance={0.4321} getCachedLocation={locate} />
              <LeaderboardItemGroup
                index={1}
                group={two}
                member={groupMember('')}
                point={p[3]}
                distance={345.6}
                getCachedLocation={locate}
                isMultiTarget
                matchedTargetIndex={1}
              />
              <LeaderboardItemGroup
                index={2}
                group={one}
                member={groupMember('player-c')}
                point={p[2]}
                distance={12.345}
                getCachedLocation={locate}
                isMultiTarget
              />
            </Board>
          );
        }),
        // The board keeps one row open: the third, multi-target like the second but with no target matched.
        play: expandRow(2),
      },
    ],
  },
  {
    id: 'widgets/point-detail-row',
    title: 'PointDetailRow',
    covers: ['PointDetailRow'],
    notes: 'One point in an expanded row: a label, its description (a picture when it links one), the place and the coordinates.',
    frame: 'block',
    states: [
      {
        id: 'fields',
        title: 'every field and a picture; only the coordinates',
        golden: 'PointDetailRow: every field, an image, and only the coordinates',
        render: () => (
          <div class="text-xs">
            <PointDetailRow label="Midpoint" description="Eiffel Tower" location="🇫🇷 France, Paris" lat={E.lat} lng={E.lng} dotColor="#e11d48" />
            <PointDetailRow description={photoUrl()} location="🇬🇧 United Kingdom, London" lat={TB.lat} lng={TB.lng} dotColor="#0ea5e9" />
            <PointDetailRow description={pageLink('/round/4')} lat={OH.lat} lng={OH.lng} dotColor="#84cc16" />
            <PointDetailRow lat={-0.000001} lng={179.9999999} dotColor="#f472b6" />
          </div>
        ),
      },
    ],
  },
  {
    id: 'widgets/simulator-content',
    title: 'SimulatorContent',
    covers: ['SimulatorContent'],
    notes: 'The Simulator’s body: a tab per simulation, its input and Run, the progress, then each result type’s table.',
    frame: 'block',
    states: [
      {
        id: 'tabs',
        title: 'the tabs, the input and the run button',
        golden: 'SimulatorContent: the tabs, the input and the run button',
        render: simulator({}),
      },
      {
        id: 'running',
        title: 'running, with its progress',
        golden: 'SimulatorContent: running, with its progress, then the results',
        render: simulator({ tpg: TPG_RESULTS, input: 200, simulating: true, progress: 42 }),
      },
      {
        id: 'every-result',
        title: 'every result at once, each block its own export',
        golden: 'SimulatorContent: every result at once, each block its own export',
        render: simulator({
          tpg: TPG_RESULTS.slice(0, 1),
          coverage: COVERAGE_RESULTS,
          distance: DISTANCE_RESULTS.slice(0, 1),
          gauntlet: GAUNTLET_RESULTS.slice(0, 1),
          land: 512,
          header: true,
        }),
      },
    ],
  },
  {
    id: 'widgets/simulator-card',
    title: 'SimulatorCard',
    covers: ['SimulatorCard'],
    notes: 'SimulatorContent in a collapsible Card, its fold remembered.',
    frame: 'block',
    states: [
      {
        id: 'open',
        title: 'the defaults, open, gauntlet results',
        golden: 'SimulatorCard: the defaults, folded and opened (remembered)',
        render: simulator({ gauntlet: GAUNTLET_RESULTS, type: 'gauntlet', card: {} }),
      },
      {
        id: 'folded',
        title: 'its own title, folded by default',
        golden: 'SimulatorCard: its own title and key, folded by default',
        render: simulator({
          distance: DISTANCE_RESULTS,
          land: 3,
          type: 'distance',
          card: { title: 'Head to head', storageKey: 'sim-test', defaultCollapsed: true },
        }),
      },
    ],
  },
  {
    id: 'widgets/import-modal',
    title: 'ImportModal',
    covers: ['ImportModal'],
    notes: 'What a shared link carries, section by section, to apply or leave: targets, players, the map’s view and layers, the scoring.',
    frame: 'overlay',
    states: [
      { id: 'every-section', title: 'every section', golden: 'ImportModal: every section, some unchecked, applied', render: importModal(FULL_STATE) },
      {
        id: 'lines-many-players',
        title: 'points and lines; many players and names',
        golden: 'ImportModal: points and lines; many players and names',
        widths: ['desktop'],
        render: importModal({
          targets: {
            type: 'l',
            entries: [
              [48.8584, 2.2945, 41.8902, 12.4922],
              [51.5055, -0.0754],
            ],
          },
          players: names(13).map((name) => ({ name, points: [E] })),
          playerNames: names(14),
          layers: { voronoi: true },
        }),
      },
      {
        id: 'phone',
        title: 'on a phone: a circle and the satellite style',
        golden: 'ImportModal: on a phone',
        widths: ['phone'],
        render: importModal({
          targets: { type: 'c', entries: [[-33.8568, 151.2153, 12.345]] },
          view: { lat: -33.8568, lng: 151.2153, zoom: 11 },
          style: 'satellite',
        }),
      },
    ],
  },

  // ─── the Datasets ───
  {
    id: 'widgets/datasets-players',
    title: 'DatasetsPlayers',
    covers: ['DatasetsPlayers'],
    notes: 'A page’s players: a card each, and one smart input that searches, takes a pasted Discord thread or a list of names.',
    frame: 'block',
    states: [
      {
        id: 'three-players',
        title: 'three players, the counts and the cards',
        golden: 'DatasetsPlayers: three players, the counts and the cards',
        render: playersCard({ players: threePlayers }),
      },
      {
        id: 'paste-names',
        title: 'paste: names, one unmatched',
        golden: 'DatasetsPlayers paste: names, one unmatched; while matching, then added',
        widths: ['desktop'],
        render: playersCard(),
        play: async () => {
          const input = await find('the smart input', () => byPlaceholder('Add player — search, or paste a thread / name list'));
          input.focus();
          pasteInto(input, 'player-a\nplayer-c\nzzqx');
          await smartRow('Add 2 matched players');
        },
      },
      {
        id: 'phone-overlay',
        title: 'phone: the overlay, a search',
        golden: 'DatasetsPlayers phone: the overlay, a search, a row',
        widths: ['phone'],
        render: playersCard({ players: threePlayers }),
        play: async (root) => {
          (await find('the tap target', () => [...root.querySelectorAll<HTMLElement>('div[role="button"]')].at(-1))).click();
          typeInto(await find('the overlay’s field', () => byPlaceholder('Add player — search, or paste a thread / name list')), 'player-c');
          await smartRow('player-c');
        },
      },
    ],
  },
  {
    id: 'widgets/datasets-teams',
    title: 'DatasetsTeams',
    covers: ['DatasetsTeams'],
    notes: 'A page’s teams of two: a card each with both players’ pickers, and a smart input that takes pasted rows of two names.',
    frame: 'block',
    states: [
      {
        id: 'two-teams',
        title: 'two teams, the counts and the cards',
        golden: 'DatasetsTeams: two teams, the counts and the cards',
        render: teamsCard({ teams: twoTeams }),
      },
      {
        id: 'paste-rows',
        title: 'paste: four rows, one unmatched',
        golden: 'DatasetsTeams paste: four rows, one unmatched',
        widths: ['desktop'],
        render: teamsCard(),
        play: async () => {
          const input = await find('the smart input', () => byPlaceholder('Add team — paste rows (two names each)'));
          input.focus();
          pasteInto(input, 'player-a\tplayer-b\nplayer-c\tplayer-d\nplayer-b\tzzqx\nplayer-d\tplayer-a');
          await smartRow('Add 3 teams');
        },
      },
      {
        id: 'phone-overlay',
        title: 'phone: the overlay',
        golden: 'DatasetsTeams phone: the overlay and the blank team',
        widths: ['phone'],
        render: teamsCard({ teams: twoTeams }),
        play: async (root) => {
          (await find('the tap target', () => [...root.querySelectorAll<HTMLElement>('div[role="button"]')].at(-1))).click();
          await smartRow('Add a blank team');
        },
      },
    ],
  },
  {
    id: 'widgets/entity-card',
    title: 'EntityCard',
    covers: ['EntityCard'],
    notes: 'The card around one player or team in the Datasets cards: its colour, name and summary, a fold and a remove button.',
    frame: 'block',
    states: [
      {
        id: 'collapsed',
        title: 'collapsed, a summary',
        golden: 'EntityCard: collapsed, a summary; toggled, removed (the toggle not)',
        render: () => (
          <EntityCard name="player-a" color={getColor(3)} summary="12 pts" isCollapsed onToggle={() => {}} onRemove={() => {}}>
            <p>the card’s body</p>
          </EntityCard>
        ),
      },
      {
        id: 'open',
        title: 'open, no summary',
        golden: 'EntityCard: open, no summary',
        render: () => (
          <EntityCard name="player-a" color={getColor(3)} isCollapsed={false} onToggle={() => {}} onRemove={() => {}}>
            <p class="text-sm text-text-secondary">the card’s body</p>
          </EntityCard>
        ),
      },
    ],
  },
  {
    id: 'widgets/team-management-modal',
    title: 'TeamManagementModal',
    covers: ['TeamManagementModal'],
    notes: 'The groups of a Closest competition: a sheet import with its preview, then each team’s members and their data sources.',
    frame: 'overlay',
    states: [
      {
        id: 'no-teams',
        title: 'no teams yet, the import open',
        golden: 'TeamManagementModal: no teams yet, the import open; closed by its ×',
        render: teamModal(),
      },
      {
        id: 'members',
        title: 'two teams, a member’s data source open',
        golden: 'TeamManagementModal members: the label case, each source’s current dataset',
        widths: ['desktop'],
        render: teamModal({ groups: twoGroups }),
        play: async () => {
          (await memberButton('player-a', 'Expand to change data source')).click();
          (await memberButton('Player F', 'Expand to change data source')).click();
          await settle(200);
        },
      },
      {
        id: 'phone',
        title: 'phone: the sheet and the teams',
        golden: 'TeamManagementModal phone: the sheet and the teams',
        widths: ['phone'],
        render: teamModal({ groups: twoGroups }),
        play: async () => {
          (await memberButton('player-a', 'Expand to change data source')).click();
          await settle(200);
        },
      },
    ],
  },

  // ─── the community cards ───
  {
    id: 'widgets/community-csv-card',
    title: 'CommunityCsvCard',
    covers: ['CommunityCsvCard'],
    notes: 'A community CSV in a list: whose, how many points where, when it changed, who sees it, and its server for those in it.',
    frame: 'block',
    states: [
      {
        id: 'public',
        title: 'a public CSV, signed out (its server not shown)',
        golden: 'CommunityCsvCard: a public CSV, signed out (its server not shown)',
        render: withServices(() => <CommunityCsvCard meta={csvMeta({ server: 'guild-a' })} />),
      },
      {
        id: 'your-server',
        title: 'tagged with a server you are in (its chip)',
        golden: 'CommunityCsvCard: tagged with a server you are in',
        render: withServices(() => <CommunityCsvCard meta={csvMeta({ server: 'guild-a' })} />, { signedInAs: 'member' }),
      },
      {
        id: 'yours',
        title: 'yours, private, with View and Use',
        golden: 'CommunityCsvCard: yours, private, with View and Use',
        render: withServices(
          () => (
            <CommunityCsvCard
              meta={csvMeta({ discord_id: CAST.owner.id, display_name: 'Player A', visibility: 'private', point_count: 3 })}
              isOwn
              onView={() => {}}
              onUse={() => {}}
            />
          ),
          { signedInAs: 'owner' },
        ),
      },
    ],
  },
  {
    id: 'widgets/disclaimer-banner',
    title: 'DisclaimerBanner',
    covers: ['DisclaimerBanner'],
    notes: 'The community CSVs’ note: they’re the players’ own, shared as they are.',
    frame: 'block',
    states: [{ id: 'banner', title: 'the banner', golden: 'DisclaimerBanner: the banner', render: withServices(() => <DisclaimerBanner />) }],
  },
  {
    id: 'widgets/publish-from-editor-picker',
    title: 'PublishFromEditorPicker',
    covers: ['PublishFromEditorPicker'],
    notes: 'My CSV’s way in: pick one of the CSV editor’s datasets to publish, checked as a community CSV first.',
    frame: 'block',
    states: [
      {
        id: 'datasets',
        title: 'the datasets',
        golden: 'PublishFromEditorPicker: the datasets',
        render: withServices(() => <PublishFromEditorPicker onPick={() => {}} />),
      },
      {
        id: 'none',
        title: 'no datasets yet, and the editor link',
        golden: 'PublishFromEditorPicker: no datasets yet, and the editor link',
        render: withServices(() => <PublishFromEditorPicker onPick={() => {}} />, { datasets: [] }),
      },
      {
        id: 'refused',
        title: 'one the CSV check refuses',
        golden: 'PublishFromEditorPicker: one the CSV check refuses, then a good one',
        render: withServices(() => <PublishFromEditorPicker onPick={() => {}} />, { datasets: [OFF_THE_MAP, COASTS] }),
        play: async () => {
          (await find('Off the map', () => all('button').find((b) => b.querySelector('div.text-sm')?.textContent === 'Off the map'))).click();
          await settle(200);
        },
      },
    ],
  },
  {
    id: 'widgets/server-select',
    title: 'ServerSelect',
    covers: ['ServerSelect'],
    notes:
      'The picker for a TPG Discord server: it offers only the servers you’re in, so it’s empty until you sign in. It has no look of its own: bare, as the golden cases render it, a light browser <select>; on a page, the class the page passes (My CSV’s, the third state).',
    frame: 'block',
    states: [
      {
        id: 'two-servers',
        title: 'two servers, none chosen',
        golden: 'ServerSelect: two servers, none chosen',
        render: withServices(() => <ServerSelect value={undefined} onChange={() => {}} />, { signedInAs: 'owner' }),
      },
      {
        id: 'signed-out',
        title: 'signed out',
        golden: 'ServerSelect: signed out',
        render: withServices(() => <ServerSelect value={null} onChange={() => {}} />),
      },
      {
        id: 'my-csv',
        title: 'a none choice and a value, with My CSV’s class',
        golden: 'ServerSelect: with a none choice and a value',
        render: withServices(() => <ServerSelect class={MY_CSV_SELECT_CLASS} value="guild-a" noneLabel="No server" onChange={() => {}} />, {
          signedInAs: 'owner',
        }),
      },
    ],
  },
  {
    id: 'widgets/visibility-badge',
    title: 'VisibilityBadge',
    covers: ['VisibilityBadge'],
    notes: 'Who sees a community CSV, as a badge: public, private (“just me”) or a list; small and medium.',
    frame: 'inline',
    states: [
      {
        id: 'each',
        title: 'public, private, list; sm and md',
        golden: 'VisibilityBadge: private, md',
        render: withServices(() => (
          <div class="flex flex-wrap items-center gap-2">
            <VisibilityBadge visibility="public" />
            <VisibilityBadge visibility="private" />
            <VisibilityBadge visibility="list" />
            <VisibilityBadge visibility="private" size="md" />
            <VisibilityBadge visibility="list" size="md" />
          </div>
        )),
      },
    ],
  },
  {
    id: 'widgets/visibility-panel',
    title: 'VisibilityPanel',
    covers: ['VisibilityPanel'],
    notes: 'My CSV’s “who can see it”: folded to a summary, open to choose public, just me or specific people.',
    frame: 'block',
    states: [
      {
        id: 'public',
        title: 'public, folded',
        golden: 'VisibilityPanel: public, folded',
        render: withServices(() => visibilityPanel({ visibility: 'public' })),
      },
      {
        id: 'shared-opened',
        title: 'shared with two, opened',
        golden: 'VisibilityPanel: shared with two, opened and folded again',
        render: withServices(() => visibilityPanel({ visibility: 'list', allowed: [CAST.owner.id, CAST.host.id] })),
        play: async (root) => (await find('the header', () => root.querySelector<HTMLElement>('button[aria-expanded]'))).click(),
      },
      {
        id: 'error',
        title: 'an error shown while folded',
        golden: 'VisibilityPanel: an error shown while folded',
        render: withServices(() => visibilityPanel({ visibility: 'private', saveError: 'Network error — try again.' })),
      },
    ],
  },
  {
    id: 'widgets/share-link-button',
    title: 'ShareLinkButton',
    covers: ['ShareLinkButton'],
    notes: 'Shares the page’s link through the share sheet where there is one, else copies it. The states stub navigator.share and the clipboard.',
    frame: 'inline',
    states: [
      {
        id: 'copy-link',
        title: 'copy link (no navigator.share)',
        golden: 'ShareLinkButton: without navigator.share: copy link',
        setup: () => stubShare('none'),
        render: withServices(() => <ShareLinkButton />),
      },
      {
        id: 'copied',
        title: '“Link copied”',
        golden: 'ShareLinkButton: "Link copied" still showing at 1.9 s, gone after 2 s',
        setup: () => stubShare('none'),
        render: withServices(() => <ShareLinkButton />),
        play: async (root) => {
          (await find('the button', () => root.querySelector<HTMLElement>('button'))).click();
          await settle();
        },
      },
      {
        id: 'label-and-class',
        title: 'a link, a title, a label and a class',
        golden: 'ShareLinkButton: a link, a title, a label and a class',
        setup: () => stubShare('ok'),
        render: withServices(() => (
          <div class="w-64">
            <ShareLinkButton url={pageLink('/board/spring-cup')} title="Spring Cup" label="Send the board" class="w-full" />
          </div>
        )),
      },
    ],
  },

  // ─── the Games cards ───
  {
    id: 'widgets/avatar',
    title: 'Avatar',
    covers: ['Avatar'],
    notes: 'Initials on a colour kept per player id. It never fetches a Discord photo.',
    frame: 'inline',
    states: [
      {
        id: 'sizes',
        title: 'a name, one word, a blank name; three sizes',
        golden: 'Avatar: a name, the default size',
        render: withServices(() => (
          <div class="flex items-center gap-3">
            <Avatar name="Player A" id={CAST.owner.id} />
            <Avatar name="player-b" id={CAST.member.id} size={52} class="ring-2" />
            <Avatar name="   " id="id-x" size={24} />
          </div>
        )),
      },
    ],
  },
  {
    id: 'widgets/live-and-soon-badges',
    title: 'LiveBadge and SoonBadge',
    covers: ['LiveBadge', 'SoonBadge'],
    notes: 'A live round’s pulsing badge, and the “soon” one.',
    frame: 'inline',
    states: [
      {
        id: 'live',
        title: 'LiveBadge: the default, and a label',
        golden: 'LiveBadge: the default',
        render: withServices(() => (
          <div class="flex items-center gap-2">
            <LiveBadge />
            <LiveBadge label="Round 4 live" />
          </div>
        )),
      },
      { id: 'soon', title: 'SoonBadge', golden: 'SoonBadge: with and without a class', render: withServices(() => <SoonBadge />) },
    ],
  },
  {
    id: 'widgets/submission-tag',
    title: 'SubmissionTag',
    covers: ['SubmissionTag'],
    notes: 'Whether you’ve submitted this round: submitted, missing, or nothing to say.',
    frame: 'inline',
    states: [
      {
        id: 'each',
        title: 'submitted, missing, none',
        golden: 'SubmissionTag: submitted',
        render: withServices(() => (
          <div class="flex items-center gap-2">
            <SubmissionTag status="submitted" />
            <SubmissionTag status="missing" />
            <SubmissionTag status="none" />
          </div>
        )),
      },
    ],
  },
  {
    id: 'widgets/stat-and-format-chip',
    title: 'Stat and FormatChip',
    covers: ['Stat', 'FormatChip'],
    notes: 'A number with its label, as the Games pages’ headers show them; and a competition format’s chip.',
    frame: 'block',
    states: [
      {
        id: 'each',
        title: 'a number, a string, an element; FormatChip',
        golden: 'Stat: a number, a string, an element; FormatChip',
        render: withServices(() => (
          <div class="flex flex-wrap items-center gap-6">
            <Stat value={12} label="Rounds" />
            <Stat value="player-a" label="Leader" />
            <Stat value={<em>soon</em>} label="Next" />
            <Stat value={0} label="Players" />
            <FormatChip label="Gauntlet" />
          </div>
        )),
      },
    ],
  },
  {
    id: 'widgets/overview-card',
    title: 'OverviewCard',
    covers: ['OverviewCard'],
    notes: 'A card on the Games overview: a link to a game, board or page, with its format, meta, a badge, a strip and a footer.',
    frame: 'block',
    states: [
      {
        id: 'internal',
        title: 'an internal link with meta, a badge and a footer',
        golden: 'OverviewCard: an internal link with meta, a badge and a footer',
        render: withServices(() => (
          <div class="max-w-sm">
            <OverviewCard
              href="/games/worldcup"
              accent="#e11d48"
              title="World Cup"
              format="Forecast"
              meta="48 teams"
              badge={<LiveBadge />}
              strip={<div class="text-xs text-text-secondary">strip</div>}
              footer={<div class="text-xs text-text-muted">footer</div>}
            />
          </div>
        )),
      },
      {
        // Its golden case's id spells out its link, which this runtime file may not (D44).
        id: 'external',
        title: 'an external link',
        render: withServices(() => (
          <div class="max-w-sm">
            <OverviewCard
              href={pageLink('/board/open-cup')}
              accent={theme['accent-blue']}
              title="Open Cup"
              format="Standard"
              strip={<div class="text-xs text-text-secondary">strip</div>}
            />
          </div>
        )),
      },
    ],
  },
  {
    id: 'widgets/game-card',
    title: 'GameCard',
    covers: ['GameCard'],
    notes: 'A game on the Games page: seasons, rounds and players, its live round, and whether you’ve submitted.',
    frame: 'block',
    states: [
      {
        id: 'live-round',
        title: 'a game with a live round',
        golden: 'GameCard: a game with a live round',
        render: withServices(() => (
          <div class="max-w-sm">
            <GameCard game={GAME} seasons={2} rounds={14} active={LIVE} players={37} season={2} />
          </div>
        )),
      },
      {
        id: 'region-accent-format',
        title: 'a region label, an accent and a format',
        golden: 'GameCard: a region label, an accent and a format',
        render: withServices(() => (
          <div class="max-w-sm">
            <GameCard
              game={{ ...GAME, id: 9, name: 'States TPG', admDivisionName: 'State' }}
              seasons={3}
              rounds={30}
              active={null}
              players={12}
              accent={theme['accent-cyan']}
              format="Gauntlet"
            />
          </div>
        )),
      },
      {
        id: 'missing-in-a-state',
        title: 'not submitted, a live round in a state',
        golden: 'GameCard: not submitted, a live round in a state',
        render: withServices(() => (
          <div class="max-w-sm">
            <GameCard
              game={GAME}
              seasons={2}
              rounds={14}
              active={round(5, 'US-OR', { ongoing: true, endTs: null })}
              players={0}
              submission="missing"
              season={0}
            />
          </div>
        )),
      },
    ],
  },
  {
    id: 'widgets/season-card',
    title: 'SeasonCard',
    covers: ['SeasonCard'],
    notes: 'A season of a game: its rounds, and its winner, or who leads while it’s live.',
    frame: 'block',
    states: [
      {
        id: 'finished',
        title: 'a finished season and its winner',
        golden: 'SeasonCard: a finished season and its winner',
        render: withServices(() => (
          <div class="max-w-sm">
            <SeasonCard href="/games/7/seasons/1" season={1} rounds={12} active={false} winner={WINNER} />
          </div>
        )),
      },
      {
        id: 'live',
        title: 'live, who is in the lead',
        golden: 'SeasonCard: live, who is in the lead',
        render: withServices(() => (
          <div class="max-w-sm">
            <SeasonCard href="/games/7/seasons/2" season={2} rounds={4} active winner={WINNER} accent={theme['accent-purple']} />
          </div>
        )),
      },
      {
        id: 'computing',
        title: 'still computing',
        golden: 'SeasonCard: still computing',
        render: withServices(() => (
          <div class="max-w-sm">
            <SeasonCard href="/games/7/seasons/2" season={2} rounds={4} active winner={undefined} />
          </div>
        )),
      },
    ],
  },
  {
    id: 'widgets/pre-game-panel',
    title: 'PreGamePanel',
    covers: ['PreGamePanel'],
    notes: 'A board before its first round: who has signed up so far.',
    frame: 'block',
    states: [
      { id: 'none', title: '0 signed up', golden: 'PreGamePanel: 0 signed up', render: withServices(() => <PreGamePanel roster={roster(0)} />) },
      { id: 'three', title: '3 signed up', golden: 'PreGamePanel: 3 signed up', render: withServices(() => <PreGamePanel roster={roster(3)} />) },
      { id: 'nine', title: '9 signed up', golden: 'PreGamePanel: 9 signed up', render: withServices(() => <PreGamePanel roster={roster(9)} />) },
    ],
  },
  {
    id: 'widgets/standings-table',
    title: 'StandingsTable',
    covers: ['StandingsTable'],
    notes: 'A season’s standings: a podium for the top three, then the rest; the points count up unless motion is reduced (the browser run reduces it).',
    frame: 'block',
    states: [
      {
        id: 'podium',
        title: 'a podium and the rest',
        golden: 'StandingsTable: a podium and the rest (reduced motion)',
        render: withServices(() => <StandingsTable standings={STANDINGS} />),
      },
      {
        id: 'ties',
        title: 'ties, and a podium place without a medal',
        golden: 'StandingsTable: ties, and a podium place without a medal',
        render: withServices(() => (
          <StandingsTable
            standings={[
              standing('Player A', CAST.owner.id, 1, 612),
              standing('player-b', CAST.member.id, 1, 612),
              standing('Player C', CAST.outsider.id, 4, 471),
              standing('player-d', CAST.admin.id, 4, 471),
            ]}
          />
        )),
      },
      { id: 'empty', title: 'no standings', golden: 'StandingsTable: no standings', render: withServices(() => <StandingsTable standings={[]} />) },
    ],
  },
  {
    id: 'widgets/round-selector',
    title: 'RoundSelector',
    covers: ['RoundSelector'],
    notes: 'All rounds, or one: a button per round, marked when it’s live.',
    frame: 'block',
    states: [
      {
        id: 'all',
        title: 'all selected: live, stale, no end',
        golden: 'RoundSelector: all selected; a live round, a stale one and one without an end',
        render: withServices(() => <RoundSelector rounds={ROUNDS} selected="all" onSelect={() => {}} />),
      },
      {
        id: 'one',
        title: 'a round selected',
        golden: 'RoundSelector: a round selected',
        render: withServices(() => <RoundSelector rounds={ROUNDS} selected={4} onSelect={() => {}} />),
      },
    ],
  },
  {
    id: 'widgets/round-leaderboard',
    title: 'RoundLeaderboard',
    covers: ['RoundLeaderboard'],
    notes: 'One round’s field: place, who, distance and points (with 5k and antipode marks), pending submissions while it’s live.',
    frame: 'block',
    states: [
      {
        id: 'scored',
        title: 'a scored round',
        golden: 'RoundLeaderboard: a scored round',
        render: withServices(() => <RoundLeaderboard field={FIELD} names={NAMES} />),
      },
      {
        id: 'live-pending',
        title: 'live, with pending submissions',
        golden: 'RoundLeaderboard: live, with pending submissions',
        render: withServices(() => (
          <RoundLeaderboard
            field={[
              ...FIELD.slice(0, 2),
              submission(CAST.host.id, 0, 1.25, 0, { pending: true, points: { distance: 0, ranking: 0, bonus: 0, total: 0 } }),
              submission('id-spare', 0, 125, 0, { pending: true }),
            ]}
            names={NAMES}
            live
          />
        )),
      },
      {
        id: 'empty',
        title: 'an empty field',
        golden: 'RoundLeaderboard: an empty field',
        render: withServices(() => <RoundLeaderboard field={[]} names={NAMES} live />),
      },
    ],
  },
  {
    id: 'widgets/hero',
    title: 'Hero',
    covers: ['Hero'],
    notes: 'The Games pages’ header: an eyebrow, the title, a subtitle, a back link and something on the right.',
    frame: 'block',
    states: [
      { id: 'title', title: 'a title only', golden: 'Hero: a title only', render: withServices(() => <Hero title="Games" />) },
      {
        id: 'everything',
        title: 'everything',
        golden: 'Hero: everything',
        render: withServices(() => (
          <Hero
            eyebrow="Season 2"
            title="Example TPG"
            subtitle={<span>Every round, every player.</span>}
            backHref="/games"
            right={<button type="button">Share</button>}
          >
            <div class="text-sm text-text-secondary">children</div>
          </Hero>
        )),
      },
    ],
  },
  {
    id: 'widgets/collapsible',
    title: 'Collapsible',
    covers: ['Collapsible'],
    notes: 'A header that folds its body, optionally remembering it under a storage key.',
    frame: 'block',
    states: [
      { id: 'closed', title: 'closed by default', golden: 'Collapsible: closed by default, nothing remembered', render: collapsible({}) },
      { id: 'open', title: 'open by default', golden: 'Collapsible: open by default', render: collapsible({ defaultOpen: true }) },
      { id: 'accent', title: 'an accent, opened', golden: 'Collapsible: an accent and a class', render: collapsible({ accent: '#e11d48', defaultOpen: true }) },
    ],
  },

  // ─── the map widgets ───
  {
    id: 'widgets/games-map',
    title: 'GamesMap',
    covers: ['GamesMap'],
    notes:
      'A round’s spectator map: the target, the submissions in the medal colours (pending in orange), arcs from the best, and whose a pin is on a right-click.',
    frame: 'fill',
    states: [
      {
        id: 'field',
        title: 'a scored field, the podium, a pending one',
        golden: 'GamesMap: a scored field, the podium in the medal colours, a pending submission in orange',
        ...onMap(() => <GamesMap target={ATOMIUM} field={MAP_FIELD} />),
      },
      {
        id: 'arcs',
        title: 'arcs from the top three',
        golden: 'GamesMap: arcs from the top three to the target (pending left out)',
        ...onMap(() => <GamesMap target={ATOMIUM} field={[MAP_FIELD[5], ...MAP_FIELD.slice(0, 5).reverse()]} arcsForTop={3} />),
      },
      {
        id: 'right-click',
        title: 'the winner’s pin right-clicked',
        golden: 'GamesMap: right-clicking pins (whose it is), the place, and closing the menu',
        widths: ['desktop'],
        ...onMap(() => <GamesMap target={ATOMIUM} field={MAP_FIELD} />, {
          afterIdle: async (map) => {
            // The menu names whose pin it is.
            await rightClick(map, BG, () => all('span').find((e) => e.textContent?.trim() === 'player-a'));
          },
        }),
      },
    ],
  },
  {
    id: 'widgets/community-map',
    title: 'CommunityMap',
    covers: ['CommunityMap'],
    notes: 'A community CSV’s points on a small map, in your map theme, with an optional count badge.',
    frame: 'block',
    states: [
      {
        id: 'default',
        title: 'points in the default theme',
        golden: 'CommunityMap: points in the default theme',
        ...onMap(() => <CommunityMap points={COMMUNITY_POINTS} class="h-72 w-full" />),
      },
      {
        id: 'badge',
        title: 'the count badge, bigger points without borders',
        golden: 'CommunityMap: the count badge',
        ...onMap(() => <CommunityMap points={COMMUNITY_POINTS} class="h-72 w-full" showCountBadge fitToBounds />, {
          theme: { pointSize: 8, pointBorders: false },
        }),
      },
      {
        id: 'none',
        title: 'no points',
        golden: 'CommunityMap: no points to preview',
        ...onMap(() => <CommunityMap points={[]} class="h-72 w-full" />, { map: false }),
      },
    ],
  },
  {
    id: 'widgets/map-preview-modal',
    title: 'MapPreviewModal',
    covers: ['MapPreviewModal'],
    notes: 'CommunityMap full screen, in a modal.',
    frame: 'overlay',
    states: [
      {
        id: 'open',
        title: 'open',
        golden: 'MapPreviewModal: open, then closed with ×',
        ...onMap(() => <MapPreviewModal isOpen onClose={() => {}} title="European landmarks" points={COMMUNITY_POINTS} />),
      },
      {
        id: 'no-points',
        title: 'open, no points',
        golden: 'MapPreviewModal: open with no points',
        ...onMap(() => <MapPreviewModal isOpen onClose={() => {}} title="European landmarks" points={[]} />, { map: false }),
      },
    ],
  },
  {
    id: 'widgets/player-combobox',
    title: 'PlayerCombobox',
    covers: ['PlayerCombobox'],
    notes:
      'The public board’s and the Games pages’ player picker: scroll the list (sorted by romanized name) or type to filter, by name, alias or a Latin spelling of a Cyrillic name. Needs the board’s CSS.',
    frame: 'block',
    states: [
      { id: 'closed', title: 'nothing picked', golden: 'PlayerCombobox: nothing picked, opened, a player clicked', render: () => <Combo /> },
      {
        id: 'open',
        title: 'picked, large and tinted, open',
        golden: 'PlayerCombobox: picked, large and tinted: it opens on the pick, the trigger closes it',
        render: () => <Combo value="c" large color={theme['accent-purple']} />,
        play: openCombo,
      },
      {
        id: 'filtered',
        title: 'open, a Cyrillic name found by its Latin spelling',
        golden: 'PlayerCombobox: typing filters by name, alias and romanized name',
        render: () => <Combo value="a" />,
        play: async () => {
          await openCombo();
          typeInto(await find('the search field', () => document.querySelector<HTMLElement>('.lb-combo-search')), 'lisa');
        },
      },
    ],
  },
  {
    id: 'widgets/territory-map',
    title: 'TerritoryMap',
    covers: ['TerritoryMap'],
    notes:
      'A canvas world map with a colour per seed of the land-seed pool (the World Cup’s and the board’s territory views), the whole world or zoomed to bounds. Here six landmarks stand in for a pool of thousands.',
    frame: 'block',
    states: [
      {
        id: 'world',
        title: 'the world, a colour per seed',
        golden: 'TerritoryMap: the world, a colour per seed',
        render: () => <TerritoryMap seeds={() => TERRITORY_SEEDS} colors={() => TERRITORY_COLOURS} />,
      },
      {
        id: 'bounds',
        title: 'zoomed to bounds',
        golden: 'TerritoryMap: zoomed to bounds, a seed outside them',
        render: () => (
          <TerritoryMap
            seeds={() => [E, C, SL]}
            colors={() => TERRITORY_COLOURS}
            bounds={() => [2.2945, 41.8902, 12.4922, 48.8584] as [number, number, number, number]}
          />
        ),
      },
      {
        id: 'no-colours',
        title: 'no colours yet',
        golden: 'TerritoryMap: no colours yet',
        render: () => <TerritoryMap seeds={() => TERRITORY_SEEDS} colors={() => null} />,
      },
    ],
  },
];
