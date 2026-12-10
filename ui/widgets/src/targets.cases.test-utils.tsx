// The equivalence cases of the target widgets. TargetCard (one target and many, the chips and
// their edit rows, Point/Line/Circle and the radius in km and miles, pasting many coordinates, the
// recents, the round import's rows and the provenance bar, the phone layout, the card around it),
// CoordinateInput, and the two hooks through probes. targets.equivalence.test.tsx plays them; a case
// uses only props, DOM events and the Kit.
//
// The services: each case builds its own createMockServices() (the Kit's) and renders under the
// Kit's Provide, the ServicesProvider. Its `storage` is localStorage, as the shell passes it, so the
// hook's writes are what the harness records.
//
// Before any case, the test file loads the country map (so the labels show at mount), installs the
// ui platform's storage (Card remembers its state through it) and freezes Date at CLOCK, the mock's
// epoch: isLiveRound and the recents' timestamps
// then don't depend on when the tests run. Timers stay real; no case but the one that waits for it
// lives the 3 s it takes a settled target set to be remembered.
//
// All synthetic (D24): the mock's cast, games and boards; public landmarks for coordinates. Nothing
// here is shown through toLocaleString().
import type { JSX } from '@solidjs/web';
import { createSignal, createStore, flush } from 'solid-js';
import type { TargetMode } from '@tpg-kit/geo';
import { $, $$, type Case, click, key, type Log, mousedown, paste, type Step, typeInto } from './equiv.test-utils';
import type { createMockServices as CreateMockServices, MockServicesControl, MockServicesOptions } from './mock';
import type { Services } from './services';
import type { RoundProvenance, TargetEntry } from './types';

type LatLng = { lat: number; lng: number };
/** A recent target state, as useTargetRecents keeps it. */
type Recent = {
  sig: string;
  targets: { input: string; lineEndInput: string }[];
  mode: TargetMode;
  circleRadius: number;
  provenance: RoundProvenance | null;
  ts: number;
};

/** The components the cases play on (the Kit). */
// biome-ignore lint/suspicious/noExplicitAny: the components are taken as they are.
type C = (props: any) => JSX.Element;
export interface Kit {
  TargetCard: C;
  CoordinateInput: C;
  useTargetRecents: () => { recents: () => Recent[]; refresh: () => void; pushRecent: (s: Recent) => void; removeRecent: (ts: number) => void };
  useLocationCache: () => {
    getLocation: (c: LatLng) => string | undefined;
    getLocationInfo: (c: LatLng) => unknown;
    isCached: (c: LatLng) => boolean;
    prefetchLocations: (coords: LatLng[], limit?: number) => void;
    prefetchResultLocations: (results: { pointA: LatLng; pointB: LatLng; midpoint: LatLng }[], limit?: number) => void;
    clearCache: () => void;
    cacheSize: () => number;
  };
  getCoordKey: (c: LatLng) => string;
  /** The parseCoordinate for the case's own target store (as a page's store parses). */
  parseCoordinate: (input: string) => LatLng | null;
  createMockServices: typeof CreateMockServices;
  /** Puts the services where the side's components read them. */
  Provide: (props: { services: Services; children: JSX.Element }) => JSX.Element;
}

/** The mock's clock (MOCK_EPOCH, 2030-03-14T12:00:00Z): Date is frozen here while the cases run. */
export const CLOCK = Date.UTC(2030, 2, 14, 12, 0, 0);

// ─── places (public landmarks) ───
const EIFFEL = '48.8584, 2.2945';
const COLOSSEUM = '41.8902, 12.4922';
const TOWER_BRIDGE = '51.5055, -0.0754';
const BRANDENBURG = '52.5163, 13.3777';
const TOKYO_TOWER = '35.6586, 139.7454';
const OPERA_HOUSE = '-33.8568, 151.2153';
/** Open sea in the mid-Atlantic: no country, so no label. */
const OPEN_SEA = '0, -30';

const settle = (ms = 30) => new Promise<void>((r) => setTimeout(r, ms));
const byText = (selector: string, text: string) => $$(selector).find((e) => e.textContent?.trim() === text) ?? null;
const button = (text: string) => byText('button', text);
const byTitle = (title: string, i = 0) => $$(`[title="${title}"]`)[i] ?? null;
/** The smart input: the card's own field on a desktop, the overlay's on a phone. */
const smartInput = () => $$('input').find((e) => /target — type, paste or pick$/.test(e.getAttribute('placeholder') ?? '')) ?? null;
/** A row of the dropdown (desktop) or the overlay (phone), by its label. */
const row = (label: string) =>
  [...($('.z-\\[9999\\]')?.querySelectorAll('div.group') ?? [])].find((e) => e.querySelector('.text-sm')?.textContent === label) ?? null;
/** The n-th chip. */
const chip = (n = 0) => $$('div.group[title]')[n] ?? null;
const cardHeader = () => $$('h3')[0] ?? null;
const blur = (e: Element | null) => e?.dispatchEvent(new FocusEvent('blur'));
/** An <input> drops a pasted text's line breaks; the card parses the clipboard's text instead. */
const pasteInto = async (e: Element | null, text: string) => {
  paste(e, text);
  typeInto(e, text.replace(/\r?\n/g, ''));
};
/** A field's value is a property, which the recording doesn't show: log it. */
const field = (label: string, get: () => Element | null) => ({
  name: `read ${label}`,
  act: (log: Log) => log(`${label} ${JSON.stringify((get() as HTMLInputElement | null)?.value ?? null)}`),
});

type Control = MockServicesControl;
/** Fresh mock services for a case, with localStorage as their storage (as the shell's). */
function services(k: Kit, options: MockServicesOptions = {}, setup?: (c: Control) => void): { services: Services; control: Control } {
  const made = k.createMockServices(options);
  setup?.(made.control);
  return { services: { ...made.services, storage: localStorage }, control: made.control };
}

// ─── a page's target store (multi-target) and a legacy page's value ───

type Entry = { input: string; lineEndInput?: string };
interface MultiOptions {
  targets?: Entry[];
  /** The Point/Line/Circle selector, its mode and the circle's radius (km). */
  modes?: boolean;
  mode?: TargetMode;
  radius?: number;
  bulk?: boolean;
  /** Round import: needs `bulk`; the provenance store comes with it. */
  round?: boolean;
  provenance?: RoundProvenance | null;
  clearAll?: boolean;
  frameless?: boolean;
  title?: string;
  storageKey?: string;
  collapsible?: boolean;
}

