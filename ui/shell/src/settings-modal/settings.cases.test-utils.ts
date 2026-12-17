// The Settings modal's and the Storage tab's cases (settings.equivalence.test.ts), each over the REAL
// stores (the shell's and @tpg-kit/browser/storage), freshly loaded for every case from the case's
// localStorage and IndexedDB. Only the platform is stubbed: the session (../stores-equiv/fake-auth),
// the geocoder world (../stores-equiv/fake-geo), the local folder (./fake-local-folder),
// navigator.gpu and navigator.storage.estimate.
//
// A case is played by the shared harness (tooling/vitest/equiv.test-utils.ts, D44): the whole <body>
// after mounting, after every step and after disposing, the body's style (the modal locks scrolling),
// the case's log and localStorage at the end. The log holds what the modal's caller hears (onClose),
// every call into the local folder, and `tpg_settings` byte for byte after every control that writes it.
//
// Every case loads fresh modules (vi.resetModules), so Solid and the harness are loaded again with
// them: nothing here imports Solid or the harness's `play` statically. The cases' Solid calls go
// through the side's copy (createComponent, createSignal), never JSX, which would bind this file's.
import type { JSX } from '@solidjs/web';
import type * as SolidJs from 'solid-js';
import { vi } from 'vitest';
import type { Case, Run } from '../../../../tooling/vitest/equiv.test-utils';
import { seedIdb } from '../stores-equiv/page.test-utils';
import type * as FakeFolder from './fake-local-folder.test-utils';

/** The clock every case starts at (the only thing faked: Date). */
export const CLOCK = Date.UTC(2030, 2, 14, 12, 0, 0);
/** The cases' Worker (the site's backend). */
export const WORKER = 'https://api.example.invalid';

/** One side's components and what the cases drive, loaded fresh. */
export interface Side {
  solid: typeof SolidJs;
  /** The harness's play, loaded with this side (the same Solid as its components). */
  play: (c: Case) => Promise<Run>;
  SettingsModal: (props: { isOpen: boolean; onClose: () => void }) => JSX.Element;
  StorageTab: () => JSX.Element;
  initTracker: () => Promise<void>;
  folder: typeof FakeFolder.folder;
  local: typeof FakeFolder.control;
}
export type LoadSide = () => Promise<Side>;

type Estimate = { usage: number; quota: number } | 'none' | 'incomplete' | 'throws';

interface Ui {
  log: (line: string) => void;
  setOpen: (open: boolean) => void;
  side: Side;
}

export interface SettingsStep {
  name: string;
  act: (ui: Ui) => void | Promise<void>;
}

export interface SettingsCase {
  id: string;
  viewport?: 'desktop' | 'phone';
  /** localStorage before the stores load. */
  stored?: Record<string, string>;
  /** The tracker's saved dataset (its meta, with this many players), loaded before mounting. */
  trackerPlayers?: number;
  /** navigator.gpu present (WebGPU), or not. */
  gpu?: boolean;
  /** navigator.storage.estimate(): what it answers, absent, without a quota, or throwing. Absent by default. */
  estimate?: Estimate;
  /** The local folder as the page finds it, and how it answers. */
  folder?: Parameters<Side['folder']['set']>[0];
  /** How many players the local folder lists. */
  localPlayers?: number;
  /** The local folder's listing fails (LocalFolderError's code). */
  localFailure?: 'unsupported' | 'no-folder' | 'no-permission';
  /** The modal (closed until a step opens it), the modal open from the start, or the Storage tab alone. */
  mount: 'modal' | 'open' | 'storage';
  steps: SettingsStep[];
}

// ─── The DOM, as a person finds it ───

const all = (selector: string) => [...document.querySelectorAll(selector)] as HTMLElement[];
function only<T>(found: T[], what: string): T {
  if (found.length !== 1) throw new Error(`${found.length} elements for ${what}`);
  return found[0] as T;
}
/** The button whose text is `text` (trimmed), and only it. */
const button = (text: string) =>
  only(
    all('button').filter((b) => b.textContent?.trim() === text),
    `the button "${text}"`,
  );
