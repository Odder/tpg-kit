// The equivalence cases of the results widgets. The leaderboard (its items' variants: points,
// midpoints and groups, with and without an entity, each accent, highlighted, selected and expanded,
// the multi-target badge; "show more" with useShowMore; resizing and the stored heights; the phone
// layout), the Simulator (each result type, its tabs, input, run and progress, copy and download
// through clipboard and download stubs, the card around it) and the import modal (closed, open, every
// section, toggled, applied and dismissed, the URL cleared), with distances in km and in miles.
// results.equivalence.test.tsx plays them; a case uses only props, DOM events and the Kit.
//
// The services: each case builds its own createMockServices() (the Kit's) and renders under the
// Kit's Provide, the ServicesProvider. Its `storage` is localStorage, as the shell passes it, so the
// leaderboard's height writes are what the harness records.
//
// The browser stubs (stubBrowser): the clipboard, the Blob URL and the download link's click are
// stubbed per case and log what a copy or a download would hand the browser; a step reads the
// downloaded file back. Each side's test file restores them (restoreBrowser) when it ends.
//
// All synthetic (D24): the mock's cast (player-a …) and public landmarks. No number a component or
// a formatter shows through toLocaleString() reaches 1,000 (distances included, in either unit), so
// the recordings don't depend on the machine's locale.
import type { JSX } from '@solidjs/web';
import { createSignal, For, Show, untrack } from 'solid-js';
import { $, $$, type Case, click, type Log, typeInto } from './equiv.test-utils';
import type { createMockServices as CreateMockServices, MockServicesControl, MockServicesOptions } from './mock';
import type { Services } from './services';
import { setViewport } from './viewport.test-utils';

type LatLng = { lat: number; lng: number };
type Pt = LatLng & { description?: string; location?: string };

/** The components the cases play on (the Kit). */
// biome-ignore lint/suspicious/noExplicitAny: the components are taken as they are.
type C = (props: any) => JSX.Element;
interface SimulationTypeConfig {
  id: string;
  label: string;
  description: string;
  accentColor: 'green' | 'blue';
  inputLabel: string;
  inputMin: number;
  inputMax: number;
  inputStep: number;
  defaultValue: number;
}
export interface Kit {
  Leaderboard: C;
  LeaderboardItemPoint: C;
  LeaderboardItemMidpoint: C;
  LeaderboardItemGroup: C;
  PointDetailRow: C;
  useLeaderboard: () => { selectedIndex: () => number | null; select: (index: number | null) => void; highlightCount: number; accentColor: string };
  useShowMore: (total: () => number, pageSize?: number) => { visibleCount: () => number; showMore: () => void; slice: <T>(arr: T[]) => T[] };
  SimulatorContent: C;
  SimulatorCard: C;
  SIMULATION_CONFIGS: Record<'teamTPG' | 'tpg' | 'coverage' | 'distance' | 'gauntlet', SimulationTypeConfig>;
  ImportModal: C;
  createMockServices: typeof CreateMockServices;
  /** Puts the services where the side's components read them. */
  Provide: (props: { services: Services; children: JSX.Element }) => JSX.Element;
}

/** The mock's clock (MOCK_EPOCH, 2030-03-14T12:00:00Z): Date is frozen here while the cases run. */
export const CLOCK = Date.UTC(2030, 2, 14, 12, 0, 0);

// ─── places (public landmarks) and their labels, as a page's location cache gives them ───
const EIFFEL: LatLng = { lat: 48.8584, lng: 2.2945 };
const COLOSSEUM: LatLng = { lat: 41.8902, lng: 12.4922 };
const TOWER_BRIDGE: LatLng = { lat: 51.5055, lng: -0.0754 };
const BRANDENBURG: LatLng = { lat: 52.5163, lng: 13.3777 };
const TOKYO_TOWER: LatLng = { lat: 35.6586, lng: 139.7454 };
const OPERA_HOUSE: LatLng = { lat: -33.8568, lng: 151.2153 };
const LIBERTY: LatLng = { lat: 40.6892, lng: -74.0445 };
/** Between the Eiffel Tower and the Colosseum: a midpoint. */
const ALPS: LatLng = { lat: 45.6, lng: 7.6 };

const LABELS: Record<string, string> = {
  [`${EIFFEL.lat},${EIFFEL.lng}`]: '🇫🇷 France, Paris',
  [`${COLOSSEUM.lat},${COLOSSEUM.lng}`]: '🇮🇹 Italy, Rome',
  [`${TOWER_BRIDGE.lat},${TOWER_BRIDGE.lng}`]: '🇬🇧 United Kingdom, London',
  [`${ALPS.lat},${ALPS.lng}`]: '🇮🇹 Italy, Aosta Valley',
  [`${LIBERTY.lat},${LIBERTY.lng}`]: 'United States, New York',
};
/** The page's location cache: a label for the places it knows, undefined for the rest. */
const locate = (c: LatLng): string | undefined => LABELS[`${c.lat},${c.lng}`];

/** One point of each kind the compact line tells apart. */
const POINTS: Pt[] = [
  { ...EIFFEL, description: 'Eiffel Tower' }, // a description, the location's flag borrowed
  { ...COLOSSEUM }, // no description: the location
  { ...BRANDENBURG }, // neither: the coordinates
  { ...TOWER_BRIDGE, description: 'https://example.invalid/photos/bridge.jpg' }, // an image link: the location; the image when expanded
  { ...TOKYO_TOWER, description: '🇯🇵 Tokyo Tower' }, // a description with its own flag
  { ...OPERA_HOUSE, description: 'https://example.invalid/round/4' }, // a link that isn't an image: the coordinates
];
/** Distances (km) that show each of the smart format's bands, all under 1,000 in km and in miles. */
const DISTANCES = [0.4321, 5.678, 12.345, 345.6, 0.0004, 99.96];

