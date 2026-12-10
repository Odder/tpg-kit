// The equivalence cases of the data-source widgets. DataSourcePicker (the omnibox: browse and
// search with its ranking, the keyboard and the upload row, each source loading, every error state,
// the tracker nudge and the paused notice in the list, a selection restored from storage, a
// requested user, uploads, the editor link's live sync, the chip, the phone layout), UserSearch, the
// TrackerPausedNotice on its own (signed in and out, on the mock and off it) and PolygonFilter (on and
// off). datasources.equivalence.test.tsx plays them; a case uses only props, DOM events and the Kit.
//
// The services: each case builds its own createMockServices() (the Kit's) with localStorage as its
// `storage`, as the shell passes it, and renders under the Kit's Provide, the ServicesProvider. A
// case's own stand-ins (a slow or failing player list) wrap the services the components read.
// PolygonFilter takes the case's polygon filter as its `filter` prop.
//
// The pickers link to the tracker import with a plain <a href>, whose click the router takes, so
// every case renders inside a router of its own on a memory history (`routed`: following the link
// never leaves the page). Before any case, the test file loads the country map
// (the picker preloads it) and freezes Date at CLOCK,
// the mock's epoch. Timers stay real; only the editor link's case lives through the 2 s poll.
//
// All synthetic (D24): the mock's cast, datasets and CSVs; public landmarks for coordinates;
// example.invalid. No number shown through toLocaleString() reaches 1,000.
import { routed } from './router.test-utils';
import type { JSX } from '@solidjs/web';
import { createSignal, flush, onCleanup } from 'solid-js';
import { $, $$, type Case, click, key, type Log, type Step, typeInto } from './equiv.test-utils';
import type { createMockServices as CreateMockServices, MockDataset, MockPlayer, MockServicesControl, MockServicesOptions } from './mock';
import type { Services } from './services';

type LatLng = { lat: number; lng: number };

/** The components the cases play on (the Kit). */
// biome-ignore lint/suspicious/noExplicitAny: the components are taken as they are.
type C = (props: any) => JSX.Element;
export interface Kit {
  DataSourcePicker: C;
  UserSearch: C;
  TrackerPausedNotice: C;
  PolygonFilter: C;
  createMockServices: typeof CreateMockServices;
  /** Puts the services where the side's components read them. */
  Provide: (props: { services: Services; children: JSX.Element }) => JSX.Element;
}

/** The mock's clock (MOCK_EPOCH, 2030-03-14T12:00:00Z): Date is frozen here while the cases run. */
export const CLOCK = Date.UTC(2030, 2, 14, 12, 0, 0);
const HOUR = 60 * 60 * 1000;
const DAY = 24 * HOUR;

/** The cast's ids (the allowlisted synthetic ones): the community CSVs are keyed by them. */
const OWNER_ID = '100000000000000001';
const MEMBER_ID = '100000000000000002';
const NO_CSV_ID = '100000000000000005';
const HOST_ID = '100000000000000006';

// jsdom has no scrolling: the router scrolls to the top when the link is followed.
Object.defineProperty(window, 'scrollTo', { configurable: true, value: () => {} });

const settle = (ms = 30) => new Promise<void>((r) => setTimeout(r, ms));
const byText = (selector: string, text: string) => $$(selector).find((e) => e.textContent?.trim() === text) ?? null;
const PICKER_PLACEHOLDER = 'Search players, community & files…';
/** The picker's field: its own on a desktop, the overlay's on a phone. */
const pickerInput = () => $$('input').find((e) => e.getAttribute('placeholder') === PICKER_PLACEHOLDER) ?? null;
/** The dropdown (desktop) or the overlay (phone). */
const list = () => $('.z-\\[9999\\]');
/** A row of the list, by its label. */
const row = (name: string) => [...(list()?.querySelectorAll('button') ?? [])].find((b) => b.querySelector('span.text-sm')?.textContent === name) ?? null;
const uploadRow = () => [...(list()?.querySelectorAll('button') ?? [])].find((b) => b.textContent?.trim() === 'Upload a CSV file…') ?? null;
const chip = () => $('div[title="Click to change"]');
const tapTarget = () => $('div[role="button"]');
const focus = (e: Element | null) => (e as HTMLElement | null)?.focus();
const blur = (e: Element | null) => (e as HTMLElement | null)?.blur();
const mouseenter = (e: Element | null) => void e?.dispatchEvent(new MouseEvent('mouseenter'));
/** A field's value is a property, which the recording doesn't show: log it. */
const field = (label: string, get: () => Element | null) => ({
  name: `read ${label}`,
  act: (log: Log) => log(`${label} ${JSON.stringify((get() as HTMLInputElement | null)?.value ?? null)}`),
});

/**
 * A file as the picker reads it. jsdom's File has neither text() nor stream(), so this is the part
 * of one the parsers use; `size` decides the path (over 20 MB streams, and keeps nothing).
 */
const csvFile = (name: string, text: string, size = text.length) => ({
  name,
  size,
  type: 'text/csv',
  text: async () => text,
  stream: () => new Response(text).body,
});
/** Chooses files in the picker's file input, as the browser's dialog does. */
const choose = async (files: unknown[]) => {
  const input = $('input[type="file"]') as HTMLInputElement;
  Object.defineProperty(input, 'files', { configurable: true, value: files });
  input.dispatchEvent(new Event('change', { bubbles: true }));
  await settle();
};
/** Logs a click on the file input: the browser would open its file dialog. */
const watchFileDialog = { name: 'watch the file dialog', act: (log: Log) => void $('input[type="file"]')?.addEventListener('click', () => log('file dialog')) };

type Control = MockServicesControl;
/** The keys the mock's own sources keep in its storage: the pickers' recents and a picker's kept upload. */
const sourceKeys = (stored: Record<string, string>) =>
  Object.fromEntries(Object.entries(stored).filter(([key]) => key === 'tpg_recent_datasets' || key.startsWith('tpg_csv_')));
/**
 * Fresh mock services for a case, with localStorage as their storage (as the shell's): the
 * pickers' selections go there. The mock's sources (the recents, a kept upload) keep theirs in the
 * mock's own storage, seeded with the case's seed; what they hold at the end is logged.
 */
function services(k: Kit, log: Log, options: MockServicesOptions = {}, setup?: (c: Control) => void, wrap?: (s: Services) => Services): Services {
  const seed: Record<string, string> = {};
  for (let i = 0; i < localStorage.length; i++) {
    const key = localStorage.key(i) as string;
    seed[key] = localStorage.getItem(key) as string;
  }
  const made = k.createMockServices({ storage: sourceKeys(seed), ...options });
  setup?.(made.control);
  onCleanup(() => log(`the sources' storage ${JSON.stringify(sourceKeys(made.control.storage()))}`));
  const s = { ...made.services, storage: localStorage };
  return wrap ? wrap(s) : s;
}
/** The services with the player list answering after `ms` (real time), so its loading row shows. */
const slowPlayers =
  (ms: number) =>
  (s: Services): Services => ({
    ...s,
    sources: { ...s.sources, fetchPlayers: (f?: boolean) => new Promise((r) => setTimeout(() => r(s.sources.fetchPlayers(f)), ms)) },
  });