/** The nth button (from 0) whose text is `text`. */
const nthButton = (text: string, n: number) => {
  const b = all('button').filter((e) => e.textContent?.trim() === text)[n];
  if (!b) throw new Error(`no button "${text}" #${n}`);
  return b;
};
/** The row (a ColorRow or RangeRow) whose label is `label`, the nth such (from 0). */
const row = (label: string, n = 0) => {
  const r = all('div.flex.items-center.gap-3').filter((d) => d.querySelector(':scope > span, :scope > div > span')?.textContent === label)[n];
  if (!r) throw new Error(`no row "${label}" #${n}`);
  return r;
};
const input = (el: HTMLInputElement, value: string) => {
  el.value = value;
  el.dispatchEvent(new InputEvent('input', { bubbles: true }));
};
const flush = () => new Promise<void>((r) => setTimeout(r, 0));
const realWait = (ms: number) => new Promise<void>((r) => setTimeout(r, ms));

const stored = (ui: Ui) => ui.log(`tpg_settings ${localStorage.getItem('tpg_settings')}`);
/** A control a person clicks, then what tpg_settings holds. */
const tap = (text: string): SettingsStep => ({
  name: `click "${text}"`,
  act: (ui) => {
    button(text).click();
    stored(ui);
  },
});
/** The nth (from 0) of several controls with the same text, then what tpg_settings holds. */
const tapAt = (text: string, n: number, what: string): SettingsStep => ({
  name: `click "${text}" (${what})`,
  act: (ui) => {
    nthButton(text, n).click();
    stored(ui);
  },
});
const tab = (label: 'General' | 'Styling' | 'Storage'): SettingsStep => ({ name: `the ${label} tab`, act: () => button(label).click() });
const open: SettingsStep = { name: 'open', act: (ui) => ui.setOpen(true) };
const later = (ms: number): SettingsStep => ({ name: `${ms} ms later`, act: () => realWait(ms) });
const settle: SettingsStep = {
  name: 'settled',
  act: async () => {
    for (let i = 0; i < 5; i++) await flush();
  },
};

// ─── Play one case on one side ───

const restore: (() => void)[] = [];
function define(target: object, key: string, value: unknown): void {
  const had = Object.getOwnPropertyDescriptor(target, key);
  Object.defineProperty(target, key, { configurable: true, writable: true, value });
  restore.push(() => (had ? Object.defineProperty(target, key, had) : delete (target as Record<string, unknown>)[key]));
}

/** Sets up the case's page, loads one side fresh over it, and plays the case with the side's harness. */
export async function playSettings(c: SettingsCase, load: LoadSide): Promise<Run> {
  const { IDBFactory, IDBKeyRange } = await import('fake-indexeddb');
  define(globalThis, 'indexedDB', new IDBFactory());
  define(globalThis, 'IDBKeyRange', IDBKeyRange);
  if (c.gpu) define(navigator, 'gpu', {});
  else define(navigator, 'gpu', undefined);
  const est = c.estimate ?? 'none';
  if (est === 'none') define(navigator, 'storage', undefined);
  else
    define(navigator, 'storage', {
      estimate: () => (est === 'throws' ? Promise.reject(new Error('estimate failed')) : Promise.resolve(est === 'incomplete' ? { usage: 1234 } : est)),
    });
  // en-US wherever the code asks for the default locale (the tracker's player count).
  const toLocale = Number.prototype.toLocaleString;
  const locale = vi.spyOn(Number.prototype, 'toLocaleString').mockImplementation(function (
    this: number,
    locales?: Intl.LocalesArgument,
    options?: Intl.NumberFormatOptions,
  ) {
    return toLocale.call(this, locales ?? 'en-US', options);
  });
  try {
    localStorage.clear();
    for (const [k, v] of Object.entries(c.stored ?? {})) localStorage.setItem(k, v);
    if (c.trackerPlayers !== undefined) {
      await seedIdb('tpg-tracker', 'kv', [
        [
          'meta',
          {
            importedAt: CLOCK - 3_600_000,
            sheetUrl: 'https://docs.google.com/spreadsheets/d/sheet-a1/edit',
            trackerCount: 2,
            failedCount: 0,
            guessCount: 9,
            answerCount: 2,
            userCount: c.trackerPlayers,
            durationMs: 5,
          },
        ],
      ]);
    }
    const side = await load();
    side.local.set({
      players: Array.from({ length: c.localPlayers ?? 0 }, (_, i) => ({
        discord_id: `local:player-${i}.csv`,
        name: `player-${i}`,
        username: `player-${i}`,
        pointCount: 1,
      })),
      failure: c.localFailure ?? null,
    });
    side.folder.set({ status: 'disconnected', name: null, picker: 'pick', permission: 'grant', hold: false, ...c.folder });
    if (c.trackerPlayers !== undefined) await side.initTracker();
    // What the stores left in localStorage as they loaded is the harness's seed (it clears and seeds).
    const seed: Record<string, string> = {};
    for (let i = 0; i < localStorage.length; i++) {
      const k = localStorage.key(i) as string;
      seed[k] = localStorage.getItem(k) as string;
    }
    const { createComponent, createSignal } = side.solid;
    const [isOpen, setOpen] = createSignal(c.mount === 'open');
    let ui: Ui | undefined;
    return await side.play({
      id: c.id,
      viewport: c.viewport,
      seed,
      view: (log) => {
        ui = { log, setOpen, side };
        side.folder.onCall(log);
        if (c.mount === 'storage') return createComponent(side.StorageTab, {});
        return createComponent(side.SettingsModal, {
          get isOpen() {
            return isOpen();
          },
          onClose: () => {
            log('onClose()');
            setOpen(false);
          },
        });
      },
      steps: c.steps.map((s) => ({ name: s.name, act: () => s.act(ui as Ui) })),
    });
  } finally {
    locale.mockRestore();
    while (restore.length) restore.pop()?.();
  }
}