const settle = (ms = 30) => new Promise<void>((r) => setTimeout(r, ms));
const byText = (selector: string, text: string) => $$(selector).find((e) => e.textContent?.trim() === text) ?? null;
const button = (text: string) => byText('button', text);
const buttonStarting = (text: string) => $$('button').find((e) => e.textContent?.trim().startsWith(text)) ?? null;
const byTitle = (title: string, i = 0) => $$(`[title="${title}"]`)[i] ?? null;
/** The n-th leaderboard item. */
const item = (n = 0) => $$('div.cursor-pointer')[n] ?? null;
/** A field's value (or a checkbox's state) is a property, which the recording doesn't show: log it. */
const field = (label: string, get: () => Element | null) => ({
  name: `read ${label}`,
  act: (log: Log) => log(`${label} ${JSON.stringify((get() as HTMLInputElement | null)?.value ?? null)}`),
});
const checks = {
  name: 'read the checkboxes',
  act: (log: Log) => log(`checked ${JSON.stringify($$('input[type="checkbox"]').map((e) => (e as HTMLInputElement).checked))}`),
};
const where = { name: 'read the URL', act: (log: Log) => log(`url ${location.pathname}${location.search}`) };
/** A pointer event as the leaderboard's resize handle hears it (jsdom has no PointerEvent; the handlers read clientY). */
const pointer = (target: EventTarget | null, type: 'pointerdown' | 'pointermove' | 'pointerup', clientY: number) => {
  if (!target) throw new Error(`no element for ${type}`);
  target.dispatchEvent(new MouseEvent(type, { bubbles: true, cancelable: true, clientY }));
};
const handle = () => $('.cursor-ns-resize');
/** The height kept under the case's key, read between two writes (the recording keeps only the last). */
const storedHeight = { name: 'read the stored height', act: (log: Log) => log(`stored ${JSON.stringify(localStorage.getItem('tpg_lb_height_test'))}`) };

// ─── the browser stubs: the clipboard and the download link ───

const original = {
  clipboard: Object.getOwnPropertyDescriptor(navigator, 'clipboard'),
  createObjectURL: URL.createObjectURL,
  revokeObjectURL: URL.revokeObjectURL,
  click: HTMLAnchorElement.prototype.click,
  warn: console.warn,
};
let blobs: Blob[] = [];

/** Stubs what a copy or a download reaches, logging it: a clipboard that takes the text (or refuses it), Blob URLs, the link's click. */
function stubBrowser(log: Log, clipboard: 'ok' | 'refused' = 'ok') {
  blobs = [];
  Object.defineProperty(navigator, 'clipboard', {
    configurable: true,
    value: {
      writeText: async (text: string) => {
        log(`clipboard ${JSON.stringify(text)}`);
        if (clipboard === 'refused') throw new Error('Document is not focused.');
      },
    },
  });
  // only copyToClipboard's own warning: anything else still reaches the console
  console.warn = (...args: unknown[]) =>
    args[0] === 'Clipboard copy failed:' ? log(`warn ${args.map((a) => (a instanceof Error ? a.message : String(a))).join(' ')}`) : original.warn(...args);
  URL.createObjectURL = (blob: Blob) => {
    blobs.push(blob);
    return `blob:download-${blobs.length}`;
  };
  URL.revokeObjectURL = (url: string) => log(`revoke ${url}`);
  HTMLAnchorElement.prototype.click = function (this: HTMLAnchorElement) {
    log(`download ${JSON.stringify(this.download)} from ${this.getAttribute('href')} (in the page: ${document.body.contains(this)})`);
  };
}

/** Puts the browser back as it was. */
export function restoreBrowser(): void {
  if (original.clipboard) Object.defineProperty(navigator, 'clipboard', original.clipboard);
  else delete (navigator as { clipboard?: unknown }).clipboard;
  URL.createObjectURL = original.createObjectURL;
  URL.revokeObjectURL = original.revokeObjectURL;
  HTMLAnchorElement.prototype.click = original.click;
  console.warn = original.warn;
}

/** Reads the last downloaded file back (jsdom's Blob has no text(); FileReader does). */
const readDownload = {
  name: 'read the downloaded file',
  act: async (log: Log) => {
    const blob = blobs[blobs.length - 1];
    if (!blob) return log('no file');
    const text = await new Promise<string>((resolve) => {
      const reader = new FileReader();
      reader.onload = () => resolve(String(reader.result));
      reader.readAsText(blob);
    });
    log(`file ${blob.type} ${JSON.stringify(text)}`);
  },
};

type Control = MockServicesControl;
/** Fresh mock services for a case, with localStorage as their storage (as the shell's). */
function services(k: Kit, options: MockServicesOptions = {}, setup?: (c: Control) => void): { services: Services; control: Control } {
  const made = k.createMockServices(options);
  setup?.(made.control);
  return { services: { ...made.services, storage: localStorage }, control: made.control };
}

// ─── the leaderboard ───

interface BoardOptions {
  highlightCount?: number;
  accentColor?: 'green' | 'blue' | 'orange';
  initialHeight?: number;
  minHeight?: number;
  heightStorageKey?: string;
  totalCount?: number;
  visibleCount?: number;
  showMore?: boolean;
  selected?: number | null;
}

/** A page's leaderboard: its selection held here, every change logged. */
function Board(p: { k: Kit; log: Log; o?: BoardOptions; children: JSX.Element }) {
  const o = p.o ?? {};
  const [selected, setSelected] = createSignal<number | null>(o.selected ?? null);
  return (
    <p.k.Leaderboard
      selectedIndex={selected}
      setSelectedIndex={(v: number | null) => {
        p.log(`select ${JSON.stringify(v)}`);
        setSelected(v);
      }}
      highlightCount={o.highlightCount}
      accentColor={o.accentColor}
      initialHeight={o.initialHeight}
      minHeight={o.minHeight}
      heightStorageKey={o.heightStorageKey}
      totalCount={o.totalCount}
      visibleCount={o.visibleCount}
      onShowMore={o.showMore ? () => p.log('showMore') : undefined}
    >
      {p.children}
    </p.k.Leaderboard>
  );
}

const PLAYER_A = { name: 'player-a', color: '#e11d48' };
const PLAYER_B = { name: 'player-b', color: '#0ea5e9' };
const TEAM = { name: 'player-a & player-b', color: '#84cc16' };

/** The simulator's participants. */
const P = (n: string, color: string) => ({ id: `id-${n}`, name: `player-${n}`, color });
const PARTICIPANTS = [P('a', '#e11d48'), P('b', '#0ea5e9'), P('c', '#84cc16'), P('d', '#f472b6')];

// ─── the simulator ───

interface SimOptions {
  types?: SimulationTypeConfig[];
  type?: string;
  simulating?: boolean;
  progress?: number;
  input?: number;
  tpg?: unknown[];
  coverage?: unknown[];
  distance?: unknown[];
  gauntlet?: unknown[];
  land?: number;
  header?: boolean;
  card?: { title?: string; storageKey?: string; defaultCollapsed?: boolean } | true;
  /** The clipboard refuses the copy. */
  clipboard?: 'refused';
}