/** The services with one source failing: the player list or a player's points rejecting, a CSV-page file without points. */
const failing =
  (what: 'fetchPlayers' | 'fetchPlayerData' | 'loadEditorFilePoints') =>
  (s: Services): Services => {
    const reject = async () => Promise.reject(new Error(`${what} failed`));
    const sources = { ...s.sources };
    if (what === 'loadEditorFilePoints') sources.loadEditorFilePoints = async () => null;
    else if (what === 'fetchPlayers') sources.fetchPlayers = reject;
    else sources.fetchPlayerData = reject;
    return { ...s, sources };
  };

// ─── places (public landmarks) and data ───
const EIFFEL: LatLng & { description: string } = { lat: 48.8584, lng: 2.2945, description: 'Eiffel Tower' };
const COLOSSEUM = { lat: 41.8902, lng: 12.4922, description: 'Colosseum' };
/** About a metre from the Eiffel Tower: merged into it unless the page keeps nearby points. */
const NEAR_EIFFEL = { lat: 48.85841, lng: 2.29451, description: 'Eiffel Tower, the south pillar' };
const TOKYO_TOWER = { lat: 35.6586, lng: 139.7454, description: 'Tokyo Tower' };

const dataset = (id: string, name: string, points: (LatLng & { description?: string })[], modifiedAt = CLOCK - DAY): MockDataset => ({
  id,
  name,
  points,
  createdAt: CLOCK - 10 * DAY,
  modifiedAt,
});
/** A dataset with a near-duplicate pair. */
const NEARBY = dataset('dataset-near', 'Nearby pair', [EIFFEL, NEAR_EIFFEL, COLOSSEUM]);
/** A CSV upload's text (with the near pair, so it is deduplicated unless kept). */
const UPLOAD_TEXT = 'lat,lng,description\n48.8584,2.2945,Eiffel Tower\n48.85841,2.29451,South pillar\n35.6586,139.7454,Tokyo Tower\n';

/** 53 extra players (more than UserSearch lists without a query), with letters for names. */
const MANY_PLAYERS: MockPlayer[] = Array.from({ length: 53 }, (_, i) => {
  const name = `player-${String.fromCharCode(97 + Math.floor(i / 26))}${String.fromCharCode(97 + (i % 26))}`;
  return { id: `tracker:${name}`, name, points: i % 3 ? [] : [TOKYO_TOWER] };
});
/** A player whose username differs from their name (UserSearch shows both). */
const NAMED: MockPlayer = { id: 'tracker:player-q', name: 'Player Q', username: 'player-q', points: [COLOSSEUM] };

/** A community CSV as the list gives it (the fields the widgets read, and the rest as the mock's). */
const csvEntry = (discord_id: string, display_name: string, point_count: number, username = display_name.toLowerCase().replace(' ', '-')) => ({
  schema_version: 1,
  discord_id,
  display_name,
  display_name_source: 'discord_username',
  username,
  point_count,
  country_count: 1,
  continent_count: 1,
  countries: ['FR'],
  continents: ['EU'],
  last_updated_ms: CLOCK - DAY,
  visibility: 'public',
});

const SELECTION = (key: string, value: unknown) => ({ [`tpg_selection_${key}`]: JSON.stringify(value) });
const RECENT = (kind: 'player' | 'community' | 'file', id: string, name: string, ago: number) => ({ kind, id, name, ts: CLOCK - ago });

// ─── the polygon filter: a page's state, every call logged ───