/** A store like a page's: every call logged, then applied. */
function MultiHost(p: { k: Kit; log: Log; o: MultiOptions }) {
  const { k, log, o } = p;
  let n = 0;
  const make = (e: Entry): TargetEntry => ({
    id: `t${++n}`,
    input: e.input,
    coord: k.parseCoordinate(e.input),
    lineEndInput: e.lineEndInput ?? '',
    lineEnd: k.parseCoordinate(e.lineEndInput ?? ''),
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
    <k.TargetCard
      targets={targets}
      onUpdateTarget={(id: string, input: string) => {
        log(`updateTarget ${id} ${JSON.stringify(input)}`);
        patch(id, { input, coord: k.parseCoordinate(input) });
      }}
      onUpdateTargetLineEnd={(id: string, input: string) => {
        log(`updateTargetLineEnd ${id} ${JSON.stringify(input)}`);
        patch(id, { lineEndInput: input, lineEnd: k.parseCoordinate(input) });
      }}
      onAddTarget={() => {
        log('addTarget');
        const added = make({ input: '' });
        setTargets((list) => {
          list.push(added);
        });
        return added;
      }}
      onRemoveTarget={(id: string) => {
        log(`removeTarget ${id}`);
        setTargets((list) => list.filter((t) => t.id !== id));
      }}
      onClearAll={
        o.clearAll
          ? () => {
              log('clearAll');
              setTargets(() => [make({ input: '' })]);
            }
          : undefined
      }
      activePickTargetId={pick()?.id ?? null}
      activePickField={pick()?.field ?? null}
      onPickTarget={(id: string, f: 'coord' | 'lineEnd') => {
        log(`pickTarget ${id} ${f}`);
        setPick({ id, field: f });
      }}
      onCancelPick={() => {
        log('cancelPick');
        setPick(null);
      }}
      showModeSelector={o.modes}
      targetMode={o.modes ? mode : undefined}
      onTargetModeChange={
        o.modes
          ? (m: TargetMode) => {
              log(`targetMode ${m}`);
              setMode(m);
            }
          : undefined
      }
      circleRadius={o.modes ? radius : undefined}
      onCircleRadiusChange={
        o.modes
          ? (km: number) => {
              log(`circleRadius ${km.toFixed(6)}`);
              setRadius(km);
            }
          : undefined
      }
      onBulkImport={
        o.bulk
          ? (entries: { input: string; lineEndInput: string }[]) => {
              log(`bulkImport ${JSON.stringify(entries)}`);
              setTargets(() => (entries.length ? entries : [{ input: '' }]).map(make));
            }
          : undefined
      }
      enableRoundImport={o.round}
      provenance={o.round ? provenance : undefined}
      onProvenanceChange={
        o.round
          ? (next: RoundProvenance | null) => {
              log(`provenance ${JSON.stringify(next)}`);
              setProvenance(next);
            }
          : undefined
      }
      frameless={o.frameless}
      title={o.title}
      storageKey={o.storageKey}
      collapsible={o.collapsible}
    />
  );
}

/** A legacy page (Cities, Heatmap, Contours): one value, live. */
function LegacyHost(p: { k: Kit; log: Log; value?: string; picking?: boolean; modes?: boolean }) {
  const [value, setValue] = createSignal(p.value ?? '');
  const [picking, setPicking] = createSignal(p.picking ?? false);
  return (
    <p.k.TargetCard
      value={value}
      onInput={(v: string) => {
        p.log(`input ${JSON.stringify(v)}`);
        setValue(v);
      }}
      isPickMode={picking()}
      onPickModeToggle={() => {
        p.log('togglePick');
        setPicking((x) => !x);
      }}
      showModeSelector={p.modes}
    />
  );
}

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
const API_PROVENANCE: Extract<RoundProvenance, { kind: 'api' }> = {
  kind: 'api',
  gameId: 1,
  gameName: 'game-1',
  season: 2,
  round: 4,
  live: true,
  follow: true,
  sig: sigOf('44.8584, 6.2945'),
};
/** spring-cup's newest round (R2, the Colosseum) on the mock's boards. */
const BOARD_PROVENANCE: Extract<RoundProvenance, { kind: 'board' }> = {
  kind: 'board',
  slug: 'spring-cup',
  title: 'Spring Cup',
  index: 2,
  roundName: 'Round 2',
  live: false,
  follow: true,
  sig: sigOf(COLOSSEUM),
};

/** Stored recents (newest first): one point, a line set from a game, a circle from a board, open sea, junk. */
const RECENTS: Recent[] = [
  { sig: sigOf(EIFFEL), targets: [{ input: EIFFEL, lineEndInput: '' }], mode: 'point', circleRadius: 500, provenance: null, ts: CLOCK - 1000 },
  {
    sig: '41.8902,12.4922>51.5055,-0.0754|52.5163,13.3777>35.6586,139.7454',
    targets: [
      { input: COLOSSEUM, lineEndInput: TOWER_BRIDGE },
      { input: BRANDENBURG, lineEndInput: TOKYO_TOWER },
    ],
    mode: 'line',
    circleRadius: 500,
    provenance: { ...API_PROVENANCE, sig: '41.8902,12.4922>51.5055,-0.0754|52.5163,13.3777>35.6586,139.7454' },
    ts: CLOCK - 2000,
  },
  {
    sig: sigOf(OPERA_HOUSE),
    targets: [{ input: OPERA_HOUSE, lineEndInput: '' }],
    mode: 'circle',
    circleRadius: 250,
    provenance: { ...BOARD_PROVENANCE, sig: sigOf(OPERA_HOUSE) },
    ts: CLOCK - 3000,
  },
  { sig: sigOf(OPEN_SEA), targets: [{ input: OPEN_SEA, lineEndInput: '' }], mode: 'point', circleRadius: 500, provenance: null, ts: CLOCK - 4000 },
  { sig: '', targets: [{ input: 'nowhere', lineEndInput: '' }], mode: 'point', circleRadius: 500, provenance: null, ts: CLOCK - 5000 },
];
const RECENTS_SEED = { tpg_target_recents: JSON.stringify(RECENTS) };
/** The old per-coordinate history: two good entries (one without a timestamp), and three the migration skips. */
const HISTORY_SEED = {
  tpg_target_history: JSON.stringify([
    { input: TOWER_BRIDGE, timestamp: CLOCK - 9000 },
    { input: 'not a coordinate' },
    { input: 42 },
    null,
    { input: BRANDENBURG },
  ]),
};

const FIVE = [EIFFEL, COLOSSEUM, TOWER_BRIDGE, BRANDENBURG, TOKYO_TOWER];
/** A message with coordinates in it, as people paste them. */
const MESSAGE_OF = (coords: string[]) => `Round targets:\n${coords.map((c, i) => `${i + 1}. ${c}`).join('\n')}\ngood luck`;

export function cases(k: Kit): Case[] {
  const out: Case[] = [];
  const add = (c: Case) => out.push(c);
  /** A case over fresh mock services. */
  const withServices =
    (view: (log: Log) => JSX.Element, options: MockServicesOptions = {}, setup?: (c: Control) => void) =>
    (log: Log) => <k.Provide services={services(k, options, setup).services}>{view(log)}</k.Provide>;
  const multi = (o: MultiOptions, options?: MockServicesOptions, setup?: (c: Control) => void) =>
    withServices((log) => <MultiHost k={k} log={log} o={o} />, options, setup);
  const legacy = (p: { value?: string; picking?: boolean; modes?: boolean } = {}) => withServices((log) => <LegacyHost k={k} log={log} {...p} />);
  const openInput = { name: 'open the input', act: () => click(smartInput()) };

  // ─── CoordinateInput: no services ───
  const coordInput = (extra: Record<string, unknown>) => (log: Log) => (
    <k.CoordinateInput value="" onInput={(v: string) => log(`input ${JSON.stringify(v)}`)} {...extra} />
  );
  add({ id: 'CoordinateInput defaults', view: coordInput({}), steps: [{ name: 'type', act: () => typeInto($('input'), '48.8584, 2.2945') }] });
  add({
    id: 'CoordinateInput with a label and the pick button',
    view: (log) => (
      <k.CoordinateInput value={EIFFEL} label="Target" placeholder="where?" onInput={(v: string) => log(`input ${v}`)} onPickModeToggle={() => log('toggle')} />
    ),
    steps: [
      field('the field', () => $('input')),
      { name: 'pick', act: () => click($('button')) },
      { name: 'type', act: () => typeInto($('input'), COLOSSEUM) },
    ],
  });
  for (const color of [undefined, 'red', 'blue', 'purple', 'green'] as const)
    add({
      id: `CoordinateInput picking, ${color ?? 'the default colour'}`,
      view: coordInput({ isPickMode: true, pickModeColor: color, onPickModeToggle: () => {} }),
    });
  add({
    id: 'CoordinateInput not picking, own texts',
    view: coordInput({ isPickMode: false, pickModeInactiveText: 'From the map', pickModeActiveText: 'Now click', onPickModeToggle: () => {} }),
  });
  add({
    id: 'CoordinateInput picking, own texts',
    view: coordInput({ isPickMode: true, pickModeInactiveText: 'From the map', pickModeActiveText: 'Now click', onPickModeToggle: () => {} }),
  });
  add({ id: 'CoordinateInput without the pick button', view: coordInput({ showPickButton: false, onPickModeToggle: () => {} }) });
  add({ id: 'CoordinateInput: the rest goes to the input', view: coordInput({ class: 'mt-2', name: 'target', disabled: true, 'aria-label': 'Target' }) });

  // ─── TargetCard, a legacy page: one value, the input and the chip take turns ───
  add({
    id: 'TargetCard legacy: empty, typing a coordinate and Enter',
    view: legacy(),
    steps: [
      openInput,
      { name: 'type half a coordinate', act: () => typeInto(smartInput(), '48.85') },
      { name: 'type a coordinate', act: () => typeInto(smartInput(), EIFFEL) },
      { name: 'Enter', act: () => void key(smartInput(), 'Enter') },
    ],
  });
  add({
    id: 'TargetCard legacy: a set target, edited and removed',
    view: legacy({ value: COLOSSEUM }),
    steps: [
      { name: 'click the chip', act: () => click(chip()) },
      field('the field', smartInput),
      { name: 'type another', act: () => typeInto(smartInput(), TOWER_BRIDGE) },
      { name: 'blur', act: () => void blur(smartInput()) },
      { name: 'remove it', act: () => click(byTitle('Remove target')) },
    ],
  });
  add({
    id: 'TargetCard legacy: the chip, Escape folds the edit back',
    view: legacy({ value: EIFFEL }),
    steps: [
      { name: 'click the chip', act: () => click(chip()) },
      { name: 'Escape', act: () => void key(smartInput(), 'Escape') },
    ],
  });
  add({
    id: 'TargetCard legacy: picking on the map',
    view: legacy({ picking: true }),
    steps: [
      { name: 'the crosshair', act: () => click(byTitle('Click the map to set the target')) },
      { name: 'the crosshair again', act: () => click(byTitle('Pick on map')) },
    ],
  });
  add({
    id: 'TargetCard legacy: a set target, re-picked from the chip',
    view: legacy({ value: OPEN_SEA }),
    steps: [
      { name: 're-pick', act: () => click(byTitle('Re-pick on map')) },
      { name: 'and again', act: () => click(byTitle('Re-pick on map')) },
    ],
  });
  add({
    id: 'TargetCard legacy: pasting many takes the first',
    view: legacy(),
    steps: [
      openInput,
      { name: 'paste', act: () => pasteInto(smartInput(), MESSAGE_OF(FIVE.slice(0, 3))) },
      { name: 'take the first', act: () => click(row('Set target to the first of 3')) },
    ],
  });
  add({
    id: 'TargetCard legacy: junk',
    view: legacy(),
    steps: [
      openInput,
      { name: 'type junk', act: () => typeInto(smartInput(), 'somewhere nice') },
      { name: 'Enter', act: () => void key(smartInput(), 'Enter') },
    ],
  });
  add({ id: 'TargetCard legacy: the mode selector never shows', view: legacy({ value: EIFFEL, modes: true }) });

  // ─── TargetCard, many targets: chips, editing, removing, picking ───
  add({
    id: 'TargetCard multi: the first target typed, then the link to add more',
    view: multi({}),
    steps: [
      openInput,
      { name: 'type', act: () => typeInto(smartInput(), EIFFEL) },
      { name: 'Enter', act: () => void key(smartInput(), 'Enter') },
      { name: 'add more', act: () => click(button('+ add more targets')) },
      { name: 'type another', act: () => typeInto(smartInput(), COLOSSEUM) },
      { name: 'click its row', act: () => click(row('Add target')) },
    ],
  });
  add({
    id: 'TargetCard multi: the link folds back on Escape',
    view: multi({ targets: [{ input: EIFFEL }] }),
    steps: [
      { name: 'add more', act: () => click(button('+ add more targets')) },
      { name: 'Escape', act: () => void key(smartInput(), 'Escape') },
    ],
  });
  add({
    id: 'TargetCard multi: two chips, re-picked and removed',
    view: multi({ targets: [{ input: EIFFEL }, { input: OPEN_SEA }, { input: 'not yet a place' }] }),
    steps: [
      { name: 're-pick the first', act: () => click(byTitle('Re-pick on map', 0)) },
      { name: 'cancel it', act: () => click(byTitle('Re-pick on map', 0)) },
      { name: 'remove the second', act: () => click(byTitle('Remove target', 1)) },
    ],
  });
  add({
    id: 'TargetCard multi: a chip edited inline',
    view: multi({ targets: [{ input: EIFFEL }, { input: COLOSSEUM }] }),
    steps: [
      { name: 'click the second chip', act: () => click(chip(1)) },
      field('the edit field', () => $('input:not([placeholder$="pick"])')),
      { name: 'type', act: () => typeInto($('input:not([placeholder$="pick"])'), TOWER_BRIDGE) },
      { name: 'pick it on the map', act: () => click(byTitle('Pick from map')) },
      { name: 'press outside (picking: it stays)', act: () => void mousedown(document.body) },
      { name: 'Enter closes it', act: () => void key($('input:not([placeholder$="pick"])'), 'Enter') },
      { name: 'click the first chip', act: () => click(chip(0)) },
      { name: 'press outside', act: () => void mousedown(document.body) },
    ],
  });
  add({
    id: 'TargetCard multi: the only target removed is blanked',
    view: multi({ targets: [{ input: EIFFEL, lineEndInput: COLOSSEUM }] }),
    steps: [{ name: 'remove it', act: () => click(byTitle('Remove target')) }],
  });
  add({
    id: 'TargetCard multi: the crosshair picks a new target',
    view: multi({ targets: [{ input: EIFFEL }, { input: COLOSSEUM }] }),
    steps: [
      { name: 'the crosshair', act: () => click(byTitle('Pick on map')) },
      { name: 'again: cancel', act: () => click(byTitle('Click the map to set the target')) },
      { name: 'the crosshair, the empty one reused', act: () => click(byTitle('Pick on map')) },
    ],
  });
  add({
    id: 'TargetCard multi: four collapse behind a summary, and clear all',
    view: multi({ targets: FIVE.slice(0, 4).map((input) => ({ input })), clearAll: true }),
    steps: [
      { name: 'show all', act: () => click(byText('button', '4 targetsShow all')) },
      { name: 'hide', act: () => click(byText('button', '4 targetsHide')) },
      { name: 'clear all', act: () => click(byTitle('Remove all targets')) },
      { name: 'sure', act: () => click(byTitle('Remove all targets')) },
    ],
  });
  add({ id: 'TargetCard multi: four, no clear all', view: multi({ targets: FIVE.slice(0, 4).map((input) => ({ input })) }) });
  add({
    id: 'TargetCard multi: the dropdown, keyboard and outside presses',
    view: multi({ targets: [{ input: EIFFEL }, { input: COLOSSEUM }], bulk: true }),
    steps: [
      openInput,
      { name: 'paste three', act: () => pasteInto(smartInput(), MESSAGE_OF(FIVE.slice(2))) },
      { name: 'down', act: () => void key(smartInput(), 'ArrowDown') },
      { name: 'down', act: () => void key(smartInput(), 'ArrowDown') },
      { name: 'down (the last)', act: () => void key(smartInput(), 'ArrowDown') },
      { name: 'up', act: () => void key(smartInput(), 'ArrowUp') },
      { name: 'press outside', act: () => void mousedown(document.body) },
      { name: 'reopen', act: () => click(smartInput()) },
      { name: 'Enter: the highlighted row', act: () => void key(smartInput(), 'Enter') },
    ],
  });

  add({
    id: 'TargetCard multi: Escape closes the dropdown, the field stays',
    view: multi({ targets: [{ input: EIFFEL }, { input: COLOSSEUM }] }),
    steps: [
      openInput,
      { name: 'type junk', act: () => typeInto(smartInput(), 'somewhere nice') },
      { name: 'Escape', act: () => void key(smartInput(), 'Escape') },
      { name: 'arrows do nothing while closed', act: () => void key(smartInput(), 'ArrowDown') },
      { name: 'reopen', act: () => click(smartInput()) },
    ],
  });

  // ─── modes: the selector, lines, the circle's radius in km and miles ───
  add({
    id: 'TargetCard modes: point, line, circle',
    view: multi({ targets: [{ input: EIFFEL }, { input: COLOSSEUM, lineEndInput: TOWER_BRIDGE }], modes: true }),
    steps: [
      { name: 'line', act: () => click(byTitle('Line')) },
      { name: 'circle', act: () => click(byTitle('Circle')) },
      field('the radius', () => $('input[type="number"]')),
      { name: 'point', act: () => click(byTitle('Point')) },
    ],
  });
  add({
    id: 'TargetCard modes: a line edited, both ends',
    view: multi({ targets: [{ input: EIFFEL, lineEndInput: COLOSSEUM }, { input: OPEN_SEA }], modes: true, mode: 'line' }),
    steps: [
      { name: 'click the first chip', act: () => click(chip(0)) },
      { name: 'type its end', act: () => typeInto($('input[placeholder="line end: lat, lng"]'), TOWER_BRIDGE) },
      { name: 'pick its end', act: () => click(byTitle('Pick from map', 1)) },
      { name: 'Escape', act: () => void key($('input[placeholder="line end: lat, lng"]'), 'Escape') },
    ],
  });
  add({
    id: 'TargetCard modes: a line target typed opens its end',
    view: multi({ modes: true, mode: 'line' }),
    steps: [openInput, { name: 'type', act: () => typeInto(smartInput(), EIFFEL) }, { name: 'Enter', act: () => void key(smartInput(), 'Enter') }],
  });
  for (const unit of ['km', 'miles'] as const)
    add({
      id: `TargetCard modes: the circle's radius in ${unit}`,
      view: multi({ targets: [{ input: EIFFEL }], modes: true, mode: 'circle', radius: 500 }, { settings: { distanceUnit: unit } }),
      steps: [
        field('the radius', () => $('input[type="number"]')),
        { name: 'type 250', act: () => typeInto($('input[type="number"]'), '250') },
        field('the radius', () => $('input[type="number"]')),
        { name: 'type 0 (ignored)', act: () => typeInto($('input[type="number"]'), '0') },
        { name: 'type nothing (ignored)', act: () => typeInto($('input[type="number"]'), '') },
        { name: 'type 12.5', act: () => typeInto($('input[type="number"]'), '12.5') },
      ],
    });
  {
    let control: Control | undefined;
    add({
      id: 'TargetCard modes: the unit changes while the circle shows',
      view: withServices(
        (log) => <MultiHost k={k} log={log} o={{ targets: [{ input: EIFFEL }], modes: true, mode: 'circle', radius: 1234.5 }} />,
        {},
        (c) => void (control = c),
      ),
      steps: [
        field('the radius', () => $('input[type="number"]')),
        { name: 'miles', act: () => control!.setSettings({ distanceUnit: 'miles' }) },
        field('the radius', () => $('input[type="number"]')),
        { name: 'back to km', act: () => control!.setSettings({ distanceUnit: 'km' }) },
      ],
    });
  }
  add({
    id: 'TargetCard modes: clicking a mode leaves the card open',
    view: multi({ targets: [{ input: EIFFEL }], modes: true, storageKey: 'target-modes' }),
    steps: [{ name: 'circle', act: () => click(byTitle('Circle')) }],
  });

  // ─── pasting many ───
  add({
    id: 'TargetCard paste many: none set, as lines (odd count)',
    view: multi({ modes: true, bulk: true }),
    steps: [
      openInput,
      { name: 'paste five', act: () => pasteInto(smartInput(), MESSAGE_OF(FIVE)) },
      { name: 'as lines', act: () => click(row('Import as 2 lines (replaces list)')) },
    ],
  });
  add({
    id: 'TargetCard paste many: replacing the list',
    view: multi({ targets: [{ input: OPEN_SEA }, { input: OPERA_HOUSE }], modes: true, mode: 'circle', bulk: true }),
    steps: [
      openInput,
      { name: 'paste four', act: () => pasteInto(smartInput(), MESSAGE_OF(FIVE.slice(0, 4))) },
      { name: 'replace all', act: () => click(row('Replace all with 4 targets')) },
    ],
  });
  add({
    id: 'TargetCard paste many: added one by one',
    view: multi({ targets: [{ input: OPERA_HOUSE }, { input: OPEN_SEA }, { input: '' }], bulk: true }),
    steps: [
      openInput,
      { name: 'paste three', act: () => pasteInto(smartInput(), MESSAGE_OF(FIVE.slice(0, 3))) },
      { name: 'add them', act: () => click(row('Add 3 targets')) },
    ],
  });
  add({
    id: 'TargetCard paste many: two, as one line',
    view: multi({ modes: true, bulk: true }),
    steps: [
      openInput,
      { name: 'paste two', act: () => pasteInto(smartInput(), `${EIFFEL} to ${COLOSSEUM}`) },
      { name: 'as a line', act: () => click(row('Import as 1 line (replaces list)')) },
    ],
  });
  add({
    id: 'TargetCard paste many: a points-only page has no lines, no bulk import has no replace',
    view: multi({ targets: [{ input: OPEN_SEA }, { input: OPERA_HOUSE }] }),
    steps: [openInput, { name: 'paste four', act: () => pasteInto(smartInput(), MESSAGE_OF(FIVE.slice(0, 4))) }],
  });
  add({
    id: 'TargetCard paste: one coordinate inside a message',
    view: multi({}),
    steps: [
      openInput,
      { name: 'paste', act: () => pasteInto(smartInput(), `meet at ${TOKYO_TOWER} tomorrow`) },
      { name: 'Enter', act: () => void key(smartInput(), 'Enter') },
    ],
  });

  // ─── the recents: full target states, shared through storage ───
  add({
    id: 'TargetCard recents: listed, one removed, one restored (modes)',
    seed: RECENTS_SEED,
    view: multi({ targets: [{ input: '' }], modes: true, bulk: true, round: true }),
    steps: [
      openInput,
      { name: 'remove the open-sea one', act: () => click(row('0.0000, -30.0000')?.querySelector('button[title="Remove from recent"]') ?? null) },
      { name: 'Enter with nothing typed runs nothing', act: () => void key(smartInput(), 'Enter') },
      { name: 'restore the line set', act: () => click(row('🇮🇹 Italy')) },
      { name: 'reopen', act: () => click(smartInput()) },
      {
        name: 'down past the three games',
        // four presses, each one starting from the row the last one shows: Solid flushed between them
        act: () =>
          ['1', '2', '3', '4'].forEach(() => {
            key(smartInput(), 'ArrowDown');
            flush();
          }),
      },
      { name: 'Enter: the first recent', act: () => void key(smartInput(), 'Enter') },
    ],
  });
  add({
    id: 'TargetCard recents: the circle restored on a points-only page',
    seed: RECENTS_SEED,
    view: multi({ bulk: true }),
    steps: [openInput, { name: 'restore the line set', act: () => click(row('🇮🇹 Italy')) }],
  });
  add({
    id: 'TargetCard recents: restored without a bulk import',
    seed: RECENTS_SEED,
    view: multi({}),
    steps: [openInput, { name: 'restore the line set', act: () => click(row('🇮🇹 Italy')) }],
  });
  add({
    id: 'TargetCard recents: restored on a legacy page',
    seed: RECENTS_SEED,
    view: legacy(),
    steps: [openInput, { name: 'restore the line set', act: () => click(row('🇮🇹 Italy')) }],
  });
  add({
    id: 'TargetCard recents: the old history migrates',
    seed: HISTORY_SEED,
    view: multi({}),
    steps: [openInput],
  });
  add({
    id: 'TargetCard recents: an unreadable list falls back to the history',
    seed: { tpg_target_recents: '{"not":"a list"}', ...HISTORY_SEED },
    view: multi({}),
    steps: [openInput],
  });
  add({ id: 'TargetCard recents: neither, nothing', seed: { tpg_target_recents: 'not json', tpg_target_history: '{}' }, view: multi({}), steps: [openInput] });
  add({
    id: 'TargetCard recents: a settled set is remembered after 3 s',
    seed: RECENTS_SEED,
    view: multi({ targets: [{ input: TOWER_BRIDGE }, { input: EIFFEL }], modes: true, mode: 'circle', radius: 750 }),
    steps: [{ name: 'wait 3 s', act: () => settle(3200) }, openInput],
  });

  // ─── the round import: games are search results ───
  const roundCard = (o: MultiOptions = {}) => multi({ targets: [{ input: '' }], bulk: true, round: true, ...o }, { signedInAs: 'member' });
  add({
    id: 'TargetCard round import: the games, signed in',
    view: roundCard({ modes: true }),
    steps: [
      openInput,
      { name: 'the games arrive', act: () => settle() },
      {
        name: 'down, Enter: nothing typed, the first game',
        act: () => {
          key(smartInput(), 'ArrowDown');
          flush(); // Enter runs the row the press before it shows
          key(smartInput(), 'Enter');
        },
      },
      { name: 'it arrives', act: () => settle() },
    ],
  });
  add({
    id: "TargetCard round import: a game's current round, then stepping back",
    view: roundCard({ modes: true }),
    steps: [
      openInput,
      { name: 'the games arrive', act: () => settle() },
      { name: 'game-1', act: () => click(row('game-1')) },
      { name: 'it arrives', act: () => settle() },
      { name: 'the previous round', act: () => click(byTitle('Previous round (R3)')) },
      { name: 'and the newer one', act: () => click(byTitle('Newer round available (R4)')) },
    ],
  });
  add({
    id: "TargetCard round import: a board's current round, then switching",
    view: roundCard({ modes: true }),
    steps: [
      openInput,
      { name: 'the games arrive', act: () => settle() },
      { name: 'Spring Cup', act: () => click(row('Spring Cup')) },
      { name: 'it arrives', act: () => settle() },
      { name: 'switch round (one target: the input stays folded)', act: () => click(byTitle('Switch round')) },
      { name: 'its rounds arrive', act: () => settle() },
      { name: 'the previous round', act: () => click(byTitle('Previous round (R1)')) },
    ],
  });
  add({
    id: 'TargetCard round import: searching the games by name',
    view: roundCard(),
    steps: [
      openInput,
      { name: 'the games arrive', act: () => settle() },
      { name: 'type "spring"', act: () => typeInto(smartInput(), 'spring') },
      { name: 'type "game-3"', act: () => typeInto(smartInput(), 'game-3') },
      { name: 'type "nothing like it"', act: () => typeInto(smartInput(), 'nothing like it') },
      { name: 'type "winter"', act: () => typeInto(smartInput(), 'winter') },
      { name: 'Enter: the first hit', act: () => void key(smartInput(), 'Enter') },
      { name: 'it arrives', act: () => settle() },
    ],
  });
  add({
    id: 'TargetCard round import: on a points-only page, signed out',
    view: multi({ targets: [{ input: '' }], bulk: true, round: true }),
    steps: [
      openInput,
      { name: 'the games arrive', act: () => settle() },
      { name: 'game-3', act: () => click(row('game-3')) },
      { name: 'it arrives', act: () => settle() },
    ],
  });
  add({
    id: 'TargetCard round import: the owner sees both servers',
    view: multi({ targets: [{ input: '' }], bulk: true, round: true }, { signedInAs: 'owner' }),
    steps: [openInput, { name: 'the games arrive', act: () => settle() }],
  });
  // The Worker lists only the boards of your servers; unreachable, the client falls back to its
  // built-in list, which the card filters by membership: none of those boards is in a mock server.
  add({
    id: 'TargetCard round import: the directory unreachable, the built-in list is filtered',
    view: multi({ targets: [{ input: '' }], bulk: true, round: true }, { signedInAs: 'member' }, (c) => c.mock.control.fail('GET /games-directory', 'network')),
    steps: [openInput, { name: 'the games arrive', act: () => settle() }],
  });
  add({
    id: 'TargetCard round import: off without a provenance store',
    view: withServices((log) => <MultiHost k={k} log={log} o={{ bulk: true }} />, { signedInAs: 'member' }),
    steps: [openInput, { name: 'nothing arrives', act: () => settle() }],
  });

  // ─── the provenance bar, from a saved provenance ───
  add({
    id: 'TargetCard provenance: a saved game round steps on its own',
    view: roundCard({ targets: [{ input: '44.8584, 6.2945' }], provenance: API_PROVENANCE, modes: true }),
    steps: [
      { name: 'its rounds arrive', act: () => settle() },
      { name: 'the previous round', act: () => click(byTitle('Previous round (R3)')) },
      { name: 'switch round', act: () => click(byTitle('Switch round')) },
      { name: 'the games arrive', act: () => settle() },
    ],
  });
  add({
    id: 'TargetCard provenance: edited since the import',
    view: roundCard({ targets: [{ input: '44.8584, 6.2945' }, { input: EIFFEL }], provenance: API_PROVENANCE }),
    steps: [{ name: 'its rounds arrive', act: () => settle() }],
  });
  add({
    id: 'TargetCard provenance: a saved board round',
    view: roundCard({ targets: [{ input: COLOSSEUM }], provenance: BOARD_PROVENANCE }),
    steps: [
      { name: 'its rounds arrive', act: () => settle() },
      { name: 'the previous round', act: () => click(byTitle('Previous round (R1)')) },
    ],
  });
  add({
    id: 'TargetCard provenance: a board round, signed out (no stepping)',
    view: multi({ targets: [{ input: COLOSSEUM }], bulk: true, round: true, provenance: BOARD_PROVENANCE }),
    steps: [{ name: 'the board is refused', act: () => settle() }],
  });
  add({
    id: 'TargetCard provenance: a board round without a round name, live',
    view: roundCard({ targets: [{ input: EIFFEL }], provenance: { ...BOARD_PROVENANCE, index: 1, roundName: undefined, live: true, sig: sigOf(EIFFEL) } }),
    steps: [{ name: 'its rounds arrive', act: () => settle() }],
  });
  add({
    id: 'TargetCard provenance: a cleared card forgets it',
    view: roundCard({ targets: [{ input: '44.8584, 6.2945' }], provenance: API_PROVENANCE, clearAll: true }),
    steps: [{ name: 'remove the target', act: () => click(byTitle('Remove target')) }],
  });
  add({
    id: 'TargetCard provenance: replacing the list forgets it',
    view: roundCard({ targets: [{ input: '44.8584, 6.2945' }, { input: EIFFEL }], provenance: API_PROVENANCE }),
    steps: [
      openInput,
      { name: 'paste two', act: () => pasteInto(smartInput(), MESSAGE_OF([COLOSSEUM, TOKYO_TOWER])) },
      { name: 'replace all', act: () => click(row('Replace all with 2 targets')) },
    ],
  });
  add({
    id: 'TargetCard provenance: clear all forgets it',
    view: roundCard({
      targets: FIVE.slice(0, 4).map((input) => ({ input })),
      provenance: { ...API_PROVENANCE, sig: sigOf(...FIVE.slice(0, 4)) },
      clearAll: true,
    }),
    steps: [
      { name: 'clear all', act: () => click(byTitle('Remove all targets')) },
      { name: 'sure', act: () => click(byTitle('Remove all targets')) },
    ],
  });

  // ─── the phone layout: a tap target, and the full-screen overlay ───
  add({
    id: 'TargetCard phone: the overlay, a coordinate typed',
    viewport: 'phone',
    view: multi({}),
    steps: [
      { name: 'tap', act: () => click($('[role="button"]')) },
      { name: 'type', act: () => typeInto(smartInput(), COLOSSEUM) },
      { name: 'its row', act: () => click(row('Set target')) },
      { name: 'add more', act: () => click(button('+ add more targets')) },
      { name: 'back', act: () => click($('button[aria-label="Back"]')) },
    ],
  });
  add({
    id: 'TargetCard phone: the crosshairs',
    viewport: 'phone',
    view: multi({ targets: [{ input: EIFFEL }, { input: COLOSSEUM }] }),
    steps: [
      { name: "the tap target's crosshair", act: () => click(byTitle('Pick on map')) },
      { name: 'again', act: () => click(byTitle('Tap the map to set the target')) },
      { name: 'tap', act: () => click($('[role="button"]')) },
      { name: "the overlay's crosshair", act: () => click($('.z-\\[9999\\] button[title="Pick on map"]')) },
    ],
  });
  add({
    id: 'TargetCard phone: Enter on the tap target, and the recents',
    viewport: 'phone',
    seed: RECENTS_SEED,
    view: multi({ bulk: true }),
    steps: [
      { name: 'Enter', act: () => void key($('[role="button"]'), 'Enter') },
      { name: 'remove one', act: () => click(row('🇫🇷 France')?.querySelector('button') ?? null) },
      { name: 'back', act: () => click($('button[aria-label="Back"]')) },
      { name: 'space', act: () => void key($('[role="button"]'), ' ') },
    ],
  });
  add({
    id: 'TargetCard phone: a legacy chip edited in the overlay',
    viewport: 'phone',
    view: legacy({ value: EIFFEL }),
    steps: [
      { name: 'tap the chip', act: () => click(chip()) },
      field('the field', smartInput),
      { name: 'back', act: () => click($('button[aria-label="Back"]')) },
    ],
  });
  add({ id: 'TargetCard phone: legacy, picking', viewport: 'phone', view: legacy({ picking: true }) });

  // ─── the card around it ───
  add({
    id: 'TargetCard frameless, titled, with the modes',
    view: multi({ targets: [{ input: EIFFEL }], modes: true, frameless: true, title: 'Targets' }),
  });
  add({
    id: 'TargetCard frameless, legacy',
    view: withServices((log) => <k.TargetCard value={() => ''} onInput={(v: string) => log(v)} isPickMode={false} onPickModeToggle={() => {}} frameless />),
  });
  add({
    id: 'TargetCard folded and remembered',
    view: multi({ targets: [{ input: EIFFEL }], title: 'Where', storageKey: 'target-test' }),
    steps: [
      { name: 'fold', act: () => click(cardHeader()) },
      { name: 'unfold', act: () => click(cardHeader()) },
      { name: 'fold', act: () => click(cardHeader()) },
    ],
  });
  add({
    id: 'TargetCard remembered folded',
    seed: { 'tpg_collapse_target-test': 'true' },
    view: multi({ targets: [{ input: EIFFEL }], storageKey: 'target-test' }),
  });
  add({
    id: 'TargetCard not collapsible',
    view: multi({ targets: [{ input: EIFFEL }], collapsible: false }),
    steps: [{ name: 'click the title', act: () => click(cardHeader()) }],
  });

  // ─── useTargetRecents itself: the stored format, the cap, the order, both keys ───
  {
    let hook: ReturnType<Kit['useTargetRecents']> | undefined;
    const state = (input: string, ts: number, extra: Partial<Recent> = {}): Recent => ({
      sig: sigOf(input),
      targets: [{ input, lineEndInput: '' }],
      mode: 'point',
      circleRadius: 500,
      provenance: null,
      ts,
      ...extra,
    });
    const Probe = () => {
      hook = k.useTargetRecents();
      return <pre>{JSON.stringify(hook.recents())}</pre>;
    };
    const places = [EIFFEL, COLOSSEUM, TOWER_BRIDGE, BRANDENBURG, TOKYO_TOWER, OPERA_HOUSE, OPEN_SEA, '1, 1', '2, 2'];
    add({
      id: 'useTargetRecents: pushed, deduped, capped at eight, removed, refreshed',
      seed: HISTORY_SEED,
      view: withServices(() => <Probe />),
      steps: [
        ...places.map((p, i) => ({ name: `push ${i + 1}`, act: () => hook!.pushRecent(state(p, CLOCK + i)) })),
        { name: 'push the third again, as a circle', act: () => hook!.pushRecent(state(TOWER_BRIDGE, CLOCK + 20, { mode: 'circle', circleRadius: 42 })) },
        { name: 'remove one', act: () => hook!.removeRecent(CLOCK + 4) },
        { name: 'remove one that is not there', act: () => hook!.removeRecent(CLOCK - 1) },
        { name: 'another tab writes', act: () => localStorage.setItem('tpg_target_recents', JSON.stringify([state(EIFFEL, CLOCK + 99)])) },
        { name: 'refresh', act: () => hook!.refresh() },
      ],
    });
    add({
      id: 'useTargetRecents: the history migrates, at most eight',
      seed: { tpg_target_history: JSON.stringify(places.concat(places).map((input, i) => ({ input, timestamp: CLOCK - i }))) },
      view: withServices(() => <Probe />),
    });
    add({
      id: 'useTargetRecents: nothing stored',
      view: withServices(() => <Probe />),
      steps: [{ name: 'push one', act: () => hook!.pushRecent(state(EIFFEL, CLOCK)) }],
    });
  }

  // ─── useLocationCache itself ───
  {
    let cache: ReturnType<Kit['useLocationCache']> | undefined;
    const at = (s: string) => k.parseCoordinate(s)!;
    const Probe = () => {
      cache = k.useLocationCache();
      const c = cache;
      return (
        <pre>
          {JSON.stringify([
            [EIFFEL, OPEN_SEA, COLOSSEUM].map((p) => [
              k.getCoordKey(at(p)),
              c.getLocation(at(p)) ?? 'undefined',
              c.getLocationInfo(at(p)) ?? String(c.getLocationInfo(at(p))),
              c.isCached(at(p)),
            ]),
            c.cacheSize(),
          ])}
        </pre>
      );
    };
    add({
      id: 'useLocationCache: prefetched, limited, cleared',
      view: withServices(() => <Probe />),
      steps: [
        { name: 'prefetch two of three', act: async () => (cache!.prefetchLocations([at(EIFFEL), at(OPEN_SEA), at(COLOSSEUM)], 2), settle()) },
        { name: 'prefetch all (only the third is fetched)', act: async () => (cache!.prefetchLocations([at(EIFFEL), at(OPEN_SEA), at(COLOSSEUM)]), settle()) },
        { name: 'clear', act: () => cache!.clearCache() },
        {
          name: 'prefetch results (one of two)',
          act: async () => (
            cache!.prefetchResultLocations(
              [
                { pointA: at(EIFFEL), pointB: at(OPEN_SEA), midpoint: at(COLOSSEUM) },
                { pointA: at(TOKYO_TOWER), pointB: at(OPERA_HOUSE), midpoint: at(BRANDENBURG) },
              ],
              1,
            ),
            settle()
          ),
        },
        { name: 'prefetch nothing new', act: async () => (cache!.prefetchLocations([at(EIFFEL)]), settle()) },
        { name: 'and nothing at all', act: async () => (cache!.prefetchLocations([]), settle()) },
      ],
    });
    add({
      id: 'useLocationCache: the key format',
      view: () => <pre>{JSON.stringify([k.getCoordKey({ lat: 1.23456789, lng: -0.00004 }), k.getCoordKey({ lat: -90, lng: 180 })])}</pre>,
    });
  }

  // ─── TargetCard's keys, its games search and its coordinate rows (@tpg-kit/base's listKey and
  // @tpg-kit/import's rankByRelevance and targetPasteActions),
  // last so the earlier recordings keep their frames. Each key logs whether the card took it
  // (preventDefault), which no step above records: closed and open, on an empty list, Up from no
  // highlight, and on a highlight the rows shrank under without any typing.
  const logged = (...ks: string[]): Step[] => ks.map((x) => ({ name: x, act: (log) => log(`${x}: ${key(smartInput(), x) ? 'not prevented' : 'prevented'}`) }));
  const removeLastRecent = { name: 'remove the last recent', act: () => click($$('[title="Remove from recent"]').pop() ?? null) };
  add({
    id: 'TargetCard keys: which keys it takes, closed and open',
    view: multi({ targets: [{ input: EIFFEL }, { input: COLOSSEUM }], bulk: true }),
    steps: [
      ...logged('ArrowDown', 'ArrowUp', 'Enter', 'Escape', 'a'),
      openInput,
      { name: 'paste three', act: () => pasteInto(smartInput(), MESSAGE_OF(FIVE.slice(2))) },
      ...logged('a', 'Tab', 'ArrowDown', 'ArrowDown', 'ArrowDown', 'ArrowUp', 'Escape', 'ArrowDown', 'Enter'),
      { name: 'reopen', act: () => click(smartInput()) },
      ...logged('ArrowUp', 'Enter'),
    ],
  });
  add({
    id: 'TargetCard keys: an empty list',
    view: multi({}),
    steps: [
      openInput,
      ...logged('ArrowUp', 'ArrowDown', 'Enter'),
      { name: 'type junk', act: () => typeInto(smartInput(), 'zzzz') },
      ...logged('ArrowUp', 'Enter', 'ArrowDown', 'Enter', 'Escape'),
    ],
  });
  add({
    id: 'TargetCard keys: the rows shrink under the highlight, then Enter and Down',
    seed: RECENTS_SEED,
    view: multi({ bulk: true, modes: true }),
    steps: [
      openInput,
      ...logged('ArrowDown', 'ArrowDown', 'ArrowDown', 'ArrowDown', 'ArrowDown', 'ArrowDown'),
      removeLastRecent,
      ...logged('Enter', 'ArrowDown', 'Enter'),
    ],
  });
  add({
    id: 'TargetCard keys: the rows shrink two under the highlight, then Up and Enter',
    seed: RECENTS_SEED,
    view: multi({ bulk: true, modes: true }),
    steps: [
      openInput,
      ...logged('ArrowDown', 'ArrowDown', 'ArrowDown', 'ArrowDown', 'ArrowDown', 'ArrowDown'),
      removeLastRecent,
      removeLastRecent,
      ...logged('ArrowUp', 'Enter', 'ArrowUp', 'Enter'),
    ],
  });
  add({
    id: 'TargetCard keys: Escape keeps the add-more field while it holds text',
    view: multi({ targets: [{ input: EIFFEL }] }),
    steps: [
      { name: 'add more', act: () => click(button('+ add more targets')) },
      { name: 'type junk', act: () => typeInto(smartInput(), 'zz') },
      ...logged('Escape', 'Escape'),
      { name: 'clear it', act: () => typeInto(smartInput(), '   ') },
      ...logged('Escape'),
    ],
  });
  add({
    id: 'TargetCard legacy keys: closed and open',
    view: legacy(),
    steps: [
      ...logged('ArrowDown', 'Enter', 'Escape', 'a'),
      openInput,
      { name: 'type a coordinate', act: () => typeInto(smartInput(), EIFFEL) },
      ...logged('ArrowUp', 'ArrowDown', 'Enter'),
    ],
  });
  add({
    id: 'TargetCard phone keys: the overlay field',
    viewport: 'phone',
    view: multi({ targets: [{ input: EIFFEL }, { input: COLOSSEUM }], bulk: true }),
    steps: [
      { name: 'tap', act: () => click($('[role="button"]')) },
      ...logged('Tab', 'ArrowUp', 'Enter', 'Escape'),
      { name: 'tap again', act: () => click($('[role="button"]')) },
      { name: 'type', act: () => typeInto(smartInput(), TOKYO_TOWER) },
      ...logged('ArrowDown', 'Enter'),
    ],
  });
  add({
    id: 'TargetCard round import: the games search, ties, the cut and the threshold',
    view: multi({ targets: [{ input: '' }], bulk: true, round: true }, { signedInAs: 'owner' }),
    steps: [
      openInput,
      { name: 'the games arrive', act: () => settle() },
      { name: 'type "game"', act: () => typeInto(smartInput(), 'game') },
      { name: 'type "cup"', act: () => typeInto(smartInput(), 'cup') },
      { name: 'type "e"', act: () => typeInto(smartInput(), 'e') },
      { name: 'type "gaxx-1" (at the threshold)', act: () => typeInto(smartInput(), 'gaxx-1') },
      { name: 'type "gaxx-12"', act: () => typeInto(smartInput(), 'gaxx-12') },
      { name: 'type "gaxxx-1"', act: () => typeInto(smartInput(), 'gaxxx-1') },
      { name: 'type "Game"', act: () => typeInto(smartInput(), ' Game ') },
      ...logged('ArrowDown', 'ArrowDown', 'ArrowDown', 'Enter'),
      { name: 'it arrives', act: () => settle() },
    ],
  });
  add({
    id: 'TargetCard paste: the hint from 8 characters',
    view: multi({}),
    steps: [
      openInput,
      { name: 'type 7 characters', act: () => typeInto(smartInput(), 'abcdefg') },
      { name: 'type 8 characters', act: () => typeInto(smartInput(), 'abcdefgh') },
      { name: 'type 7 characters between spaces', act: () => typeInto(smartInput(), '  abcdefg  ') },
      { name: 'paste 8 characters over a line break', act: () => pasteInto(smartInput(), 'abcd\nefgh') },
      { name: 'type spaces', act: () => typeInto(smartInput(), '   ') },
    ],
  });
  add({
    id: 'TargetCard paste: the hint with recents',
    seed: RECENTS_SEED,
    view: multi({ bulk: true }),
    steps: [
      openInput,
      { name: 'type 7 characters', act: () => typeInto(smartInput(), 'abcdefg') },
      { name: 'type 8 characters', act: () => typeInto(smartInput(), 'abcdefgh') },
      { name: 'clear it', act: () => typeInto(smartInput(), '') },
    ],
  });
  add({
    id: 'TargetCard paste many: in line mode, replacing the list with points',
    view: multi({
      targets: [
        { input: COLOSSEUM, lineEndInput: TOWER_BRIDGE },
        { input: BRANDENBURG, lineEndInput: TOKYO_TOWER },
      ],
      modes: true,
      mode: 'line',
      bulk: true,
    }),
    steps: [
      openInput,
      { name: 'paste four', act: () => pasteInto(smartInput(), MESSAGE_OF(FIVE.slice(0, 4))) },
      { name: 'replace all', act: () => click(row('Replace all with 4 targets')) },
    ],
  });
  add({
    id: 'TargetCard paste: no target parses, so one is set and many are not replaced',
    view: multi({ targets: [{ input: 'not yet a place' }], bulk: true, modes: true }),
    steps: [
      openInput,
      { name: 'type a coordinate', act: () => typeInto(smartInput(), EIFFEL) },
      { name: 'paste three', act: () => pasteInto(smartInput(), MESSAGE_OF(FIVE.slice(0, 3))) },
      { name: 'paste two in one line', act: () => pasteInto(smartInput(), `${EIFFEL} ${COLOSSEUM}`) },
      ...logged('ArrowDown', 'ArrowDown', 'Enter'),
    ],
  });
  add({
    id: 'TargetCard keys: Enter on spaces runs no recent',
    seed: RECENTS_SEED,
    view: multi({ bulk: true }),
    steps: [openInput, { name: 'type spaces', act: () => typeInto(smartInput(), '   ') }, ...logged('Enter', 'ArrowDown', 'Enter')],
  });

  return out;
}