/** A page's simulator state, every change logged; the case's steps drive the rest through `sim`. */
function makeSim(o: SimOptions) {
  const [type, setType] = createSignal(o.type ?? o.types?.[0]?.id ?? 'tpg');
  const [simulating, setSimulating] = createSignal(o.simulating ?? false);
  const [progress, setProgress] = createSignal(o.progress ?? 0);
  const [input, setInput] = createSignal(o.input ?? 100);
  const [tpg, setTpg] = createSignal(o.tpg ?? []);
  const [coverage, setCoverage] = createSignal(o.coverage ?? []);
  const [distance, setDistance] = createSignal(o.distance ?? []);
  const [gauntlet, setGauntlet] = createSignal(o.gauntlet ?? []);
  const [land, setLand] = createSignal(o.land ?? 0);
  return {
    type,
    setType,
    simulating,
    setSimulating,
    progress,
    setProgress,
    input,
    setInput,
    tpg,
    setTpg,
    coverage,
    setCoverage,
    distance,
    setDistance,
    gauntlet,
    setGauntlet,
    land,
    setLand,
  };
}
type Sim = ReturnType<typeof makeSim>;

function SimHost(p: { k: Kit; log: Log; o: SimOptions; sim: Sim; types: SimulationTypeConfig[] }) {
  const { sim } = p;
  const props = {
    simulationTypes: p.types,
    simulationType: sim.type,
    setSimulationType: (id: string) => {
      p.log(`simulationType ${id}`);
      sim.setType(id);
    },
    isSimulating: sim.simulating,
    simulationProgress: sim.progress,
    runSimulation: () => p.log('run'),
    inputValue: sim.input,
    setInputValue: (v: number) => {
      p.log(`inputValue ${v}`);
      sim.setInput(v);
    },
    tpgResults: sim.tpg,
    coverageResults: sim.coverage,
    distanceResults: sim.distance,
    gauntletResults: sim.gauntlet,
    totalLandSamples: sim.land,
    headerContent: p.o.header ? <div class="page-header">Two teams loaded</div> : undefined,
  };
  if (!p.o.card) return <p.k.SimulatorContent {...props} />;
  const card = p.o.card === true ? {} : p.o.card;
  return <p.k.SimulatorCard {...props} {...card} />;
}

const TPG_RESULTS = [
  // 200 games: a 0.5% sixth place is too thin to draw; a seventh place has no colour of its own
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
  { participant: PARTICIPANTS[3], totalWins: 238, landWins: 147, totalPercent: 23.75, landPercent: 21.0 },
];
const DISTANCE_RESULTS = [
  { participant: PARTICIPANTS[0], avgDistance: 345.6, avgLandDistance: 0.4321 },
  { participant: PARTICIPANTS[1], avgDistance: 99.96, avgLandDistance: 12.345 },
  { participant: PARTICIPANTS[2], avgDistance: 5.678, avgLandDistance: 5.6789 },
];
const GAUNTLET_RESULTS = [
  { participant: PARTICIPANTS[0], gauntletsPlayed: 40, avgRank: 1.9, winRate: 45, avgRoundsLasted: 7.25, rankDistribution: [18, 10, 6, 4, 2] },
  { participant: PARTICIPANTS[1], gauntletsPlayed: 40, avgRank: 2.35, winRate: 25, avgRoundsLasted: 5.5, rankDistribution: [10, 12, 9, 6, 2, 1] },
  { participant: PARTICIPANTS[3], gauntletsPlayed: 40, avgRank: 4.1, winRate: 0, avgRoundsLasted: 1.875, rankDistribution: [0, 0, 4, 16, 20] },
];

// ─── the import modal ───