type Mode = 'inside' | 'outside';
interface FilterOptions {
  polygons?: number;
  fileName?: string | null;
  active?: boolean;
  loading?: boolean;
  mode?: Mode;
  /** How the My Maps import ends: loaded, a thrown Error, or a thrown non-Error. */
  myMaps?: 'ok' | 'error' | 'string';
}
/** Squares around public landmarks, as a GeoJSON or KML file gives them. */
function polygons(n: number) {
  const centres = [EIFFEL, COLOSSEUM, TOKYO_TOWER, { lat: 51.5055, lng: -0.0754 }];
  return {
    type: 'FeatureCollection' as const,
    features: Array.from({ length: n }, (_, i) => {
      const c = centres[i % centres.length];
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
/**
 * Lets the My Maps fetch of the case's filter answer: the mock holds it until a step calls this. A timer
 * of the mock's own would race the harness's, which takes the frame that must show "loading…".
 */
let answerMyMaps: (() => void) | undefined;
function filterState(log: Log, o: FilterOptions = {}) {
  const [data, setData] = createSignal<ReturnType<typeof polygons> | null>(o.polygons === undefined ? null : polygons(o.polygons));
  const [fileName, setFileName] = createSignal<string | null>(o.fileName ?? (o.polygons === undefined ? null : 'areas.geojson'));
  const [visible, setVisible] = createSignal(o.polygons !== undefined);
  const [loading, setLoading] = createSignal(o.loading ?? false);
  const [active, setActive] = createSignal(o.active ?? o.polygons !== undefined);
  const [mode, setMode] = createSignal<Mode>(o.mode ?? 'inside');
  return {
    polygonFilterData: data,
    polygonFilterFileName: fileName,
    polygonFilterVisible: visible,
    setPolygonFilterVisible: (v: boolean) => {
      log(`setPolygonFilterVisible ${v}`);
      setVisible(v);
    },
    polygonFilterLoading: loading,
    polygonFilterActive: active,
    polygonFilterMode: mode,
    setPolygonFilterMode: (m: Mode) => {
      log(`setPolygonFilterMode ${m}`);
      setMode(m);
    },
    promptPolygonFilterUpload: () => log('promptPolygonFilterUpload'),
    clearPolygonFilter: () => {
      log('clearPolygonFilter');
      setData(null);
      setFileName(null);
      setVisible(false);
      setActive(false);
    },
    // As the store does: loading while it fetches, then the polygons, or the failure thrown. The fetch
    // answers when the case's next step says so (answerMyMaps).
    loadPolygonFilterFromMyMaps: async (url: string) => {
      log(`loadPolygonFilterFromMyMaps ${url}`);
      setLoading(true);
      await new Promise<void>((answer) => {
        answerMyMaps = answer;
      });
      setLoading(false);
      if (o.myMaps === 'error') throw new Error('No polygon features found in My Maps data');
      if (o.myMaps === 'string') throw 'offline';
      setData(polygons(2));
      setFileName('My Maps');
      setVisible(true);
      setActive(true);
    },
  };
}

/** A My Maps link (the shape isMyMapsUrl takes), and links that aren't one. */
const MY_MAPS_URL = 'https://www.google.com/maps/d/viewer?mid=example-map';
const NOT_MY_MAPS = 'https://example.invalid/areas.kml';

export function cases(k: Kit): Case[] {
  const out: Case[] = [];
  const add = (c: Case) => out.push(c);
  /** A case over fresh mock services, inside a router. */
  const withServices =
    (view: (log: Log) => JSX.Element, options: MockServicesOptions = {}, setup?: (c: Control) => void, wrap?: (s: Services) => Services) =>
    (log: Log) => {
      const s = services(k, log, options, setup, wrap);
      return routed(() => <k.Provide services={s}>{view(log)}</k.Provide>);
    };

  // ─── DataSourcePicker ───

  interface PickerOptions {
    label?: string;
    storageKey?: string;
    keepNearby?: boolean;
    userRequest?: { id: string; name: string } | null;
  }
  /** Set by the picker's host: a user request from outside (a deep link). */
  let requestUser: ((r: { id: string; name: string } | null) => void) | undefined;
  function PickerHost(p: { log: Log; o: PickerOptions }) {
    const [req, setReq] = createSignal(p.o.userRequest ?? null);
    requestUser = setReq;
    return (
      <k.DataSourcePicker
        label={p.o.label}
        storageKey={p.o.storageKey}
        keepNearby={p.o.keepNearby}
        onDataLoaded={(points: unknown[], source: string, name: string, id?: string) =>
          p.log(`dataLoaded ${source} ${JSON.stringify(name)} ${id ?? '-'} ${JSON.stringify(points)}`)
        }
        userRequest={req()}
        onUserRequestConsumed={() => {
          p.log('userRequestConsumed');
          setReq(null);
        }}
      />
    );
  }
  const picker = (o: PickerOptions = {}, options: MockServicesOptions = {}, setup?: (c: Control) => void, wrap?: (s: Services) => Services) =>
    withServices((log) => <PickerHost log={log} o={o} />, options, setup, wrap);
  const open = { name: 'focus the field', act: () => focus(pickerInput()) };
  const type = (q: string) => ({ name: `type ${JSON.stringify(q)}`, act: () => typeInto(pickerInput(), q) });
  const press = (k: string) => ({ name: k, act: () => void key(pickerInput(), k) });
  /** After a load: the chip, then the query cleared, to browse the list again. */
  const browseAgain = [{ name: 'the chip', act: () => click(chip()) }, type('')];

  // browse: what the empty field lists
  add({ id: 'DataSourcePicker: closed, with a label', view: picker({ label: 'Dataset A' }) });
  add({ id: 'DataSourcePicker browse: signed out', view: picker(), steps: [open] });
  add({ id: 'DataSourcePicker browse: signed in, the list-only CSV too', view: picker({}, { signedInAs: 'host' }), steps: [open] });
  {
    let control: Control | undefined;
    add({
      id: 'DataSourcePicker browse: the community list follows the sign-in',
      view: picker({}, {}, (c) => {
        control = c;
      }),
      steps: [open, { name: 'sign in as the owner', act: () => control!.signIn('owner') }, { name: 'sign out', act: () => control!.signOut() }],
    });
  }
  add({
    id: 'DataSourcePicker browse: recents first, and hidden below; a gone file dropped, an old file id followed',
    seed: {
      tpg_recent_datasets: JSON.stringify([
        RECENT('file', 'legacy-7', 'Old landmarks', 1000),
        RECENT('player', 'tracker:player-c', 'player-c', 2000),
        RECENT('community', HOST_ID, 'Player F', 3000),
        RECENT('file', 'dataset-gone', 'Gone', 4000),
        RECENT('player', 'tracker:player-zz', 'player-zz', 5000),
      ]),
    },
    view: picker({ storageKey: 'recents' }, { legacyIds: { 'legacy-7': 'dataset-1' } }),
    steps: [open, { name: 'the old file', act: () => click(row('Old landmarks')) }, ...browseAgain],
  });
  add({
    id: 'DataSourcePicker browse: six recents, five shown; a recent player loads',
    seed: {
      tpg_recent_datasets: JSON.stringify(
        ['a', 'b', 'c', 'd']
          .map((x, i) => RECENT('player', `tracker:player-${x}`, `player-${x}`, (i + 1) * 1000))
          .concat([RECENT('file', 'dataset-2', 'Harbours', 5000), RECENT('file', 'dataset-1', 'European landmarks', 6000)]),
      ),
    },
    view: picker(),
    steps: [open, { name: 'the fourth', act: () => click(row('player-d')) }, ...browseAgain],
  });
  add({ id: 'DataSourcePicker browse: an unreadable recents list', seed: { tpg_recent_datasets: '{not json' }, view: picker(), steps: [open] });
  add({ id: 'DataSourcePicker browse: eight players at most', view: picker({}, { players: MANY_PLAYERS }), steps: [open] });

  // search: the groups ranked by their best match
  add({ id: 'DataSourcePicker search: players and community, ties keep Players first', view: picker(), steps: [open, type('player')] });
  add({ id: 'DataSourcePicker search: a file fits best', view: picker(), steps: [open, type('harb')] });
  add({ id: 'DataSourcePicker search: the community fits best', view: picker(), steps: [open, type('Player F')] });
  add({
    id: 'DataSourcePicker search: an alias, signed in (the alias map)',
    view: picker({}, { signedInAs: 'owner' }),
    steps: [open, type('player-a-alt'), type('bee')],
  });
  add({ id: 'DataSourcePicker search: an alias, signed out', view: picker(), steps: [open, type('player-a-alt')] });
  add({ id: 'DataSourcePicker search: no matches', view: picker(), steps: [open, type('zzzz'), type('  '), type('  landmarks  ')] });
  add({
    id: 'DataSourcePicker search: five players and four of each at most (browsing: eight, three, three)',
    view: picker(
      {},
      { players: MANY_PLAYERS, datasets: Array.from({ length: 6 }, (_, i) => dataset(`ds-${i}`, `player list ${String.fromCharCode(97 + i)}`, [EIFFEL])) },
      (c) =>
        c.mock.control.edit((state) => {
          for (const x of ['m', 'n', 'o']) {
            const meta = {
              ...structuredClone(state.csvs.get(OWNER_ID)!.meta),
              discord_id: `csv-${x}`,
              display_name: `Player ${x.toUpperCase()}`,
              username: `player-${x}`,
              server: undefined,
            };
            state.csvs.set(meta.discord_id, { meta, csv: 'lat,lng\n48.8584,2.2945\n' });
          }
        }),
    ),
    steps: [open, type('player')],
  });

  // the keyboard and the upload row
  add({
    id: 'DataSourcePicker keys: down to the upload row and back, Enter loads',
    view: picker(),
    steps: [
      open,
      type('player'),
      press('ArrowDown'),
      press('ArrowDown'),
      press('ArrowUp'),
      press('ArrowUp'),
      press('ArrowUp'),
      ...Array.from({ length: 8 }, () => press('ArrowDown')),
      press('ArrowUp'),
      press('Enter'),
    ],
  });
  add({ id: 'DataSourcePicker keys: Enter on the first row loads it', view: picker(), steps: [open, type('harb'), press('ArrowDown'), press('Enter')] });
  add({
    id: 'DataSourcePicker keys: Enter on the upload row opens the file dialog',
    view: picker(),
    steps: [watchFileDialog, open, type('harb'), press('ArrowDown'), press('ArrowDown'), press('ArrowDown'), press('Enter')],
  });
  add({
    id: 'DataSourcePicker keys: Enter with nothing highlighted, Escape, keys while closed',
    view: picker(),
    steps: [
      open,
      press('Enter'),
      type('harb'),
      press('Escape'),
      press('ArrowDown'),
      press('Enter'),
      type('player'),
      {
        name: 'refocus',
        act: () => {
          blur(pickerInput());
          focus(pickerInput());
        },
      },
    ],
  });
  add({
    id: 'DataSourcePicker mouse: hovering moves the highlight, the upload row and the field button',
    view: picker(),
    steps: [
      watchFileDialog,
      open,
      { name: 'hover a row', act: () => mouseenter(row('player-b')) },
      { name: 'hover the upload row', act: () => mouseenter(uploadRow()) },
      { name: 'click the upload row', act: () => click(uploadRow()) },
      { name: 'the field’s upload button', act: () => click($('button[title="Upload a CSV file"]')) },
    ],
  });
  add({
    id: 'DataSourcePicker mouse: a press outside closes it',
    view: picker(),
    steps: [
      open,
      { name: 'press inside the list', act: () => click(list()?.querySelector('div') ?? null) },
      { name: 'press outside', act: () => click(document.body) },
    ],
  });

  // each source loading
  add({
    id: 'DataSourcePicker loads: a player, kept and remembered',
    view: picker({ storageKey: 'a' }),
    steps: [open, { name: 'player-a', act: () => click(row('player-a')) }, ...browseAgain],
  });
  add({
    id: 'DataSourcePicker loads: a community CSV, kept and remembered',
    view: picker({ storageKey: 'a' }),
    steps: [open, { name: 'Player A', act: () => click(row('Player A')) }],
  });
  add({
    id: 'DataSourcePicker loads: a CSV-page file, linked',
    view: picker({ storageKey: 'a' }),
    steps: [open, { name: 'Harbours', act: () => click(row('Harbours')) }],
  });
  add({
    id: 'DataSourcePicker loads: nearby points merged',
    view: picker({}, { datasets: [NEARBY] }),
    steps: [open, { name: 'the pair', act: () => click(row('Nearby pair')) }],
  });
  add({
    id: 'DataSourcePicker loads: nearby points kept',
    view: picker({ keepNearby: true }, { datasets: [NEARBY] }),
    steps: [open, { name: 'the pair', act: () => click(row('Nearby pair')) }],
  });
  add({
    id: 'DataSourcePicker loads: a player with no points, by a tracker id only',
    view: picker({}, { players: [{ id: 'tracker:player-z', name: '', points: [] }] }),
    steps: [open, { name: 'the nameless one', act: () => click($$('.z-\\[9999\\] button')[0] ?? null) }],
  });
  {
    let control: Control | undefined;
    add({
      id: 'DataSourcePicker loads: the loading row while a CSV comes',
      view: picker({}, {}, (c) => {
        control = c;
        c.mock.control.latency(150, 'GET /csvs/:id');
      }),
      steps: [
        open,
        { name: 'Harbours', act: () => click(row('Harbours')) },
        { name: 'the chip', act: () => click(chip()) },
        type('Player'),
        { name: 'Player A', act: () => click(row('Player A')) },
        { name: 'wait', act: () => settle(300) },
        { name: 'clear the latency', act: () => control!.mock.control.clearLatency() },
      ],
    });
  }

  // uploads
  add({
    id: 'DataSourcePicker upload: a small file, kept for the next visit',
    view: picker({ storageKey: 'up' }),
    steps: [{ name: 'choose it', act: () => choose([csvFile('mine.csv', UPLOAD_TEXT)]) }, field('the file input', () => $('input[type="file"]'))],
  });
  add({
    id: 'DataSourcePicker upload: a small file, no storage key',
    view: picker(),
    steps: [{ name: 'choose it', act: () => choose([csvFile('mine.csv', UPLOAD_TEXT)]) }],
  });
  add({
    id: 'DataSourcePicker upload: a large file, streamed, not kept, not merged',
    view: picker({ storageKey: 'up' }),
    steps: [{ name: 'choose it', act: () => choose([csvFile('huge.csv', UPLOAD_TEXT, 25 * 1024 * 1024)]) }],
  });
  add({ id: 'DataSourcePicker upload: the dialog cancelled', view: picker({ storageKey: 'up' }), steps: [{ name: 'choose nothing', act: () => choose([]) }] });
  add({
    id: 'DataSourcePicker upload: replaces a loaded player',
    view: picker({ storageKey: 'up' }),
    steps: [open, { name: 'player-b', act: () => click(row('player-b')) }, { name: 'choose a file', act: () => choose([csvFile('mine.csv', UPLOAD_TEXT)]) }],
  });

  // errors
  for (const code of ['no-permission', 'no-folder', 'unsupported'] as const)
    add({
      id: `DataSourcePicker errors: the local folder, ${code}`,
      view: picker({}, { settings: { playerSource: 'local' }, datasets: [] }, (c) => {
        c.setLocalFolderError(code);
        c.mock.control.reset('empty');
      }),
      steps: [open, type('player')],
    });
  add({
    id: 'DataSourcePicker errors: the player list fails',
    view: picker({}, { datasets: [] }, (c) => c.mock.control.reset('empty'), failing('fetchPlayers')),
    steps: [open],
  });
  add({
    id: 'DataSourcePicker errors: the player list is slow',
    view: picker({}, {}, undefined, slowPlayers(120)),
    steps: [open, { name: 'wait', act: () => settle(250) }],
  });
  add({
    id: 'DataSourcePicker errors: a player fails to load, the last dataset stays',
    view: picker({ storageKey: 'e' }, {}, undefined, failing('fetchPlayerData')),
    steps: [
      open,
      { name: 'Harbours', act: () => click(row('Harbours')) },
      { name: 'the chip', act: () => click(chip()) },
      type('player-a'),
      { name: 'player-a', act: () => click(row('player-a')) },
    ],
  });
  add({
    id: 'DataSourcePicker errors: a CSV-page file without points',
    view: picker({ storageKey: 'e' }, {}, undefined, failing('loadEditorFilePoints')),
    steps: [open, { name: 'Harbours', act: () => click(row('Harbours')) }],
  });
  add({
    id: 'DataSourcePicker errors: a community CSV that fails, then one that loads',
    view: picker({ storageKey: 'e' }, {}, (c) => c.mock.control.fail('GET /csvs/:id', { status: 500 }, { times: 1 })),
    steps: [open, { name: 'Player A', act: () => click(row('Player A')) }, open, { name: 'Player F', act: () => click(row('Player F')) }],
  });
  add({ id: 'DataSourcePicker errors: the community list fails', view: picker({}, {}, (c) => c.mock.control.fail('GET /csvs', 'network')), steps: [open] });

  // the tracker: the nudge to import, and the paused notice in the list
  add({
    id: 'DataSourcePicker tracker: nothing imported, nothing else',
    view: picker({}, { trackerImportedAt: null, datasets: [] }, (c) => c.mock.control.reset('empty')),
    steps: [open, type('player'), { name: 'go to import', act: () => click(byText('a', 'Go to import →')) }],
  });
  add({ id: 'DataSourcePicker tracker: nothing imported, but files', view: picker({}, { trackerImportedAt: null }), steps: [open, type('zzzz')] });
  add({
    id: 'DataSourcePicker tracker: a local folder needs no import',
    view: picker({}, { trackerImportedAt: null, settings: { playerSource: 'local' }, datasets: [] }, (c) => c.mock.control.reset('empty')),
    steps: [open],
  });
  add({ id: 'DataSourcePicker tracker: paused, signed out', view: picker({}, { trackerImportedAt: CLOCK - 3 * DAY }), steps: [open, type('harb')] });
  add({
    id: 'DataSourcePicker tracker: paused, but the list is a local folder',
    view: picker({}, { trackerImportedAt: CLOCK - 3 * DAY, settings: { playerSource: 'local' } }),
    steps: [open],
  });

  // restoring a selection from storage
  add({
    id: 'DataSourcePicker restores: a player',
    seed: SELECTION('r', { mode: 'user', discordId: 'tracker:player-b', userName: 'player-b' }),
    view: picker({ storageKey: 'r' }),
  });
  add({
    id: 'DataSourcePicker restores: a player the tracker lost',
    seed: SELECTION('r', { mode: 'user', discordId: 'tracker:player-gone', userName: 'player-gone' }),
    view: picker({ storageKey: 'r' }),
  });
  add({
    id: 'DataSourcePicker restores: a player from no known source',
    seed: SELECTION('r', { mode: 'user', discordId: 'elsewhere:player-x', userName: 'player-x' }),
    view: picker({ storageKey: 'r' }),
  });
  add({
    id: 'DataSourcePicker restores: a community CSV',
    seed: SELECTION('r', { mode: 'community', communityId: OWNER_ID, communityName: 'Old name' }),
    view: picker({ storageKey: 'r' }),
  });
  add({
    id: 'DataSourcePicker restores: a community CSV that is gone',
    seed: SELECTION('r', { mode: 'community', communityId: NO_CSV_ID, communityName: 'Player E' }),
    view: picker({ storageKey: 'r' }),
  });
  add({
    id: 'DataSourcePicker restores: a list-only CSV, signed out',
    seed: SELECTION('r', { mode: 'community', communityId: MEMBER_ID, communityName: 'player-b' }),
    view: picker({ storageKey: 'r' }),
  });
  add({
    id: 'DataSourcePicker restores: a CSV-page file',
    seed: SELECTION('r', { mode: 'csv', csvSourceType: 'editor', editorFileId: 'dataset-2', filename: 'Harbours' }),
    view: picker({ storageKey: 'r' }),
  });
  add({
    id: 'DataSourcePicker restores: a CSV-page file by its old id, kept as it was saved',
    seed: SELECTION('r', { mode: 'csv', csvSourceType: 'editor', editorFileId: 'legacy-7', filename: 'Old landmarks' }),
    view: picker({ storageKey: 'r' }, { legacyIds: { 'legacy-7': 'dataset-1' } }),
  });
  add({
    id: 'DataSourcePicker restores: a CSV-page file that is gone',
    seed: SELECTION('r', { mode: 'csv', csvSourceType: 'editor', editorFileId: 'dataset-gone', filename: 'Gone' }),
    view: picker({ storageKey: 'r' }),
  });
  add({
    id: 'DataSourcePicker restores: an upload',
    seed: {
      ...SELECTION('r', { mode: 'csv', csvSourceType: 'upload', filename: 'mine.csv' }),
      tpg_csv_r: JSON.stringify({ content: UPLOAD_TEXT, filename: 'mine.csv', savedAt: CLOCK - DAY }),
    },
    view: picker({ storageKey: 'r' }),
  });
  add({
    id: 'DataSourcePicker restores: an upload whose text is gone',
    seed: SELECTION('r', { mode: 'csv', csvSourceType: 'upload', filename: 'mine.csv' }),
    view: picker({ storageKey: 'r' }),
  });
  add({ id: 'DataSourcePicker restores: nothing from an unreadable selection', seed: { tpg_selection_r: '{"mode":' }, view: picker({ storageKey: 'r' }) });
  add({ id: 'DataSourcePicker restores: nothing from incomplete ones', seed: SELECTION('r', { mode: 'user' }), view: picker({ storageKey: 'r' }) });
  add({
    id: 'DataSourcePicker restores: nothing without a storage key',
    seed: SELECTION('r', { mode: 'user', discordId: 'tracker:player-b', userName: 'player-b' }),
    view: picker(),
  });

  // a user requested from outside (an imported deep link)
  add({ id: 'DataSourcePicker userRequest: at mount', view: picker({ storageKey: 'q', userRequest: { id: 'tracker:player-d', name: 'player-d' } }) });
  add({
    id: 'DataSourcePicker userRequest: over a restored selection, then another',
    seed: SELECTION('q', { mode: 'csv', csvSourceType: 'editor', editorFileId: 'dataset-2', filename: 'Harbours' }),
    view: picker({ storageKey: 'q', userRequest: { id: 'tracker:player-c', name: 'player-c' } }),
    steps: [{ name: 'request another', act: () => requestUser!({ id: 'tracker:player-gone', name: 'Someone' }) }],
  });

  // the chip: editing, clearing
  add({
    id: 'DataSourcePicker chip: click to change, Escape keeps it',
    view: picker({ storageKey: 'c' }),
    steps: [
      open,
      { name: 'player-a', act: () => click(row('player-a')) },
      { name: 'the chip', act: () => click(chip()) },
      field('the field', pickerInput),
      press('Escape'),
    ],
  });
  add({
    id: 'DataSourcePicker chip: change it to another',
    view: picker({ storageKey: 'c' }),
    steps: [
      open,
      { name: 'Harbours', act: () => click(row('Harbours')) },
      { name: 'the chip', act: () => click(chip()) },
      type('player-c'),
      { name: 'player-c', act: () => click(row('player-c')) },
    ],
  });
  add({
    id: 'DataSourcePicker chip: cleared',
    view: picker({ storageKey: 'c' }),
    steps: [open, { name: 'player-a', act: () => click(row('player-a')) }, { name: 'clear', act: () => click($('button[aria-label="Clear dataset"]')) }],
  });
  add({
    id: 'DataSourcePicker chip: cleared, no storage key',
    view: picker(),
    steps: [open, { name: 'Player F', act: () => click(row('Player F')) }, { name: 'clear', act: () => click($('button[aria-label="Clear dataset"]')) }],
  });

  // the CSV page's files, live
  {
    let control: Control | undefined;
    add({
      id: 'DataSourcePicker live: another tab changes the files (the storage event)',
      view: picker({}, {}, (c) => {
        control = c;
      }),
      steps: [
        { name: 'a file is added', act: () => control!.setDatasets([dataset('dataset-3', 'Towers', [TOKYO_TOWER, EIFFEL])]) },
        open,
        { name: 'another key changes', act: () => void window.dispatchEvent(new StorageEvent('storage', { key: 'tpg_other' })) },
        { name: 'the files change', act: () => void window.dispatchEvent(new StorageEvent('storage', { key: 'tpg_datasets_index' })) },
      ],
    });
  }
  {
    let control: Control | undefined;
    add({
      id: 'DataSourcePicker live: the linked file is edited, reloaded quietly at the 2 s poll',
      view: picker({ storageKey: 'l' }, {}, (c) => {
        control = c;
      }),
      steps: [
        open,
        { name: 'European landmarks', act: () => click(row('European landmarks')) },
        {
          name: 'the file is edited',
          act: () =>
            control!.setDatasets([dataset('dataset-1', 'European landmarks', [EIFFEL, COLOSSEUM], CLOCK), dataset('dataset-2', 'Harbours', [TOKYO_TOWER])]),
        },
        { name: 'past the poll', act: () => settle(2200) },
      ],
    });
  }

  {
    let control: Control | undefined;
    add({
      id: 'DataSourcePicker live: a player replaces the linked file, whose edits then stay out',
      view: picker({ storageKey: 'l' }, {}, (c) => {
        control = c;
      }),
      steps: [
        open,
        { name: 'European landmarks', act: () => click(row('European landmarks')) },
        { name: 'the chip', act: () => click(chip()) },
        type('player-b'),
        { name: 'player-b', act: () => click(row('player-b')) },
        { name: 'the file is edited', act: () => control!.setDatasets([dataset('dataset-1', 'European landmarks', [EIFFEL, COLOSSEUM], CLOCK)]) },
        { name: 'past the poll', act: () => settle(2200) },
      ],
    });
  }

  // phones: a tap target and the full-screen overlay
  add({
    id: 'DataSourcePicker phone: the overlay, a search, a row',
    viewport: 'phone',
    view: picker({ storageKey: 'p' }),
    steps: [
      { name: 'tap', act: () => click(tapTarget()) },
      { name: 'type', act: () => typeInto(pickerInput(), 'harb') },
      { name: 'back', act: () => click($('button[aria-label="Back"]')) },
      { name: 'tap again', act: () => click(tapTarget()) },
      field('the overlay field', pickerInput),
      { name: 'type', act: () => typeInto(pickerInput(), 'harb') },
      press('ArrowDown'),
      { name: 'Harbours', act: () => click(row('Harbours')) },
      { name: 'the chip', act: () => click(chip()) },
      field('the overlay field', pickerInput),
      { name: 'back', act: () => click($('button[aria-label="Back"]')) },
      { name: 'clear', act: () => click($('button[aria-label="Clear dataset"]')) },
      { name: 'tap again', act: () => click(tapTarget()) },
      field('the overlay field', pickerInput),
    ],
  });
  add({
    id: 'DataSourcePicker phone: keys on the tap target, the upload buttons',
    viewport: 'phone',
    view: picker(),
    steps: [
      watchFileDialog,
      { name: 'Enter', act: () => void key(tapTarget(), 'Enter') },
      { name: 'back', act: () => click($('button[aria-label="Back"]')) },
      { name: 'Space', act: () => void key(tapTarget(), ' ') },
      { name: 'the overlay’s upload', act: () => click($$('button[title="Upload a CSV file"]').at(-1) ?? null) },
      { name: 'another key does nothing', act: () => void key(tapTarget(), 'a') },
      { name: 'the tap target’s upload', act: () => click($('div[role="button"] button[title="Upload a CSV file"]')) },
    ],
  });
  add({
    id: 'DataSourcePicker phone: a restored chip, changed and cleared',
    viewport: 'phone',
    seed: SELECTION('p', { mode: 'user', discordId: 'tracker:player-a', userName: 'player-a' }),
    view: picker({ storageKey: 'p' }),
    steps: [
      { name: 'the chip', act: () => click(chip()) },
      field('the overlay field', pickerInput),
      { name: 'back', act: () => click($('button[aria-label="Back"]')) },
      { name: 'clear', act: () => click($('button[aria-label="Clear dataset"]')) },
    ],
  });

  // ─── UserSearch ───

  interface SearchOptions {
    placeholder?: string;
    initialQuery?: string;
    autofocus?: boolean;
    inputClass?: string;
    community?: ReturnType<typeof csvEntry>[];
    onCommunity?: boolean;
  }
  const userSearch = (o: SearchOptions = {}, options: MockServicesOptions = {}, setup?: (c: Control) => void, wrap?: (s: Services) => Services) =>
    withServices(
      (log) => (
        <k.UserSearch
          onSelect={(u: unknown) => log(`select ${JSON.stringify(u)}`)}
          placeholder={o.placeholder}
          initialQuery={o.initialQuery}
          autofocus={o.autofocus}
          inputClass={o.inputClass}
          communityEntries={o.community}
          onSelectCommunity={
            o.onCommunity === false ? undefined : (e: { discord_id: string; display_name: string }) => log(`selectCommunity ${e.discord_id} ${e.display_name}`)
          }
        />
      ),
      options,
      setup,
      wrap,
    );
  const searchField = () => $('input');
  const sFocus = { name: 'focus', act: () => focus(searchField()) };
  const sRefocus = {
    name: 'refocus',
    act: () => {
      blur(searchField());
      focus(searchField());
    },
  };
  const sType = (q: string) => ({ name: `type ${JSON.stringify(q)}`, act: () => typeInto(searchField(), q) });
  const sPress = (k: string) => ({ name: k, act: () => void key(searchField(), k) });
  const sRow = (text: string) =>
    [...(list()?.querySelectorAll('div.cursor-pointer') ?? [])].find((d) => d.querySelector('span.text-sm')?.textContent?.trim() === text) ?? null;
  const COMMUNITY = [csvEntry(MEMBER_ID, 'player-b', 2), csvEntry(HOST_ID, 'Player F', 1), csvEntry(OWNER_ID, 'Spring set', 3, 'player-a')];

  add({
    id: 'UserSearch: defaults, every player',
    view: userSearch(),
    steps: [sFocus, sType('player-c'), { name: 'select it', act: () => click(sRow('player-c')) }, field('the field', searchField)],
  });
  add({
    id: 'UserSearch: its own placeholder, class and query',
    view: userSearch({ placeholder: 'Find a player', inputClass: 'w-full', initialQuery: 'player-b' }),
    steps: [field('the field', searchField), sFocus],
  });
  add({ id: 'UserSearch: autofocus opens it', view: userSearch({ autofocus: true }) });
  add({
    id: 'UserSearch: a name and a username',
    view: userSearch({}, { players: [NAMED, ...MANY_PLAYERS.slice(0, 2)] }),
    steps: [sFocus, sType('q'), { name: 'select', act: () => click(sRow('Player Q')) }, field('the field', searchField)],
  });
  add({
    id: 'UserSearch: a CSV linked by its player’s display name, not the username',
    view: userSearch({ community: [csvEntry(MEMBER_ID, 'player q', 1), csvEntry(HOST_ID, 'player-q', 2)] }, { players: [NAMED] }),
    steps: [sFocus],
  });
  add({
    id: 'UserSearch: the keyboard',
    view: userSearch(),
    steps: [
      sFocus,
      sPress('ArrowUp'),
      sPress('ArrowDown'),
      sPress('ArrowDown'),
      ...Array.from({ length: 4 }, () => sPress('ArrowDown')),
      sPress('ArrowUp'),
      sPress('Enter'),
      sRefocus,
      sPress('Escape'),
      sPress('ArrowDown'),
      sPress('Enter'),
      sRefocus,
    ],
  });
  add({ id: 'UserSearch: Enter on the first row', view: userSearch(), steps: [sFocus, sPress('ArrowDown'), sPress('Enter'), field('the field', searchField)] });
  add({
    id: 'UserSearch: Enter with nothing highlighted, a hover',
    view: userSearch(),
    steps: [sFocus, sPress('Enter'), { name: 'hover', act: () => mouseenter(sRow('player-d')) }, sPress('Enter')],
  });
  add({
    id: 'UserSearch: a press outside closes it, inside keeps it, a row’s text selects',
    view: userSearch(),
    steps: [
      sFocus,
      { name: 'press outside', act: () => click(document.body) },
      sRefocus,
      { name: 'press inside', act: () => click(list()) },
      { name: 'press a name', act: () => click(sRow('player-a')?.querySelector('span') ?? null) },
    ],
  });
  add({ id: 'UserSearch: more than fifty', view: userSearch({}, { players: MANY_PLAYERS }), steps: [sFocus, sType('player-b'), sType('')] });
  add({
    id: 'UserSearch: community CSVs under their players, and alone',
    view: userSearch({ community: COMMUNITY }),
    steps: [sFocus, sType('player'), sType('spring'), { name: 'select the CSV', act: () => click(sRow('Spring set')) }, field('the field', searchField)],
  });
  add({
    id: 'UserSearch: community CSVs, the keyboard across both kinds',
    view: userSearch({ community: COMMUNITY }),
    steps: [sFocus, sPress('ArrowDown'), sPress('ArrowDown'), sPress('ArrowDown'), sPress('Enter')],
  });
  add({
    id: 'UserSearch: a community CSV without a handler',
    view: userSearch({ community: COMMUNITY, onCommunity: false }),
    steps: [sFocus, sType('spring'), { name: 'select', act: () => click(sRow('Spring set')) }],
  });
  add({ id: 'UserSearch: no community CSVs given', view: userSearch({ community: [] }), steps: [sFocus, sType('player-b')] });
  add({
    id: 'UserSearch: nothing imported',
    view: userSearch({}, { trackerImportedAt: null }),
    steps: [sFocus, sType('zz'), { name: 'go to import', act: () => click(byText('a', 'Go to import →')) }],
  });
  add({ id: 'UserSearch: no users found', view: userSearch({}, { settings: { playerSource: 'local' } }), steps: [sFocus, sType('zz')] });
  for (const code of ['no-permission', 'no-folder', 'unsupported'] as const)
    add({
      id: `UserSearch: the local folder, ${code}`,
      view: userSearch({}, { settings: { playerSource: 'local' } }, (c) => c.setLocalFolderError(code)),
      steps: [sFocus],
    });
  add({ id: 'UserSearch: the list fails', view: userSearch({}, {}, undefined, failing('fetchPlayers')), steps: [sFocus] });
  add({ id: 'UserSearch: the list is slow', view: userSearch({}, {}, undefined, slowPlayers(120)), steps: [sFocus, { name: 'wait', act: () => settle(250) }] });

  // ─── TrackerPausedNotice ───

  const notice = (options: MockServicesOptions, setup?: (c: Control) => void, wrap?: (s: Services) => Services, cls?: string) =>
    withServices(() => <k.TrackerPausedNotice class={cls} />, options, setup, wrap);
  const notMock = (s: Services): Services => ({ ...s, api: { ...s.api, kind: 'worker' } });
  const signInButton = () => byText('button', 'Sign in');
  add({ id: 'TrackerPausedNotice: fresh data, nothing', view: notice({}) });
  add({ id: 'TrackerPausedNotice: no data, nothing', view: notice({ trackerImportedAt: null }) });
  add({ id: 'TrackerPausedNotice: two days old, signed in, nothing', view: notice({ trackerImportedAt: CLOCK - 2 * DAY, signedInAs: 'member' }) });
  {
    let control: Control | undefined;
    add({
      id: 'TrackerPausedNotice: signed out, on the mock (sign-in disabled)',
      view: notice(
        { trackerImportedAt: CLOCK - 2 * DAY },
        (c) => {
          control = c;
        },
        undefined,
        'm-2 mb-1',
      ),
      steps: [
        { name: 'Sign in', act: () => click(signInButton()) },
        { name: 'calls', act: (log) => log(`calls ${JSON.stringify(control!.calls())}`) },
      ],
    });
  }
  {
    let control: Control | undefined;
    add({
      id: 'TrackerPausedNotice: signed out, a real backend (sign-in works)',
      view: notice(
        { trackerImportedAt: CLOCK - 2 * DAY },
        (c) => {
          control = c;
        },
        notMock,
      ),
      steps: [
        { name: 'Sign in', act: () => click(signInButton()) },
        { name: 'calls', act: (log) => log(`calls ${JSON.stringify(control!.calls())}`) },
      ],
    });
  }
  {
    let control: Control | undefined;
    add({
      id: 'TrackerPausedNotice: follows the sign-in and the data’s age',
      view: notice({ trackerImportedAt: CLOCK - DAY }, (c) => {
        control = c;
      }),
      steps: [
        { name: 'sign in', act: () => control!.signIn('member') },
        { name: 'sign out', act: () => control!.signOut() },
        { name: 'signed in without servers', act: () => control!.signIn('noScope') },
        { name: '13 days', act: () => control!.setTrackerImportedAt(CLOCK - 13 * DAY) },
        { name: '20 days', act: () => control!.setTrackerImportedAt(CLOCK - 20 * DAY) },
        { name: '62 days', act: () => control!.setTrackerImportedAt(CLOCK - 62 * DAY) },
        { name: '100 days', act: () => control!.setTrackerImportedAt(CLOCK - 100 * DAY) },
        { name: 'under a day', act: () => control!.setTrackerImportedAt(CLOCK - 23 * HOUR) },
        { name: 'none', act: () => control!.setTrackerImportedAt(null) },
      ],
    });
  }

  // ─── PolygonFilter ───

  interface PolygonOptions extends FilterOptions {
    total?: number;
    filtered?: number;
    counts?: boolean;
  }
  const polygonFilter =
    (o: PolygonOptions = {}) =>
    (log: Log) => {
      const f = filterState(log, o);
      return (
        <k.PolygonFilter
          filter={f}
          storageKey="polygon-test"
          totalPoints={o.counts ? () => o.total ?? 0 : undefined}
          filteredPoints={o.counts ? () => o.filtered ?? 0 : undefined}
        />
      );
    };
  const header = () => $('button');
  const urlField = () => $('input[type="text"]');
  /** The My Maps fetch answers (the mock held it, the frame before showing "loading…"), and what follows lands. */
  const myMapsAnswers = {
    name: 'wait',
    act: async () => {
      answerMyMaps?.();
      answerMyMaps = undefined;
      await settle(30);
    },
  };
  const button = (text: string) => byText('button', text);
  add({
    id: 'PolygonFilter off: the row, opened and closed',
    view: polygonFilter(),
    steps: [
      { name: 'open', act: () => click(header()) },
      { name: 'upload', act: () => click(button('Upload GeoJSON / KML')) },
      { name: 'close', act: () => click(header()) },
    ],
  });
  add({ id: 'PolygonFilter off: loading', view: polygonFilter({ loading: true }), steps: [{ name: 'open', act: () => click(header()) }] });
  add({
    id: 'PolygonFilter off: loaded but not active',
    view: polygonFilter({ polygons: 2, active: false }),
    steps: [{ name: 'open', act: () => click(header()) }],
  });
  add({ id: 'PolygonFilter on: inside three, with counts', view: polygonFilter({ polygons: 3, counts: true, total: 999, filtered: 214 }) });
  add({ id: 'PolygonFilter on: one, outside, no points yet', view: polygonFilter({ polygons: 1, mode: 'outside', counts: true, total: 0, filtered: 0 }) });
  add({ id: 'PolygonFilter on: without counts', view: polygonFilter({ polygons: 2 }) });
  add({
    id: 'PolygonFilter on: opened, the mode switched, replaced, cleared',
    view: polygonFilter({ polygons: 3, fileName: 'a-long-file-name-for-the-areas.kml', counts: true, total: 40, filtered: 12 }),
    steps: [
      { name: 'open', act: () => click(header()) },
      { name: 'keep outside', act: () => click(button('Keep outside')) },
      { name: 'keep outside again', act: () => click(button('Keep outside')) },
      { name: 'keep inside', act: () => click(button('Keep inside')) },
      { name: 'replace', act: () => click(button('Replace GeoJSON / KML')) },
      { name: 'clear', act: () => click(button('Clear')) },
    ],
  });
  add({
    id: 'PolygonFilter My Maps: not a My Maps link, then one (Import)',
    view: polygonFilter({ myMaps: 'ok' }),
    steps: [
      { name: 'open', act: () => click(header()) },
      { name: 'type a link', act: () => typeInto(urlField(), NOT_MY_MAPS) },
      { name: 'import', act: () => click(button('Import')) },
      { name: 'type a My Maps link', act: () => typeInto(urlField(), `  ${MY_MAPS_URL} `) },
      { name: 'import', act: () => click(button('Import')) },
      myMapsAnswers,
      field('the field', urlField),
    ],
  });
  add({
    id: 'PolygonFilter My Maps: Enter, and the import fails',
    view: polygonFilter({ myMaps: 'error' }),
    steps: [
      { name: 'open', act: () => click(header()) },
      { name: 'type a My Maps link', act: () => typeInto(urlField(), MY_MAPS_URL) },
      { name: 'another key', act: () => void key(urlField(), 'a') },
      { name: 'Enter', act: () => void key(urlField(), 'Enter') },
      myMapsAnswers,
      field('the field', urlField),
      {
        name: 'empty, Enter',
        act: () => {
          typeInto(urlField(), '');
          flush(); // Enter reads the field as the typing shows it
          key(urlField(), 'Enter');
        },
      },
    ],
  });
  add({
    id: 'PolygonFilter My Maps: a failure that is not an Error',
    view: polygonFilter({ myMaps: 'string' }),
    steps: [
      { name: 'open', act: () => click(header()) },
      { name: 'type a My Maps link', act: () => typeInto(urlField(), MY_MAPS_URL) },
      { name: 'import', act: () => click(button('Import')) },
      myMapsAnswers,
    ],
  });

  // ─── The pickers' keys (@tpg-kit/base's listKey), last so the
  // earlier recordings keep their frames. Each key logs whether the picker took it (preventDefault),
  // which no step above records: closed and open, on an empty list (DataSourcePicker's upload row
  // is still there), and on a highlight the rows shrank under without any typing.
  const logged = (field: () => Element | null, ...ks: string[]): Step[] =>
    ks.map((x) => ({ name: x, act: (log) => log(`${x}: ${key(field(), x) ? 'not prevented' : 'prevented'}`) }));
  const filesChange = (control: () => Control | undefined, list: MockDataset[]) => ({
    name: `the files change (${list.length})`,
    act: () => {
      control()?.setDatasets(list);
      window.dispatchEvent(new StorageEvent('storage', { key: 'tpg_datasets_index' }));
    },
  });
  add({
    id: 'DataSourcePicker keys: which keys it takes, closed and open',
    view: picker(),
    steps: [
      ...logged(pickerInput, 'ArrowDown', 'ArrowUp', 'Enter', 'Escape', 'a'),
      open,
      type('harb'),
      ...logged(pickerInput, 'a', 'Tab', 'ArrowDown', 'ArrowUp', 'Escape', 'ArrowDown', 'Enter', 'Escape'),
      {
        name: 'refocus',
        act: () => {
          blur(pickerInput());
          focus(pickerInput());
        },
      },
      ...logged(pickerInput, 'ArrowDown', 'Enter'),
      { name: 'wait', act: () => settle() },
    ],
  });
  add({
    id: 'DataSourcePicker keys: an empty list, the arrows land on the upload row',
    view: picker(),
    steps: [watchFileDialog, open, type('zzzz'), ...logged(pickerInput, 'Enter', 'ArrowUp', 'ArrowDown', 'ArrowDown', 'Enter')],
  });
  {
    let control: Control | undefined;
    add({
      id: 'DataSourcePicker keys: the rows shrink under the highlight, then Enter and Up',
      view: picker({}, {}, (c) => {
        control = c;
      }),
      steps: [
        watchFileDialog,
        open,
        type('harb'),
        ...logged(pickerInput, 'ArrowDown', 'ArrowDown'),
        filesChange(() => control, [dataset('dataset-1', 'European landmarks', [EIFFEL, COLOSSEUM])]),
        ...logged(pickerInput, 'Enter', 'ArrowUp', 'Enter'),
      ],
    });
  }
  {
    let control: Control | undefined;
    add({
      id: 'DataSourcePicker keys: browsing, the rows shrink under the highlight, then Enter and Down',
      view: picker({}, {}, (c) => {
        control = c;
      }),
      steps: [
        watchFileDialog,
        open,
        ...logged(pickerInput, ...Array.from({ length: 12 }, () => 'ArrowDown')),
        filesChange(() => control, [dataset('dataset-1', 'European landmarks', [EIFFEL, COLOSSEUM])]),
        ...logged(pickerInput, 'Enter', 'ArrowDown', 'Enter'),
      ],
    });
  }
  add({
    id: 'DataSourcePicker phone: which keys the overlay field takes',
    viewport: 'phone',
    view: picker(),
    steps: [
      { name: 'tap', act: () => click(tapTarget()) },
      ...logged(pickerInput, 'Tab', 'ArrowUp', 'ArrowDown', 'Escape'),
      { name: 'tap again', act: () => click(tapTarget()) },
      { name: 'type', act: () => typeInto(pickerInput(), 'harb') },
      ...logged(pickerInput, 'ArrowDown', 'Enter'),
      { name: 'wait', act: () => settle() },
    ],
  });
  add({
    id: 'UserSearch: which keys it takes, closed and open',
    view: userSearch(),
    steps: [
      ...logged(searchField, 'ArrowDown', 'ArrowUp', 'Enter', 'Escape', 'a'),
      sFocus,
      ...logged(searchField, 'a', 'Tab', 'ArrowDown', 'ArrowUp', 'Escape', 'ArrowDown', 'Enter', 'Escape'),
      sRefocus,
      ...logged(searchField, 'ArrowDown', 'Enter', 'Enter', 'Escape'),
    ],
  });
  add({
    id: 'UserSearch: keys on an empty list',
    view: userSearch(),
    steps: [sFocus, sType('zzzz'), ...logged(searchField, 'ArrowUp', 'Enter', 'ArrowDown', 'Enter', 'Escape')],
  });
  {
    let setCommunity: ((c: ReturnType<typeof csvEntry>[]) => void) | undefined;
    add({
      id: 'UserSearch: the rows shrink under the highlight, then Enter and the arrows',
      view: withServices((log) => {
        const [community, set] = createSignal(COMMUNITY);
        setCommunity = set;
        return (
          <k.UserSearch
            onSelect={(u: unknown) => log(`select ${JSON.stringify(u)}`)}
            communityEntries={community()}
            onSelectCommunity={(e: { discord_id: string; display_name: string }) => log(`selectCommunity ${e.discord_id} ${e.display_name}`)}
          />
        );
      }),
      steps: [
        sFocus,
        ...logged(searchField, ...Array.from({ length: 5 }, () => 'ArrowDown')),
        { name: 'the CSVs go', act: () => setCommunity?.([]) },
        ...logged(searchField, 'Enter', 'ArrowDown'),
        { name: 'the CSVs come back', act: () => setCommunity?.(COMMUNITY) },
        ...logged(searchField, 'ArrowDown'),
        { name: 'the CSVs go again', act: () => setCommunity?.([]) },
        ...logged(searchField, 'ArrowUp', 'Enter'),
      ],
    });
  }

  return out;
}