// ─── The cases ───

const SETTINGS = (s: Record<string, unknown>) => JSON.stringify(s);
const KB = (n: number) => 'x'.repeat(n * 512); // n KB as the inventory counts it (2 bytes a character)

/**
 * A storage seeded across the Storage tab's categories (synthetic keys and values). No
 * `tpg_games_cache_*` key: the site install frees them as the page loads (it loads
 * @tpg-kit/browser/caches), which the last case pins.
 */
const SEEDED: Record<string, string> = {
  tpg_leaderboards_mock: KB(6),
  tpg_community_mock: 'mock',
  tpg_closest_targets: '[{"lat":48.8584,"lng":2.2945}]',
  tpg_editor_files: KB(2),
  tpg_tracker_sheet_url: 'https://docs.google.com/spreadsheets/d/sheet-a1/edit',
  'tpg_collapse_card-a': 'true',
  'tpg_lb_height_board-a': '320',
  tpg_map_theme_x: '{}',
  tpg_closest_players: '[{"discord_id":"player-a"}]',
  tpg_host_v2: '1',
  tpg_selection_board: '["a","b"]',
  zz_unknown_key: 'v',
};

export function settingsCases(): SettingsCase[] {
  const out: SettingsCase[] = [];
  const add = (c: SettingsCase) => out.push(c);

  // ── The frame: opening, the tabs, closing ──
  add({
    id: 'frame: closed, opened, the tabs, closed by the button',
    mount: 'modal',
    steps: [
      open,
      tab('Styling'),
      tab('Storage'),
      tab('General'),
      { name: 'the close button', act: () => only(all('h2 + button'), 'the close button').click() },
    ],
  });
  add({
    id: 'frame: a click inside does not close, the backdrop does',
    mount: 'open',
    steps: [
      { name: 'a click on the title', act: () => only(all('h2'), 'the title').click() },
      { name: 'a click on the backdrop', act: () => only(all('div.fixed.inset-0'), 'the backdrop').click() },
      open,
    ],
  });
  add({ id: 'frame: phone width, a bottom sheet', viewport: 'phone', mount: 'open', steps: [tab('Styling'), tab('Storage')] });

  // ── General: each control, and tpg_settings after it ──
  add({
    id: 'units: miles, smoots, kilometers, automatic',
    mount: 'open',
    steps: [tap('Miles (mi)'), tap('Smoots'), tap('Kilometers (km)'), tap('Kilometers (km)'), tap('Automatic')],
  });
  add({ id: 'units: from stored smoots', mount: 'open', stored: { tpg_settings: SETTINGS({ distanceUnit: 'smoots' }) }, steps: [tap('Miles (mi)')] });
  add({ id: 'date format: each, with its description', mount: 'open', steps: [tap('Local'), tap('MM/DD/YYYY'), tap('DD/MM/YYYY'), tap('Relative')] });
  add({ id: 'precision: fixed, then smart', mount: 'open', steps: [tap('Fixed (3 decimals)'), tap('Smart')] });
  add({ id: 'compute backend: with a GPU', mount: 'open', gpu: true, steps: [tap('WebGPU (experimental)'), tapAt('Delusional', 0, 'compute'), tap('WASM')] });
  add({
    id: 'compute backend: without a GPU, WebGPU is disabled',
    mount: 'open',
    gpu: false,
    steps: [tap('WebGPU (experimental)'), tapAt('Delusional', 0, 'compute')],
  });
  add({
    id: 'compute backend: a stored GPU backend without a GPU',
    mount: 'open',
    gpu: false,
    stored: { tpg_settings: SETTINGS({ computeBackend: 'gpu' }) },
    steps: [tap('WASM')],
  });
  add({
    id: 'compute backend: a stored GPU backend with a GPU',
    mount: 'open',
    gpu: true,
    stored: { tpg_settings: SETTINGS({ computeBackend: 'gpu' }) },
    steps: [],
  });
  add({ id: 'geocoding: delusional, then OpenStreetMap', mount: 'open', steps: [tapAt('Delusional', 1, 'geocoding'), tap('OpenStreetMap')] });
  add({
    id: 'auto-update: a stored "off" survives the modal’s writes',
    mount: 'open',
    stored: { tpg_settings: SETTINGS({ autoUpdateTracker: false, distanceUnit: 'miles', tpgCopyTemplate: 'kept {lat}' }) },
    steps: [tap('Kilometers (km)'), tap('Fixed (3 decimals)')],
  });

  // ── The player source, the tracker's meta and the local folder ──
  add({ id: 'player source: the tracker, nothing imported', mount: 'open', steps: [] });
  add({ id: 'player source: the tracker, 1,234 players imported', mount: 'open', trackerPlayers: 1234, steps: [] });
  add({
    id: 'player source: local, disconnected: choose a folder, change it, disconnect',
    mount: 'open',
    localPlayers: 3,
    steps: [
      tap('Local folder'),
      settle,
      { name: 'choose a folder', act: () => button('Choose folder…').click() },
      settle,
      { name: 'change it', act: () => button('Change…').click() },
      settle,
      { name: 'disconnect', act: () => button('Disconnect').click() },
      settle,
      tap('Tracker'),
    ],
  });
  add({
    id: 'player source: local, connected at load, with its count',
    mount: 'modal',
    localPlayers: 2,
    stored: { tpg_settings: SETTINGS({ playerSource: 'local' }) },
    folder: { status: 'connected', name: 'saved-folder' },
    steps: [open, settle],
  });
  add({
    id: 'player source: local, the listing fails',
    mount: 'open',
    stored: { tpg_settings: SETTINGS({ playerSource: 'local' }) },
    folder: { status: 'connected', name: 'saved-folder' },
    localPlayers: 5,
    localFailure: 'no-permission',
    steps: [
      settle,
      {
        name: 'the listing works again, a folder is picked',
        act: (ui) => {
          ui.side.local.set({ failure: null });
          ui.side.folder.set({ status: 'disconnected' });
        },
      },
      settle,
      { name: 'choose a folder', act: () => button('Choose folder…').click() },
      settle,
    ],
  });
  add({
    id: 'player source: local, needs permission: reconnect granted',
    mount: 'open',
    localPlayers: 1,
    stored: { tpg_settings: SETTINGS({ playerSource: 'local' }) },
    folder: { status: 'needs-permission', name: 'saved-folder' },
    steps: [settle, { name: 'reconnect', act: () => button('Reconnect').click() }, settle],
  });
  add({
    id: 'player source: local, needs permission: reconnect denied, then forget',
    mount: 'open',
    stored: { tpg_settings: SETTINGS({ playerSource: 'local' }) },
    folder: { status: 'needs-permission', name: 'saved-folder', permission: 'deny' },
    steps: [{ name: 'reconnect', act: () => button('Reconnect').click() }, settle, { name: 'forget', act: () => button('Forget').click() }, settle],
  });
  add({
    id: 'player source: local, the picker fails, then is cancelled',
    mount: 'open',
    stored: { tpg_settings: SETTINGS({ playerSource: 'local' }) },
    folder: { picker: 'fail' },
    steps: [
      { name: 'choose a folder', act: () => button('Choose folder…').click() },
      settle,
      {
        name: 'cancel the picker',
        act: (ui) => {
          ui.side.folder.set({ picker: 'cancel' });
          button('Choose folder…').click();
        },
      },
      settle,
    ],
  });
  add({
    id: 'player source: local, busy while the picker is open',
    mount: 'open',
    localPlayers: 4,
    stored: { tpg_settings: SETTINGS({ playerSource: 'local' }) },
    folder: { hold: true },
    steps: [
      { name: 'choose a folder', act: () => button('Choose folder…').click() },
      settle,
      { name: 'a folder is picked', act: (ui) => ui.side.folder.release() },
      settle,
    ],
  });
  add({
    id: 'player source: local, unsupported browser',
    mount: 'open',
    stored: { tpg_settings: SETTINGS({ playerSource: 'local' }) },
    folder: { status: 'unsupported' },
    steps: [tap('Local folder'), tap('Tracker')],
  });
  add({
    id: 'player source: tracker, local unsupported: the option is disabled',
    mount: 'open',
    folder: { status: 'unsupported' },
    steps: [tap('Local folder')],
  });

  // ── The cache ──
  add({
    // Real time (only Date is faked), with half a second either side of the 2 s.
    id: 'cache: cleared, back after 2 s',
    mount: 'open',
    steps: [{ name: 'clear the cache', act: () => button('Clear local folder cache').click() }, later(1500), later(1000)],
  });

  // ── Styling: the map theme, each control, its reset ──
  add({
    id: 'styling: every row, then reset',
    mount: 'open',
    steps: [
      tab('Styling'),
      {
        name: 'points size 7',
        act: (ui) => {
          input(row('Size', 0).querySelector('input') as HTMLInputElement, '7');
          stored(ui);
        },
      },
      {
        name: 'target colour: the orange swatch',
        act: (ui) => {
          (row('Colour').querySelector('button[title="#f97316"]') as HTMLElement).click();
          stored(ui);
        },
      },
      {
        name: 'target size 15',
        act: (ui) => {
          input(row('Size', 1).querySelector('input') as HTMLInputElement, '15');
          stored(ui);
        },
      },
      {
        name: 'highlight size 4',
        act: (ui) => {
          input(row('Size', 2).querySelector('input') as HTMLInputElement, '4');
          stored(ui);
        },
      },
      {
        name: 'A: a custom colour',
        act: (ui) => {
          input(row('A').querySelector('input[type="color"]') as HTMLInputElement, '#123456');
          stored(ui);
        },
      },
      {
        name: 'A Derived: the grey swatch',
        act: (ui) => {
          (row('A Derived').querySelector('button[title="#94a3b8"]') as HTMLElement).click();
          stored(ui);
        },
      },
      {
        name: 'B: the red swatch',
        act: (ui) => {
          (row('B').querySelector('button[title="#ef4444"]') as HTMLElement).click();
          stored(ui);
        },
      },
      {
        name: 'B Derived: the green swatch',
        act: (ui) => {
          (row('B Derived').querySelector('button[title="#22c55e"]') as HTMLElement).click();
          stored(ui);
        },
      },
      {
        name: 'AB Derived: the yellow swatch',
        act: (ui) => {
          (row('AB Derived').querySelector('button[title="#eab308"]') as HTMLElement).click();
          stored(ui);
        },
      },
      tap('Reset to Defaults'),
      tap('Reset to Defaults'),
    ],
  });
  add({
    id: 'styling: a stored theme, every swatch on one row',
    mount: 'open',
    stored: { tpg_settings: SETTINGS({ mapTheme: { targetColor: '#3b82f6', colorA: '#ec4899', pointSize: 3 } }) },
    steps: [
      tab('Styling'),
      ...['#ef4444', '#f97316', '#eab308', '#22c55e', '#14b8a6', '#22d3ee', '#3b82f6', '#6366f1', '#a855f7', '#ec4899', '#f43f5e', '#94a3b8'].map(
        (colour): SettingsStep => ({
          name: `target ${colour}`,
          act: (ui) => {
            (row('Colour').querySelector(`button[title="${colour}"]`) as HTMLElement).click();
            stored(ui);
          },
        }),
      ),
    ],
  });
  add({
    id: 'styling: phone width',
    viewport: 'phone',
    mount: 'open',
    stored: { tpg_settings: SETTINGS({ mapTheme: { highlightSize: 12 } }) },
    steps: [tab('Styling')],
  });

  // ── Storage: groups, sizes, reclaim, the estimate ──
  add({ id: 'storage: nothing stored', mount: 'storage', steps: [] });
  add({ id: 'storage: seeded, the estimate absent', mount: 'storage', stored: SEEDED, steps: [] });
  add({ id: 'storage: seeded, the estimate present', mount: 'storage', stored: SEEDED, estimate: { usage: 3_456_789, quota: 1_234_567_890 }, steps: [settle] });
  add({ id: 'storage: the estimate without a quota', mount: 'storage', stored: SEEDED, estimate: 'incomplete', steps: [settle] });
  add({ id: 'storage: the estimate throws', mount: 'storage', estimate: 'throws', steps: [settle] });
  add({
    id: 'storage: expand, remove a key, clear a safe group, confirm a clear',
    mount: 'storage',
    stored: SEEDED,
    steps: [
      { name: 'expand the first group', act: () => (all('button[title="Show individual keys"]')[0] as HTMLElement).click() },
      { name: 'expand the last group', act: () => (all('button[title="Show individual keys"]').at(-1) as HTMLElement).click() },
      { name: 'remove its first key', act: () => (all('button[title="Remove this key"]')[0] as HTMLElement).click() },
      { name: 'collapse the first group', act: () => (all('button[title="Show individual keys"]')[0] as HTMLElement).click() },
      {
        name: 'clear the first safe group',
        act: () => {
          const safe = only(
            all('span')
              .filter((s) => s.textContent === 'Safe')
              .slice(0, 1),
            'the first "Safe" tag',
          );
          const clear = safe.closest('div.flex.items-center.gap-3')?.querySelector('button:last-child');
          if (!clear) throw new Error('no Clear button beside the first "Safe" tag');
          (clear as HTMLElement).click();
        },
      },
      { name: 'clear a group that is not safe', act: () => nthButton('Clear', 0).click() },
      { name: 'confirm it', act: () => button('Confirm?').click() },
      { name: 'arm another', act: () => nthButton('Clear', 1).click() },
      { name: 'arm a third instead', act: () => nthButton('Clear', 2).click() },
    ],
  });
  add({
    id: 'storage: a confirm runs out after 3 s',
    mount: 'storage',
    stored: { tpg_editor_files: KB(4), tpg_settings: '{}' },
    // Real time, with half a second either side of the 3 s.
    steps: [
      { name: 'clear a group that is not safe', act: () => nthButton('Clear', 0).click() },
      later(2500),
      later(1000),
      { name: 'clear it again', act: () => nthButton('Clear', 0).click() },
    ],
  });
  add({
    id: 'storage: free up the safe groups at once',
    mount: 'storage',
    stored: SEEDED,
    steps: [{ name: 'clear caches', act: () => button('Clear caches').click() }],
  });
  add({
    id: 'storage: nearly full (orange), cleared',
    mount: 'storage',
    stored: { tpg_editor_files: KB(3600), tpg_host_mock: KB(20) },
    steps: [
      { name: 'expand the editor files', act: () => (all('button[title="Show individual keys"]')[0] as HTMLElement).click() },
      { name: 'remove the big key', act: () => (all('button[title="Remove this key"]')[0] as HTMLElement).click() },
    ],
  });
  add({
    id: 'storage: full (red), cleared',
    mount: 'storage',
    stored: { tpg_editor_files: KB(4700) },
    steps: [
      { name: 'expand', act: () => (all('button[title="Show individual keys"]')[0] as HTMLElement).click() },
      { name: 'remove the big key', act: () => (all('button[title="Remove this key"]')[0] as HTMLElement).click() },
    ],
  });
  add({
    id: 'storage: in the modal, phone width',
    viewport: 'phone',
    mount: 'open',
    stored: SEEDED,
    estimate: { usage: 10_000, quota: 20_000 },
    steps: [tab('Storage'), settle],
  });
  // The legacy games cache's localStorage keys: freed as the page loads (the site install, through
  // @tpg-kit/browser/caches), so the harness's seed and
  // the tab hold none. One written after the load waits for the tab's next look, then shows in the Games
  // cache group, a safe one, and goes with "Clear caches".
  add({
    id: 'storage: games cache keys freed as the page loads; one written after is the Games cache',
    mount: 'storage',
    stored: { tpg_games_cache_games: KB(2), tpg_games_cache_season_a: 'v', tpg_settings: '{}', 'tpg_collapse_card-a': 'true' },
    steps: [
      settle,
      { name: 'a games cache key written after the load', act: () => localStorage.setItem('tpg_games_cache_round_a', KB(3)) },
      { name: 'clear caches (the tab looks again)', act: () => button('Clear caches').click() },
      { name: 'expand the Games cache', act: () => (all('button[title="Show individual keys"]')[0] as HTMLElement).click() },
      { name: 'clear caches again', act: () => button('Clear caches').click() },
    ],
  });
  return out;
}