type Json = Record<string, unknown>;
const FULL_STATE: Json = {
  targets: {
    type: 'c',
    entries: [
      [48.8584, 2.2945, 250],
      [41.8902, 12.4922, 0.4],
    ],
  },
  players: [
    { name: 'player-a', points: [EIFFEL, COLOSSEUM] },
    { name: 'player-b', points: [TOWER_BRIDGE] },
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
const NAMES = (n: number) => Array.from({ length: n }, (_, i) => `player-${String.fromCharCode(97 + i)}`);

function ModalHost(p: { k: Kit; log: Log; open?: boolean; state: Json | null; next?: Json }) {
  const [open, setOpen] = createSignal(p.open ?? true);
  const [state, setState] = createSignal<Json | null>(p.state);
  return (
    <>
      <button type="button" class="host-reopen" onClick={() => (setState(p.next ?? p.state), setOpen(true))}>
        reopen
      </button>
      <p.k.ImportModal
        isOpen={open()}
        state={state()}
        onClose={() => {
          p.log('close');
          setOpen(false);
        }}
        onApply={(s: Json) => p.log(`apply ${JSON.stringify(s)}`)}
      />
    </>
  );
}
/** A shared link's page: the modal opens on a URL that carries its settings. */
const SHARED_URL = '/closest/single?t=c.48.8584_2.2945_250&m=dark';
const atSharedUrl = () => history.replaceState(null, '', SHARED_URL);
const closeButton = () => $$('button').find((b) => b.querySelector('path')?.getAttribute('d') === 'M6 18L18 6M6 6l12 12') ?? null;

export function cases(k: Kit): Case[] {
  const out: Case[] = [];
  const add = (c: Case) => out.push(c);
  /** A case over fresh mock services. */
  const withServices =
    (view: (log: Log) => JSX.Element, options: MockServicesOptions = {}, setup?: (c: Control) => void) =>
    (log: Log) => <k.Provide services={services(k, options, setup).services}>{view(log)}</k.Provide>;
  /** A case over fresh mock services whose controls the steps use. */
  const controlled = (options: MockServicesOptions, view: (log: Log) => JSX.Element) => {
    const holder: { control?: Control } = {};
    const v = (log: Log) => {
      const made = services(k, options);
      holder.control = made.control;
      return <k.Provide services={made.services}>{view(log)}</k.Provide>;
    };
    return { view: v, control: () => holder.control! };
  };
  const miles = { settings: { distanceUnit: 'miles' as const } };
  const fixed = { settings: { precisionMode: 'fixed' as const } };

  // ─── PointDetailRow: no services ───
  add({
    id: 'PointDetailRow: every field, an image, and only the coordinates',
    view: () => (
      <div>
        <k.PointDetailRow label="Midpoint" description="Eiffel Tower" location="🇫🇷 France, Paris" lat={EIFFEL.lat} lng={EIFFEL.lng} dotColor="#e11d48" />
        <k.PointDetailRow
          description="https://example.invalid/photos/bridge.jpg"
          location="🇬🇧 United Kingdom, London"
          lat={TOWER_BRIDGE.lat}
          lng={TOWER_BRIDGE.lng}
          dotColor="#0ea5e9"
        />
        <k.PointDetailRow description="https://example.invalid/round/4" lat={OPERA_HOUSE.lat} lng={OPERA_HOUSE.lng} dotColor="#84cc16" />
        <k.PointDetailRow lat={-0.000001} lng={179.9999999} dotColor="#f472b6" />
      </div>
    ),
  });

  // ─── the point items ───
  const pointItems = (entity?: { name: string; color: string }, multi?: { isMultiTarget?: boolean; matched?: boolean }) => (
    <For each={POINTS}>
      {(point, i) => (
        <k.LeaderboardItemPoint
          index={i()}
          point={point}
          distance={DISTANCES[i()]}
          getCachedLocation={locate}
          entity={entity}
          isMultiTarget={multi?.isMultiTarget}
          matchedTargetIndex={multi?.matched ? i() % 3 : undefined}
        />
      )}
    </For>
  );
  const expandEach = (n: number) => Array.from({ length: n }, (_, i) => ({ name: `expand item ${i + 1}`, act: () => click(item(i)) }));
  add({
    id: 'LeaderboardItemPoint: each kind of point, highlighted and expanded one by one',
    view: withServices((log) => (
      <Board k={k} log={log}>
        {pointItems()}
      </Board>
    )),
    steps: [...expandEach(POINTS.length), { name: 'fold the last', act: () => click(item(POINTS.length - 1)) }],
  });
  add({
    id: 'LeaderboardItemPoint: with an entity, a multi-target badge, blue, one highlighted',
    view: withServices((log) => (
      <Board k={k} log={log} o={{ accentColor: 'blue', highlightCount: 1 }}>
        {pointItems(PLAYER_A, { isMultiTarget: true, matched: true })}
      </Board>
    )),
    steps: [
      { name: 'expand the first', act: () => click(item(0)) },
      { name: 'expand the third', act: () => click(item(2)) },
    ],
  });
  add({
    id: 'LeaderboardItemPoint: blue without an entity, the selection in the accent',
    view: withServices((log) => (
      <Board k={k} log={log} o={{ accentColor: 'blue', highlightCount: 2, selected: 3 }}>
        {pointItems()}
      </Board>
    )),
    steps: [{ name: 'select the first', act: () => click(item(0)) }],
  });
  add({
    id: 'LeaderboardItemPoint: a flagged description at a flagged place keeps its own flag',
    view: withServices((log) => (
      <Board k={k} log={log}>
        <k.LeaderboardItemPoint index={0} point={{ ...EIFFEL, description: '🇫🇷 Tour Eiffel' }} distance={1} getCachedLocation={locate} />
        <k.LeaderboardItemPoint index={1} point={{ ...COLOSSEUM, description: 'Colosseum' }} distance={2} getCachedLocation={locate} />
      </Board>
    )),
  });
  add({
    id: 'LeaderboardItemPoint: the badge needs both props',
    view: withServices((log) => (
      <Board k={k} log={log} o={{ accentColor: 'orange', highlightCount: 0 }}>
        <k.LeaderboardItemPoint index={0} point={POINTS[0]} distance={1} getCachedLocation={locate} isMultiTarget matchedTargetIndex={undefined} />
        <k.LeaderboardItemPoint index={1} point={POINTS[1]} distance={2} getCachedLocation={locate} matchedTargetIndex={1} />
        <k.LeaderboardItemPoint index={2} point={POINTS[2]} distance={3} getCachedLocation={locate} isMultiTarget matchedTargetIndex={0} />
      </Board>
    )),
    steps: [{ name: 'select the second', act: () => click(item(1)) }],
  });
  add({
    id: 'LeaderboardItemPoint: in miles, entity orange, a selection to start with',
    view: withServices(
      (log) => (
        <Board k={k} log={log} o={{ accentColor: 'orange', selected: 3 }}>
          {pointItems(PLAYER_B)}
        </Board>
      ),
      miles,
    ),
    steps: [{ name: 'select another', act: () => click(item(1)) }],
  });
  add({
    id: 'LeaderboardItemPoint: fixed precision',
    view: withServices(
      (log) => (
        <Board k={k} log={log} o={{ selected: 0 }}>
          {pointItems()}
        </Board>
      ),
      fixed,
    ),
  });
  {
    const c = controlled({}, (log) => (
      <Board k={k} log={log} o={{ selected: 3 }}>
        {pointItems(PLAYER_A)}
      </Board>
    ));
    add({
      id: 'LeaderboardItemPoint: the unit switches live',
      view: c.view,
      steps: [
        { name: 'to miles', act: () => c.control().setSettings({ distanceUnit: 'miles' }) },
        { name: 'to fixed precision', act: () => c.control().setSettings({ precisionMode: 'fixed' }) },
        { name: 'back to km, smart', act: () => c.control().setSettings({ distanceUnit: 'km', precisionMode: 'smart' }) },
      ],
    });
  }
  add({
    id: 'LeaderboardItemPoint: selecting text is not a click',
    view: withServices((log) => (
      <Board k={k} log={log}>
        {pointItems()}
      </Board>
    )),
    steps: [
      {
        name: 'select some text, then click',
        act: () => {
          const sel = window.getSelection()!;
          sel.selectAllChildren(item(1)!);
          click(item(1));
          sel.removeAllRanges();
        },
      },
      { name: 'click with nothing selected', act: () => click(item(1)) },
    ],
  });

  // ─── the midpoint items ───
  const MIDPOINTS = [
    // A and B both labelled, the midpoint too
    { pointA: POINTS[0], pointB: POINTS[1], midpoint: { ...ALPS }, distance: 5.678, distanceAB: 345.6 },
    // nothing cached: the points' own locations (expanded), descriptions, coordinates
    {
      pointA: { ...BRANDENBURG, location: '🇩🇪 Germany, Berlin' },
      pointB: { ...OPERA_HOUSE, description: 'Opera House' },
      midpoint: { lat: 9.5, lng: 82.4, location: 'Indian Ocean' },
      distance: 99.96,
      distanceAB: 0.4321,
    },
    // no distance to a target
    { pointA: POINTS[3], pointB: { ...LIBERTY }, midpoint: { lat: 52.1, lng: -37.2, description: 'not shown' }, distanceAB: 12.345 },
  ];
  const midpointItems = (entity?: { name: string; color: string }, multi?: boolean) => (
    <For each={MIDPOINTS}>
      {(m, i) => (
        <k.LeaderboardItemMidpoint
          index={i()}
          pointA={m.pointA}
          pointB={m.pointB}
          midpoint={m.midpoint}
          distance={m.distance}
          distanceAB={m.distanceAB}
          getCachedLocation={locate}
          entity={entity}
          isMultiTarget={multi}
          matchedTargetIndex={multi ? i() : undefined}
        />
      )}
    </For>
  );
  add({
    id: 'LeaderboardItemMidpoint: three pairs, expanded one by one',
    view: withServices((log) => (
      <Board k={k} log={log} o={{ highlightCount: 2 }}>
        {midpointItems()}
      </Board>
    )),
    steps: [...expandEach(3), { name: 'fold it', act: () => click(item(2)) }],
  });
  add({
    id: 'LeaderboardItemMidpoint: a team, multi-target, blue, in miles',
    view: withServices(
      (log) => (
        <Board k={k} log={log} o={{ accentColor: 'blue' }}>
          {midpointItems(TEAM, true)}
        </Board>
      ),
      miles,
    ),
    steps: [
      { name: 'expand the first', act: () => click(item(0)) },
      { name: 'expand the second', act: () => click(item(1)) },
    ],
  });

  // ─── the group items ───
  const member = (name: string) => ({ id: `m-${name || 'none'}`, name, enabled: true, data: { source: null, name, points: [] } });
  const GROUPS = [
    { id: 'g1', name: 'Group One', color: '#e11d48', members: [] },
    { id: 'g2', name: 'Group Two', color: '#0ea5e9', members: [] },
  ];
  add({
    id: 'LeaderboardItemGroup: named and unnamed members, expanded, multi-target',
    view: withServices((log) => (
      <Board k={k} log={log} o={{ accentColor: 'orange', highlightCount: 1 }}>
        <k.LeaderboardItemGroup index={0} group={GROUPS[0]} member={member('player-a')} point={POINTS[0]} distance={0.4321} getCachedLocation={locate} />
        <k.LeaderboardItemGroup
          index={1}
          group={GROUPS[1]}
          member={member('')}
          point={POINTS[3]}
          distance={345.6}
          getCachedLocation={locate}
          isMultiTarget
          matchedTargetIndex={1}
        />
        <k.LeaderboardItemGroup
          index={2}
          group={GROUPS[0]}
          member={member('player-c')}
          point={POINTS[2]}
          distance={12.345}
          getCachedLocation={locate}
          isMultiTarget
        />
      </Board>
    )),
    steps: [...expandEach(3)],
  });
  add({
    id: 'LeaderboardItemGroup: in miles, fixed precision',
    view: withServices(
      (log) => (
        <Board k={k} log={log} o={{ selected: 0 }}>
          <k.LeaderboardItemGroup index={0} group={GROUPS[1]} member={member('player-b')} point={POINTS[4]} distance={5.678} getCachedLocation={locate} />
        </Board>
      ),
      { settings: { distanceUnit: 'miles', precisionMode: 'fixed' } },
    ),
  });

  // ─── the leaderboard itself: its layout, its height, show more ───
  add({
    id: 'Leaderboard: the defaults',
    view: withServices((log) => (
      <Board k={k} log={log}>
        {pointItems()}
      </Board>
    )),
  });
  add({
    id: 'Leaderboard: on a phone, natural height and no handle',
    viewport: 'phone',
    view: withServices((log) => (
      <Board k={k} log={log} o={{ heightStorageKey: 'test' }}>
        {pointItems()}
      </Board>
    )),
  });
  add({
    id: 'Leaderboard: from desktop to a phone and back',
    view: withServices((log) => (
      <Board k={k} log={log} o={{ initialHeight: 300 }}>
        {pointItems()}
      </Board>
    )),
    steps: [
      { name: 'to a phone', act: () => setViewport('phone') },
      { name: 'back to a desktop', act: () => setViewport('desktop') },
    ],
  });
  add({
    id: 'Leaderboard: resized, and the height kept under its key',
    view: withServices((log) => (
      <Board k={k} log={log} o={{ heightStorageKey: 'test' }}>
        {pointItems()}
      </Board>
    )),
    steps: [
      { name: 'a move before pressing does nothing', act: () => pointer(document, 'pointermove', 400) },
      { name: 'press the handle', act: () => pointer(handle(), 'pointerdown', 100) },
      { name: 'drag down', act: () => pointer(document, 'pointermove', 250) },
      { name: 'drag a fraction more', act: () => pointer(document, 'pointermove', 250.6) },
      { name: 'release', act: () => pointer(document, 'pointerup', 250.6) },
      storedHeight,
      { name: 'a move after releasing does nothing', act: () => pointer(document, 'pointermove', 10) },
      { name: 'press again', act: () => pointer(handle(), 'pointerdown', 300) },
      { name: 'drag up past the minimum', act: () => pointer(document, 'pointermove', -900) },
      { name: 'release again', act: () => pointer(document, 'pointerup', -900) },
      { name: 'a release with nothing pressed changes nothing', act: () => pointer(document, 'pointerup', 0) },
    ],
  });
  add({
    id: 'Leaderboard: resized with its own minimum and no key: nothing kept',
    view: withServices((log) => (
      <Board k={k} log={log} o={{ minHeight: 200, initialHeight: 260 }}>
        {pointItems()}
      </Board>
    )),
    steps: [
      { name: 'press the handle', act: () => pointer(handle(), 'pointerdown', 500) },
      { name: 'drag up', act: () => pointer(document, 'pointermove', 400) },
      { name: 'release', act: () => pointer(document, 'pointerup', 400) },
    ],
  });
  for (const [label, stored, initialHeight] of [
    ['300', '300', undefined],
    ['300.9 (read as 300)', '300.9', undefined],
    ['42px (read as 42)', '42px', undefined],
    ['0 (ignored)', '0', undefined],
    ['-20 (ignored)', '-20', undefined],
    ['junk (ignored, the initial height instead)', 'tall', 250],
    ['empty (ignored)', '', undefined],
  ] as const)
    add({
      id: `Leaderboard: a stored height of ${label}`,
      seed: { tpg_lb_height_test: stored, tpg_lb_height_other: '999' },
      view: withServices((log) => (
        <Board k={k} log={log} o={{ heightStorageKey: 'test', initialHeight }}>
          {pointItems()}
        </Board>
      )),
    });
  add({
    id: 'Leaderboard: a stored height is only read with a key',
    seed: { tpg_lb_height_test: '300' },
    view: withServices((log) => (
      <Board k={k} log={log} o={{ initialHeight: 200 }}>
        {pointItems()}
      </Board>
    )),
  });
  {
    const [shown, setShown] = createSignal(true);
    add({
      id: 'Leaderboard: unmounted mid-drag, the release saves nothing',
      before: () => setShown(true),
      view: withServices((log) => (
        <Show when={shown()}>
          <Board k={k} log={log} o={{ heightStorageKey: 'test' }}>
            {pointItems()}
          </Board>
        </Show>
      )),
      steps: [
        { name: 'press the handle', act: () => pointer(handle(), 'pointerdown', 100) },
        { name: 'drag', act: () => pointer(document, 'pointermove', 200) },
        { name: 'unmount', act: () => setShown(false) },
        { name: 'release', act: () => pointer(document, 'pointerup', 200) },
      ],
    });
  }
  add({
    id: 'Leaderboard: show more, when there is more and a handler',
    view: withServices((log) => (
      <>
        <Board k={k} log={log} o={{ totalCount: 45, visibleCount: 20, showMore: true }}>
          {pointItems()}
        </Board>
        <Board k={k} log={log} o={{ totalCount: 30, visibleCount: 25, showMore: true }}>
          {pointItems()}
        </Board>
        <Board k={k} log={log} o={{ totalCount: 45, visibleCount: 20 }}>
          {pointItems()}
        </Board>
        <Board k={k} log={log} o={{ totalCount: 20, visibleCount: 20, showMore: true }}>
          {pointItems()}
        </Board>
        <Board k={k} log={log} o={{ visibleCount: 20, showMore: true }}>
          {pointItems()}
        </Board>
      </>
    )),
    steps: [{ name: 'show more', act: () => click(buttonStarting('Showing 20 of 45')) }],
  });
  {
    const ROWS = Array.from({ length: 45 }, (_, i) => ({ ...POINTS[i % POINTS.length], lat: Number((POINTS[i % POINTS.length].lat + i / 1000).toFixed(4)) }));
    const [rows, setRows] = createSignal(ROWS);
    let more: ReturnType<Kit['useShowMore']> | undefined;
    /** A page's paged list: useShowMore over its rows, the leaderboard told the counts. */
    const Paged = (p: { log: Log; pageSize?: number }) => {
      const m = k.useShowMore(() => rows().length, p.pageSize);
      more = m;
      const [selected, setSelected] = createSignal<number | null>(null);
      return (
        <>
          <span class="visible-count">{m.visibleCount()}</span>
          <k.Leaderboard
            selectedIndex={selected}
            setSelectedIndex={setSelected}
            highlightCount={3}
            totalCount={rows().length}
            visibleCount={m.visibleCount()}
            onShowMore={() => {
              p.log('showMore');
              m.showMore();
            }}
          >
            <For each={m.slice(rows())}>{(point, i) => <k.LeaderboardItemPoint index={i()} point={point} distance={1 + i()} getCachedLocation={locate} />}</For>
          </k.Leaderboard>
        </>
      );
    };
    add({
      id: 'useShowMore: pages of 20, clamped to the total, reset when the total changes',
      before: () => setRows(ROWS),
      view: withServices((log) => <Paged log={log} />),
      steps: [
        { name: 'show more', act: () => click(buttonStarting('Showing 20 of 45')) },
        { name: 'show the rest', act: () => click(buttonStarting('Showing 40 of 45')) },
        { name: 'show more past the end', act: () => more!.showMore() },
        { name: 'the same total again keeps the page', act: () => setRows(ROWS.slice()) },
        { name: 'a new total resets it', act: () => setRows(ROWS.slice(0, 30)) },
        { name: 'show more', act: () => click(buttonStarting('Showing 20 of 30')) },
      ],
    });
    add({
      id: 'useShowMore: its own page size',
      before: () => setRows(ROWS.slice(0, 12)),
      view: withServices((log) => <Paged log={log} pageSize={5} />),
      steps: [
        { name: 'show more', act: () => click(buttonStarting('Showing 5 of 12')) },
        { name: 'and again', act: () => click(buttonStarting('Showing 10 of 12')) },
      ],
    });
  }
  {
    const Probe = (p: { log: Log }) => {
      try {
        k.useLeaderboard();
        p.log('useLeaderboard: no error');
      } catch (e) {
        p.log(`useLeaderboard: ${(e as Error).message}`);
      }
      return <span>outside</span>;
    };
    const Inside = (p: { log: Log }) => {
      const ctx = k.useLeaderboard();
      // logged once, as the component is made: what the context holds then, on purpose not followed
      p.log(`inside: ${JSON.stringify(untrack(() => [ctx.selectedIndex(), ctx.highlightCount, ctx.accentColor]))}`);
      return (
        <button type="button" class="inside" onClick={() => ctx.select(4)}>
          select the fifth
        </button>
      );
    };
    add({
      id: 'useLeaderboard: outside a leaderboard it throws; inside it reads the leaderboard',
      view: withServices((log) => (
        <>
          <Probe log={log} />
          <Board k={k} log={log} o={{ highlightCount: 7, accentColor: 'blue', selected: 2 }}>
            <Inside log={log} />
          </Board>
        </>
      )),
      steps: [{ name: 'select through the context', act: () => click($('button.inside')) }],
    });
  }

  // ─── the Simulator ───
  const S = k.SIMULATION_CONFIGS;
  const sim = (o: SimOptions, options: MockServicesOptions = {}) => {
    const holder: { sim?: Sim; control?: Control } = {};
    const types = o.types ?? [S.tpg, S.coverage, S.distance, S.gauntlet];
    const view = (log: Log) => {
      stubBrowser(log, o.clipboard);
      const made = services(k, options);
      holder.control = made.control;
      holder.sim = makeSim(o);
      return (
        <k.Provide services={made.services}>
          <SimHost k={k} log={log} o={o} sim={holder.sim} types={types} />
        </k.Provide>
      );
    };
    return { view, sim: () => holder.sim!, control: () => holder.control! };
  };
  const copy = (i = 0) => ({ name: `copy ${i + 1}`, act: async () => (click(byTitle('Copy to clipboard', i)), settle()) });
  const download = (i = 0) => ({ name: `download ${i + 1}`, act: () => click(byTitle('Download as TSV', i)) });

  {
    const s = sim({});
    add({
      id: 'SimulatorContent: the tabs, the input and the run button',
      view: s.view,
      steps: [
        { name: 'Coverage', act: () => click(button('Coverage')) },
        { name: 'Gauntlet', act: () => click(button('Gauntlet')) },
        { name: 'Distance', act: () => click(button('Distance')) },
        field('the input', () => $('input')),
        { name: 'type 5000', act: () => typeInto($('input'), '5000') },
        { name: 'type 50 (below the minimum)', act: () => typeInto($('input'), '50') },
        { name: 'type 20000000 (above the maximum)', act: () => typeInto($('input'), '20000000') },
        { name: 'type junk (the default)', act: () => typeInto($('input'), 'many') },
        { name: 'type 0 (the default)', act: () => typeInto($('input'), '0') },
        field('the input', () => $('input')),
        { name: 'TPG', act: () => click(button('TPG')) },
        { name: 'run', act: () => click(buttonStarting('Run Simulation')) },
      ],
    });
  }
  {
    const s = sim({ tpg: TPG_RESULTS, input: 200 });
    add({
      id: 'SimulatorContent: running, with its progress, then the results',
      view: s.view,
      steps: [
        { name: 'start', act: () => (s.sim().setSimulating(true), s.sim().setProgress(0)) },
        { name: 'progress', act: () => s.sim().setProgress(42) },
        { name: 'a tab while running', act: () => click(button('Coverage')) },
        { name: 'run while running', act: () => click(buttonStarting('Running')) },
        { name: 'done', act: () => (s.sim().setProgress(100), s.sim().setSimulating(false)) },
      ],
    });
  }
  {
    const s = sim({
      tpg: TPG_RESULTS.slice(0, 1),
      coverage: COVERAGE_RESULTS.slice(0, 1),
      distance: DISTANCE_RESULTS.slice(0, 1),
      gauntlet: GAUNTLET_RESULTS.slice(0, 1),
      land: 9,
      type: 'distance',
    });
    add({
      id: 'SimulatorContent: running hides every result until it is done',
      view: s.view,
      steps: [
        {
          name: 'start',
          act: () => {
            s.sim().setSimulating(true);
            s.sim().setProgress(7);
          },
        },
        {
          name: 'done',
          act: () => {
            s.sim().setProgress(100);
            s.sim().setSimulating(false);
          },
        },
      ],
    });
  }
  {
    const s = sim({ tpg: TPG_RESULTS, type: 'tpg' });
    add({
      id: 'SimulatorContent: TPG results, copied and downloaded',
      view: s.view,
      steps: [copy(), download(), readDownload],
    });
  }
  {
    const s = sim({ tpg: TPG_RESULTS.slice(1), types: [S.teamTPG, S.coverage, S.distance] }, { settings: { distanceUnit: 'miles' } });
    add({ id: 'SimulatorContent: Team TPG results take the tab’s label', view: s.view, steps: [{ name: 'Coverage', act: () => click(button('Coverage')) }] });
  }
  {
    const s = sim({ coverage: COVERAGE_RESULTS, land: 700, type: 'coverage' });
    add({ id: 'SimulatorContent: coverage results, copied and downloaded', view: s.view, steps: [copy(), download(), readDownload] });
  }
  {
    const s = sim({ distance: DISTANCE_RESULTS, land: 640, type: 'distance' });
    add({
      id: 'SimulatorContent: distance results in km, copied and downloaded, then in miles',
      view: s.view,
      steps: [
        copy(),
        download(),
        readDownload,
        { name: 'to miles', act: () => s.control().setSettings({ distanceUnit: 'miles' }) },
        copy(),
        download(),
        readDownload,
        { name: 'to fixed precision', act: () => s.control().setSettings({ precisionMode: 'fixed' }) },
        copy(),
        download(),
        readDownload,
      ],
    });
  }
  {
    const s = sim({ distance: DISTANCE_RESULTS.slice(0, 2), land: 0, type: 'distance' }, { settings: { distanceUnit: 'miles' } });
    add({ id: 'SimulatorContent: distance results in miles', view: s.view, steps: [copy(), download(), readDownload] });
  }
  {
    const s = sim({ gauntlet: GAUNTLET_RESULTS, type: 'gauntlet' });
    add({ id: 'SimulatorContent: gauntlet results, copied and downloaded', view: s.view, steps: [copy(), download(), readDownload] });
  }
  {
    const s = sim({
      tpg: TPG_RESULTS.slice(0, 1),
      coverage: COVERAGE_RESULTS.slice(0, 2),
      distance: DISTANCE_RESULTS.slice(0, 1),
      gauntlet: GAUNTLET_RESULTS.slice(0, 1),
      land: 512,
      header: true,
    });
    add({
      id: 'SimulatorContent: every result at once, each block its own export',
      view: s.view,
      steps: [copy(0), copy(1), copy(2), copy(3), download(3), readDownload, download(2), readDownload, download(1), readDownload, download(0), readDownload],
    });
  }
  {
    const s = sim({ coverage: COVERAGE_RESULTS, land: 700, type: 'coverage', clipboard: 'refused' });
    add({ id: 'SimulatorContent: a refused copy shows no tick', view: s.view, steps: [copy()] });
  }
  {
    const odd: SimulationTypeConfig = {
      id: 'odd',
      label: 'Odd',
      description: '',
      accentColor: 'blue',
      inputLabel: 'Rounds',
      inputMin: 0,
      inputMax: 0,
      inputStep: 1,
      defaultValue: 0,
    };
    const s = sim({ types: [odd, S.distance], type: 'unknown', input: 7 });
    add({
      id: 'SimulatorContent: an unknown type falls back to the first; no description; zero bounds',
      view: s.view,
      steps: [
        { name: 'type junk', act: () => typeInto($('input'), 'x') },
        { name: 'type 3', act: () => typeInto($('input'), '3') },
        { name: 'type 9999999', act: () => typeInto($('input'), '9999999') },
        { name: 'Distance', act: () => click(button('Distance')) },
        { name: 'type 99', act: () => typeInto($('input'), '99') },
      ],
    });
  }
  {
    const s = sim({ card: true, gauntlet: GAUNTLET_RESULTS.slice(0, 2), type: 'gauntlet' });
    add({
      id: 'SimulatorCard: the defaults, folded and opened (remembered)',
      view: s.view,
      steps: [
        { name: 'fold', act: () => click($$('h3')[0] ?? null) },
        { name: 'open', act: () => click($$('h3')[0] ?? null) },
      ],
    });
  }
  {
    const s = sim({ card: { title: 'Head to head', storageKey: 'sim-test', defaultCollapsed: true }, distance: DISTANCE_RESULTS, land: 3, type: 'distance' });
    add({ id: 'SimulatorCard: its own title and key, folded by default', view: s.view, steps: [{ name: 'open', act: () => click($$('h3')[0] ?? null) }] });
  }
  {
    const s = sim({ card: true });
    add({ id: 'SimulatorCard: folded before, from storage', seed: { tpg_collapse_simulator: 'true' }, view: s.view });
  }

  // ─── the import modal ───
  const modal = (state: Json | null, extra: { open?: boolean; next?: Json } = {}, options: MockServicesOptions = {}) =>
    withServices((log) => <ModalHost k={k} log={log} state={state} {...extra} />, options);
  add({ id: 'ImportModal: closed, nothing shows', before: atSharedUrl, view: modal(FULL_STATE, { open: false }), steps: [where] });
  add({ id: 'ImportModal: open without a state, nothing shows', before: atSharedUrl, view: modal(null) });
  add({
    id: 'ImportModal: every section, some unchecked, applied',
    before: atSharedUrl,
    view: modal(FULL_STATE),
    steps: [
      checks,
      where,
      { name: 'uncheck the players', act: () => click($$('input[type="checkbox"]')[1] ?? null) },
      { name: 'uncheck the map view', act: () => click($$('input[type="checkbox"]')[3] ?? null) },
      { name: 'uncheck the layers', act: () => click($$('input[type="checkbox"]')[8] ?? null) },
      { name: 'check the map view again', act: () => click($$('input[type="checkbox"]')[3] ?? null) },
      checks,
      { name: 'apply', act: () => click(buttonStarting('Apply Selected')) },
      where,
    ],
  });
  add({
    id: 'ImportModal: in miles, everything unchecked: Apply is off',
    before: atSharedUrl,
    view: modal(FULL_STATE, {}, miles),
    steps: [
      ...Array.from({ length: 9 }, (_, i) => ({ name: `uncheck ${i + 1}`, act: () => click($$('input[type="checkbox"]')[i] ?? null) })),
      { name: 'apply', act: () => click(buttonStarting('Apply Selected')) },
      where,
      { name: 'dismiss', act: () => click(button('Dismiss')) },
      where,
    ],
  });
  {
    const c = controlled({}, (log) => <ModalHost k={k} log={log} state={FULL_STATE} />);
    add({
      id: 'ImportModal: a unit switch re-describes the targets and checks everything again',
      before: atSharedUrl,
      view: c.view,
      steps: [
        { name: 'uncheck the targets', act: () => click($$('input[type="checkbox"]')[0] ?? null) },
        checks,
        { name: 'to miles', act: () => c.control().setSettings({ distanceUnit: 'miles' }) },
        checks,
      ],
    });
  }
  add({
    id: 'ImportModal: points and lines; many players and names',
    before: atSharedUrl,
    view: modal(
      {
        targets: {
          type: 'l',
          entries: [
            [48.8584, 2.2945, 41.8902, 12.4922],
            [51.5055, -0.0754],
          ],
        },
        players: NAMES(13).map((name) => ({ name, points: [EIFFEL] })),
        playerNames: NAMES(14),
        layers: { voronoi: true },
      },
      {
        next: {
          targets: { type: 'p', entries: [[35.6586, 139.7454]] },
          players: [{ name: 'player-a', points: [] }],
          playerNames: NAMES(2),
          filter: { mode: 'o', mid: 'mid-a' },
        },
      },
    ),
    steps: [
      checks,
      { name: 'dismiss with the cross', act: () => click(closeButton()) },
      where,
      { name: 'reopen with another link', act: () => click($('button.host-reopen')) },
      checks,
      { name: 'uncheck the first', act: () => click($$('input[type="checkbox"]')[0] ?? null) },
      { name: 'apply', act: () => click(buttonStarting('Apply Selected')) },
    ],
  });
  add({
    id: 'ImportModal: the backdrop dismisses, the panel does not; a link with nothing to list',
    before: atSharedUrl,
    view: modal({ targets: { type: 'p', entries: [] } }, { next: { scoring: 'midpoint' } }),
    steps: [
      { name: 'click the panel', act: () => click($('.max-w-lg')) },
      { name: 'click the backdrop', act: () => click($('.fixed.inset-0')) },
      where,
      { name: 'reopen with a link that only sets the scoring', act: () => (atSharedUrl(), click($('button.host-reopen'))) },
      { name: 'apply', act: () => click(buttonStarting('Apply Selected')) },
      { name: 'dismiss', act: () => click(button('Dismiss')) },
      where,
    ],
  });
  add({
    id: 'ImportModal: on a phone',
    viewport: 'phone',
    before: atSharedUrl,
    view: modal({ targets: { type: 'c', entries: [[-33.8568, 151.2153, 12.345]] }, view: { lat: -33.8568, lng: 151.2153, zoom: 11 }, style: 'satellite' }),
    steps: [{ name: 'apply', act: () => click(buttonStarting('Apply Selected')) }, where],
  });

  // ─── The import modal's sections (@tpg-kit/links'
  // describeURLState and pickURLState), last so the earlier recordings keep their frames: the
  // targets' short entries, the name lists at 12 and 13, one player with one point, one layer.
  add({
    id: 'ImportModal: a circle without its radius; then a line with three numbers',
    before: atSharedUrl,
    view: modal(
      {
        targets: {
          type: 'c',
          entries: [
            [48.8584, 2.2945],
            [41.8902, 12.4922, 250],
          ],
        },
      },
      {
        next: {
          targets: {
            type: 'l',
            entries: [
              [48.8584, 2.2945, 41.8902],
              [51.5055, -0.0754, 35.6586, 139.7454],
            ],
          },
        },
      },
    ),
    steps: [
      checks,
      { name: 'dismiss with the cross', act: () => click(closeButton()) },
      { name: 'reopen with another link', act: () => click($('button.host-reopen')) },
      checks,
      { name: 'apply', act: () => click(buttonStarting('Apply Selected')) },
    ],
  });
  add({
    id: 'ImportModal: exactly 12 players and 12 names; then one player with one point, 13 names and one layer',
    before: atSharedUrl,
    view: modal(
      { players: NAMES(12).map((name) => ({ name, points: [EIFFEL] })), playerNames: NAMES(12) },
      { next: { players: [{ name: 'player-a', points: [EIFFEL] }], playerNames: NAMES(13), layers: { arcs: false } } },
    ),
    steps: [
      checks,
      { name: 'dismiss with the cross', act: () => click(closeButton()) },
      { name: 'reopen with another link', act: () => click($('button.host-reopen')) },
      checks,
      { name: 'uncheck the names', act: () => click($$('input[type="checkbox"]')[1] ?? null) },
      { name: 'apply', act: () => click(buttonStarting('Apply Selected')) },
    ],
  });

  return out;
}
