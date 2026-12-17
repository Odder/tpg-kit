// The host's Submissions page, Review and the bot cards, case by case: a Discord thread pasted
// and parsed, the roster's status, a review (decisions, the entries' edits, marks and bonuses, immunity,
// "score as", the Street View pane with and without a Maps key and its cone), Setup's TPG bot card and
// the Submissions page on the bot, with the botHook flag off and on. submissions.equivalence.test.tsx
// plays them against their recording, as the frame's cases are (frame.cases.test-utils.ts: the frame
// mounted in a router, signed in as the
// mock's owner, on the site cases' platform and mock site); every step writes what those do, then:
//
// - `map`: what Review's map was asked since the step before (review-map.test-utils.tsx: the probe over
//   ui/map's recording MapLibre fake: the layers' sources and data, the cone's source, layers and markers);
// - `opened`: the links a step opened in a new tab (window.open, which opens nothing here);
// - `clipboard`: what a step copied;
// - `google`: what the interactive Street View pane asked of the Google Maps API (a fake, installed as
//   window.google, so the loader never adds the Maps script: fake-google-maps.test-utils.ts);
// - `off-site`: any request a step made with the global fetch (none: the site's client is the mock's).
//
// The Maps key is the site's (@tpg-kit/browser's setGoogleMapsKey, which the shell installs from
// platform.googleMapsKey). `load` sets it from `caseMapsKey()` before the pages load.
//
// The Round sidebar, the round bar, the map, the roster card and the live board's button are the frame
// cases' placeholders, so these cases are about the Submissions page, Review and the bot cards. The
// fixtures are synthetic (D24): the mock's cast, its server and game, made-up names (north-fox, south-owl, …).

import { defaultContext } from '@tpg-kit/browser/host';
import type { HostConfig } from '@tpg-kit/scoring';
import { type FakeGoogle, installFakeGoogle } from './fake-google-maps.test-utils';
import { button, card, click, type FrameCase, type FrameGoldens, find, fire, one, playFrame, titled, typeInto, words } from './frame.cases.test-utils';
import { resetReviewMap, reviewMap } from './review-map.test-utils';
import { caseSite, type SiteSteps } from './site-cases.test-utils';
import type { FrameModules } from './frame.cases.test-utils';
import type { HostStore } from './stores/store.cases.test-utils';

// ── Playing them ────────────────────────────────────────────────────────────

/** The six-digit grouping (ui/widgets' groupDigits): 12+ digit runs as 123456_789012_…, so no line holds a long run (D24). */
export const groupDigits = (line: string) => line.replace(/\d{12,}/g, (run) => run.replace(/\d{6}(?=\d)/g, '$&_'));

/**
 * Play every case (frame.cases.test-utils.ts' playFrame), each line and body with its long digit runs
 * grouped: the map's coordinates and the mock's ids.
 */
export async function playSubmissions(load: () => Promise<FrameModules>, cases: FrameCase[] = submissionsCases()): Promise<FrameGoldens> {
  const played = await playFrame(load, cases);
  return Object.fromEntries(Object.entries(played).map(([k, lines]) => [k, lines.map((line) => groupDigits(withoutMonitorTimers(line)))])) as FrameGoldens;
}

/**
 * The timers a case leaves, without the map layers' re-render monitor's: each warning it gives sets a
 * five-second timer to warn again (base's perf.ts), and how many it gives depends on how
 * often a layer re-ran (PERF_MONITOR, below). Nothing else in these pages sets a timer of five seconds.
 */
function withoutMonitorTimers(line: string): string {
  if (!line.startsWith('timers = ')) return line;
  const timers = JSON.parse(line.slice('timers = '.length)) as string[];
  return `timers = ${JSON.stringify(timers.filter((x) => x !== 'timeout 5000'))}`;
}

// ── The page's browser APIs, for a case ─────────────────────────────────────

/**
 * The map layers' dev-only re-render monitor (@tpg-kit/map's): it counts how often a layer's memo ran in
 * the last second, and with the case's clock stopped that second never ends, so it counts every run in
 * the case. How often the store re-runs a layer differs from the recording (see mapChanges); what the
 * layer ends up showing doesn't.
 */
const PERF_MONITOR = ['[PERF:WARNING]'];

const KEY = '__tpgReviewMapsKey';

/** The Maps key the case being played gives the site (undefined: none). */
export function caseMapsKey(): string | undefined {
  return (globalThis as Record<string, unknown>)[KEY] as string | undefined;
}

/**
 * A case's own stand-ins: window.open, the clipboard and the global fetch recorded; the fake Google
 * Maps API when the case has a key; URL.createObjectURL (a bot photo's) numbered; a date's
 * toLocaleString in one locale. `observe` writes
 * what each recorded since the step before.
 */
export function recorders(opts: { mapsKey?: string } = {}): Pick<FrameCase, 'prepare' | 'observe' | 'quiet'> & { google: () => FakeGoogle } {
  const opened: string[] = [];
  const copied: string[] = [];
  const offSite: string[] = [];
  let google: FakeGoogle | null = null;
  let traceSeen = 0;
  const mapState = new Map<string, string>();
  let googleSeen = 0;
  let clipboardText = '';
  const take = (list: string[]) => list.splice(0);
  return {
    quiet: PERF_MONITOR,
    google: () => {
      if (!google) throw new Error('this case has no Maps key');
      return google;
    },
    prepare: () => {
      const g = globalThis as Record<string, unknown>;
      const nav = navigator as unknown as Record<string, unknown>;
      const open = window.open;
      const fetch = g.fetch;
      const hadClipboard = Object.getOwnPropertyDescriptor(nav, 'clipboard');
      const hadPermissions = Object.getOwnPropertyDescriptor(nav, 'permissions');
      const urls = URL as unknown as Record<string, unknown>;
      const createObjectURL = urls.createObjectURL;
      const revokeObjectURL = urls.revokeObjectURL;
      let blobs = 0;
      const toLocaleString = Date.prototype.toLocaleString;
      // A bot post's time in one locale (the machine's otherwise), in the site cases' time zone.
      Date.prototype.toLocaleString = function (this: Date, locales?: Intl.LocalesArgument, options?: Intl.DateTimeFormatOptions) {
        return toLocaleString.call(this, locales ?? 'en-GB', { timeZone: 'UTC', ...options });
      };
      resetReviewMap();
      traceSeen = 0;
      mapState.clear();
      googleSeen = 0;
      g[KEY] = opts.mapsKey;
      window.open = ((url?: string | URL, target?: string, features?: string) => {
        opened.push(`${String(url)} ${target ?? ''} ${features ?? ''}`.trim());
        return null;
      }) as typeof window.open;
      g.fetch = (input: unknown) => {
        offSite.push(String(input instanceof Request ? input.url : input));
        return Promise.reject(new TypeError('Failed to fetch'));
      };
      Object.defineProperty(nav, 'clipboard', {
        configurable: true,
        value: {
          writeText: async (text: string) => {
            copied.push(text);
          },
          readText: async () => clipboardText,
          read: async () => [
            {
              types: ['text/plain'],
              getType: async () => ({ text: async () => clipboardText }),
            },
          ],
        },
      });
      // Never granted on focus: the page stays quiet until the Paste button is used.
      Object.defineProperty(nav, 'permissions', { configurable: true, value: { query: async () => ({ state: 'prompt' }) } });
      urls.createObjectURL = () => `blob:photo-${++blobs}`;
      urls.revokeObjectURL = () => {};
      const fake = opts.mapsKey ? installFakeGoogle() : null;
      google = fake?.google ?? null;
      (g as { __tpgCaseClipboard?: (text: string) => void }).__tpgCaseClipboard = (text) => {
        clipboardText = text;
      };
      return () => {
        Date.prototype.toLocaleString = toLocaleString;
        fake?.undo();
        window.open = open;
        g.fetch = fetch;
        if (hadClipboard) Object.defineProperty(nav, 'clipboard', hadClipboard);
        else delete nav.clipboard;
        if (hadPermissions) Object.defineProperty(nav, 'permissions', hadPermissions);
        else delete nav.permissions;
        urls.createObjectURL = createObjectURL;
        urls.revokeObjectURL = revokeObjectURL;
        delete g[KEY];
        delete (g as { __tpgCaseClipboard?: unknown }).__tpgCaseClipboard;
        resetReviewMap();
      };
    },
    observe: () => {
      const out: [string, unknown][] = [];
      const trace = reviewMap()?.trace() ?? [];
      if (trace.length < traceSeen) traceSeen = 0;
      const changes = mapChanges(trace.slice(traceSeen), mapState);
      if (changes.length) out.push(['map', changes]);
      traceSeen = trace.length;
      if (opened.length) out.push(['opened', take(opened)]);
      if (copied.length) out.push(['clipboard', take(copied)]);
      if (offSite.length) out.push(['off-site', take(offSite)]);
      const log = google?.log ?? [];
      if (log.length > googleSeen) out.push(['google', log.slice(googleSeen)]);
      googleSeen = log.length;
      return out;
    },
  };
}

/** A map call that sets something's state (a source's data, a layer's paint, layout or filter, a marker's place): its key. */
const MAP_STATE = /^(source \S+\.setData|set(?:Paint|Layout)Property \S+ \S+|setFilter \S+|Marker#\d+\.setLngLat|canvas\.style\.\S+) /;
/** What a removal forgets: the source's data, the layer's paint, layout and filter, the marker's place. */
const MAP_GONE = /^(?:removeSource|removeLayer) (\S+)$|^(Marker#\d+)\.remove$/;

/** A state line compared by its value: the fake writes undefined as undef, JSON as null. */
const asValue = (line: string) => line.replace(/\bundef\b/g, 'null');

/** What an addSource or addLayer line sets up at once (its data, its paint and layout), as the calls that set them would read. */
function seeded(line: string): [key: string, line: string][] {
  const m = /^add(Source|Layer) (?:(\S+) )?(\{.*\})(?: before .*)?$/.exec(line);
  if (!m) return [];
  let spec: Record<string, unknown>;
  try {
    spec = JSON.parse(asValue(m[3]));
  } catch {
    return [];
  }
  if (m[1] === 'Source') return spec.data === undefined ? [] : [[`source ${m[2]}.setData`, `source ${m[2]}.setData ${JSON.stringify(spec.data)}`]];
  const id = String(spec.id);
  const out: [string, string][] = [];
  for (const [kind, verb] of [
    ['paint', 'setPaintProperty'],
    ['layout', 'setLayoutProperty'],
  ] as const) {
    for (const [k, v] of Object.entries((spec[kind] as Record<string, unknown>) ?? {}))
      out.push([`${verb} ${id} ${k}`, `${verb} ${id} ${k} ${JSON.stringify(v)}`]);
  }
  return out;
}

/**
 * What the map was asked in a step, as a change of what it shows: every call that adds, removes or
 * listens in the order made, then each state that ended the step other than it began (its last call),
 * sorted. A source's data and a layer's paint and layout begin as their addSource and addLayer set
 * them. A layer drawn again with what it already had, or the order the layers' effects ran in, isn't a
 * change: the recorded store and this one re-run their effects differently (a value kept, or made again
 * as a new object after an edit), which ui/map's goldens don't pin either.
 */
function mapChanges(fresh: string[], state: Map<string, string>): string[] {
  const events: string[] = [];
  const last = new Map<string, string>();
  for (const line of fresh) {
    const set = MAP_STATE.exec(line);
    if (set) {
      last.set(set[1], line);
      continue;
    }
    events.push(line);
    const gone = MAP_GONE.exec(line);
    const id = gone?.[1] ?? gone?.[2];
    if (id) {
      for (const k of [...state.keys(), ...last.keys()]) {
        if (k === `${id}.setLngLat` || k === `source ${id}.setData` || k.split(' ')[1] === id) {
          state.delete(k);
          last.delete(k);
        }
      }
    }
    for (const [k, value] of seeded(line)) state.set(k, asValue(value));
  }
  const changed: string[] = [];
  for (const [k, line] of last) {
    if (state.get(k) === asValue(line)) continue;
    state.set(k, asValue(line));
    changed.push(line);
  }
  return [...events, ...changed.sort()];
}

/** What the clipboard holds for the page's Paste button. */
const setClipboard = (text: string) => (globalThis as { __tpgCaseClipboard?: (t: string) => void }).__tpgCaseClipboard?.(text);

// ── Doing things the way a person does ──────────────────────────────────────

/** A paste into the page's paste box (what a Ctrl+V there sends). */
export function paste(text: string, html = ''): void {
  const box = find('div[tabindex="0"]', 'Click here and press Ctrl+V', { prefix: true });
  const e = new Event('paste', { bubbles: true, cancelable: true });
  Object.defineProperty(e, 'clipboardData', { value: { getData: (type: string) => (type === 'text/html' ? html : type === 'text/plain' ? text : '') } });
  fire(box, e);
}

/** A key pressed while nothing in particular has the focus (Review's shortcuts). */
export const press = (key: string) => fire(document.body, new KeyboardEvent('keydown', { key, bubbles: true }));

/** A key pressed in a field. */
export const keyIn = (e: HTMLElement, key: string) => fire(e, new KeyboardEvent('keydown', { key, bubbles: true }));

/** A field changed and left (what a change event follows). */
function change(e: HTMLElement, value: string): void {
  const input = e as HTMLInputElement;
  input.value = value;
  fire(input, new Event('change', { bubbles: true }));
}
function tick(e: HTMLElement, checked: boolean): void {
  const input = e as HTMLInputElement;
  input.checked = checked;
  fire(input, new Event('change', { bubbles: true }));
}

/** A row of the Submissions list, by the poster's name. */
function rowOf(name: string): HTMLElement {
  const rows = [...document.body.querySelectorAll('div.group')].filter((d) => words(d).startsWith(name));
  if (rows.length !== 1) throw new Error(`${rows.length} rows by ${name}`);
  return rows[0] as HTMLElement;
}

/** Review's entry cards, in order. */
const entryCards = () => [...document.body.querySelectorAll('div[title="Focus this location"]')] as HTMLElement[];
/** The coordinate field of an entry card (the one titled to correct it). */
export const coordField = (n: number) => entryCards()[n].querySelector('input[title="Correct the coordinate — any format works"]') as HTMLInputElement;
/** The player field of an entry card. */
const playerField = (n: number) => entryCards()[n].querySelector('input[list="review-name-suggestions"]') as HTMLInputElement;

/** Pick an entry of the review map's right-click menu, at a place. */
function rightClickMenu(label: string, lat: number, lng: number): void {
  const options = reviewMap()?.props?.contextMenuExtraOptions as { label: string; action: (c: { lat: number; lng: number }) => void }[] | undefined;
  const option = options?.find((o) => o.label === label);
  if (!option) throw new Error(`the review map's menu has no "${label}"`);
  option.action({ lat, lng });
}

/** The switch of a layer in the review map's Layers panel, once that's open. */
const layerSwitch = (label: string) => find('label', label, { prefix: true }).querySelector('input') as HTMLInputElement;

/** Drag the Street View cone's handle on the review map, from where it is to a point on the map's canvas. */
function dragCone(x: number, y: number): void {
  const handle = reviewMap()
    ?.markers()
    .find((m) => m.options.element.title === 'Drag to aim Street View');
  if (!handle) throw new Error('no cone handle on the review map');
  fire(handle.options.element, new MouseEvent('pointerdown', { button: 0, bubbles: true, cancelable: true }));
  fire(window, new MouseEvent('pointermove', { clientX: x, clientY: y }));
  fire(window, new MouseEvent('pointerup', { clientX: x, clientY: y }));
}

// ── Fixtures ────────────────────────────────────────────────────────────────

/** Part one of a made-up thread, as Discord's plain-text copy has it. */
export const PART_1 = ['north-fox — Today at 6:00 PM', '45.1, 10.1', 'Image', 'south-owl — Today at 6:05 PM', 'here: 44.9, 9.8'].join('\n');
/** Part two: a post for two (a tag), chat, a newcomer's post at sea. */
export const PART_2 = [
  'east-elk — Today at 6:10 PM',
  '@north-fox 45.3, 10.4',
  '46, 11',
  'Image',
  'Image',
  'new-hare — Today at 6:12 PM',
  'good luck everyone',
  'new-hare — Today at 6:15 PM',
  '-10.5, 20.25',
  'Image',
].join('\n');
/** Rows from a spreadsheet: a player and a coordinate. */
const TABLE = ['player,coordinates', 'west-ram,47.5 8.5', 'far-yak,43.2 11.3'].join('\n');

/** A context with a target and a formula (distance, and a review mark and amount, when asked). */
export function cup(name: string, change: Partial<HostConfig> = {}, opts: { bonuses?: boolean } = {}): HostConfig {
  const ctx = defaultContext(name);
  const terms = opts.bonuses
    ? [
        ...ctx.scoring.formula.terms,
        { id: 'mark-photo', kind: 'review', enabled: true, control: 'mark', op: 'add', amount: 250, label: 'Photo of the round' },
        { id: 'amount-pen', kind: 'review', enabled: true, control: 'amount', op: 'add', label: 'Penalty' },
        { id: 'mult-x', kind: 'review', enabled: true, control: 'amount', op: 'multiply' },
      ]
    : ctx.scoring.formula.terms;
  return {
    ...ctx,
    targets: [{ input: '45, 10', lineEndInput: '' }],
    scoring: { ...ctx.scoring, formula: { terms: terms as HostConfig['scoring']['formula']['terms'] } },
    ...change,
  };
}

/** The mock's game on its server, as a context linked to it holds it. */
const GAME_LINK = {
  guildId: 'guild-a',
  gameId: 'game-1',
  seasonId: 'season-1',
  threadId: 'thread-1',
  guildName: 'Server A',
  gameTitle: 'Game 1',
  seasonNumber: 1,
};

/** Make the context, open it, then the roster: each name on a team of their own, and `pairs` together. */
export const withContext =
  (ctx: () => HostConfig, roster: string[] = [], pairs: [string, string][] = [], more?: (host: HostStore) => void) =>
  async (host: HostStore, t: SiteSteps<FrameModules>) => {
    await t.call('createContextFromConfig', () => host.createContextFromConfig(ctx()).name);
    await t.step('a context');
    const ids = new Map<string, string>();
    // One at a time: a player joins the roster once the registry holds them.
    for (const name of roster) {
      ids.set(name, host.addRosterPlayer(name) ?? '');
      await host.flushHost();
    }
    for (const [a, b] of pairs) host.groupIntoTeam([ids.get(a) ?? '', ids.get(b) ?? ''], `${a} & ${b}`);
    more?.(host);
    await t.step('its roster');
  };

export const ROSTER = ['north-fox', 'south-owl', 'east-elk', 'west-ram'];

// ── The cases ───────────────────────────────────────────────────────────────

export function submissionsCases(): FrameCase[] {
  const thread = recorders();
  const roster = recorders();
  const decide = recorders();
  const edits = recorders();
  const scoreAs = recorders();
  const embed = recorders();
  const pano = recorders({ mapsKey: 'case-maps-key' });
  const layers = recorders();
  const hookOff = recorders();
  const card1 = recorders();
  const onBot = recorders();
  const approveAgain = recorders();
  const offAgain = recorders();
  const guards = recorders();
  return [
    {
      name: 'submissions: a Discord thread pasted in two parts, a table, and the list',
      url: '/host/submissions',
      before: withContext(() => cup('Paste Cup'), ROSTER),
      ...thread,
      run: async ({ step }) => {
        await step('part one', () => paste(PART_1));
        await step('part one again: nothing new', () => paste(PART_1));
        await step('part two', () => paste(PART_2));
        await step('something that is neither', () => paste('just a note to self'));
        await step('the Paste button, with rows from a spreadsheet on the clipboard', () => {
          setClipboard(TABLE);
          click(button('Paste from clipboard'));
        });
        await step('import the rows', () => click(button('Import', { prefix: true })));
        await step('handles, not nicknames', () => click(button('Handles')));
        await step('nicknames again', () => click(button('Nicknames')));
        await step('only those to review', () => click(button('To review')));
        await step('only the issues', () => click(button('Issues')));
        await step('all of them', () => click(button('All')));
        await step("remove south-owl's", () => click(rowOf('south-owl').querySelector('button[aria-label="Remove submission"]') as HTMLElement));
        await step('clear them all', () => click(button('Clear')));
      },
    },
    {
      name: 'submissions: the roster, who is missing copied, a player opened in review, Review asked for',
      url: '/host/submissions',
      before: withContext(
        () => cup('Roster Cup'),
        ROSTER,
        [['east-elk', 'west-ram']],
        (host) => {
          const d = host.players().find((p) => p.username === 'west-ram' || p.nickname === 'west-ram');
          if (d) host.setPlayerPing(d.id, false);
        },
      ),
      ...roster,
      run: async ({ step, tab }) => {
        await step('the status, before any submission');
        await step('the thread', () => {
          paste(PART_1);
          paste(PART_2);
        });
        await step('copy who is missing', () => click(button('Copy missing as @mentions', { prefix: true })));
        await step("open north-fox's submission", () => click(find('button', 'north-fox', { within: cardOf('Submission status') })));
        await step('close it', () => press('Escape'));
        await step('the round bar asks for Review: the page opens it', () => tab.askForReview?.());
        await step('close it again', () => press('Escape'));
      },
    },
    {
      name: 'review: approve, exclude, verify a pair at a time, re-open, the links and the keys',
      url: '/host/submissions',
      before: withContext(() => cup('Review Cup'), ROSTER),
      ...decide,
      run: async ({ step }) => {
        await step('the thread', () => paste(`${PART_1}\n${PART_2}`));
        await step('open review', () => click(button('Review · 4 new')));
        await step('approve (Enter)', () => press('Enter'));
        await step('back (←)', () => press('ArrowLeft'));
        await step('exclude it (X)', () => press('x'));
        await step('back, and re-open it', () => {
          press('ArrowLeft');
          click(button('Re-open'));
        });
        await step('forward (→)', () => press('ArrowRight'));
        await step('verify the first of two (V)', () => press('v'));
        await step('the links: Maps, Street View, Earth, PeakFinder', () => {
          for (const k of ['m', 's', 'e', 'p']) press(k);
        });
        await step('verify the second (V)', () => press('v'));
        await step('Prev, Next', () => {
          click(button('← Prev'));
          click(button('Next →'));
        });
        await step('the map: Street View here', () => rightClickMenu('Street View here', 45.2, 10.2));
        await step('close (Esc)', () => press('Escape'));
      },
    },
    {
      name: 'review: coordinates corrected, reassigned, added and removed; marks, bonuses and immunity',
      url: '/host/submissions',
      before: withContext(() => cup('Bonus Cup', { format: { mode: 'gauntlet', eliminateMode: 'count', eliminateCount: 1 } }, { bonuses: true }), ROSTER),
      ...edits,
      run: async ({ step }) => {
        await step('the thread', () => paste(`${PART_1}\n${PART_2}`));
        await step('open review', () => click(button('Review · 4 new')));
        await step('correct the coordinate', () => {
          typeInto(coordField(0), '45.15, 10.05');
          keyIn(coordField(0), 'Enter');
        });
        await step('a coordinate that does not parse', () => typeInto(coordField(0), 'not a place'));
        await step('and blur it', () => fire(coordField(0), new FocusEvent('blur')));
        await step('add a missed coordinate', () => {
          typeInto(one('input[placeholder="Add a missed coordinate…"]'), '45.5, 10.5');
          click(button('Add'));
        });
        await step('reassign it to south-owl', () => change(playerField(1), 'south-owl'));
        await step('remove it', () => click(entryCards()[1].querySelector('button[title="Remove this coordinate"]') as HTMLElement));
        await step('the photo mark', () => tick(find('label', 'Photo of the round', { prefix: true }).querySelector('input') as HTMLElement, true));
        await step('a penalty of -100', () => typeInto(find('span', 'Penalty').parentElement?.querySelector('input') as HTMLElement, '-100'));
        await step('a multiplier of 1.5, then cleared', () => {
          const input = find('span', 'Multiplier').parentElement?.querySelector('input') as HTMLElement;
          typeInto(input, '1.5');
          typeInto(input, '');
        });
        await step('immunity (I)', () => press('i'));
        await step('and off again, with the box', () =>
          tick(find('label', 'This photo earns immunity', { prefix: true }).querySelector('input') as HTMLElement, false),
        );
        await step('approve', () => press('Enter'));
        await step("the newcomer's post: reassign it to a suggestion", async () => {
          for (let i = 0; i < 3 && !document.body.textContent?.includes('New player'); i++) press('ArrowRight');
        });
        await step('the map: move the point here', () => rightClickMenu('Move point here', -10.25, 20.5));
        await step('the map: add a coordinate here', () => rightClickMenu('Add coordinate here', -11, 21));
        await step('close', () => click(titled('Close (Esc)')));
      },
    },
    {
      name: 'review: score as, from the map and from the entry',
      url: '/host/submissions',
      before: withContext(() => cup('Ruling Cup'), ROSTER),
      ...scoreAs,
      run: async ({ step }) => {
        await step('the thread', () => paste(`${PART_1}\n${PART_2}`));
        await step('open review', () => click(button('Review · 4 new')));
        await step('the map: score as here', () => rightClickMenu('Score as here', 45.02, 10.02));
        await step('next, then the map: score the focused point as here', () => {
          press('ArrowRight');
          press('ArrowRight');
          rightClickMenu('Score focused point as here', 44.5, 9.5);
        });
        await step('back to the first: its ruling, open in the entry', () => {
          press('ArrowLeft');
          press('ArrowLeft');
          click(find('button', 'Edit', { within: entryCards()[0] }));
        });
        await step('another submission instead', () => click(button('Another submission')));
        await step('tie it with the nearest', () => click(entryCards()[0].querySelector('div.max-h-44 button') as HTMLElement));
        await step('a note for the board', () => {
          const note = one('input[placeholder^="Note for the board"]');
          typeInto(note, 'same tower, per rule 4');
          fire(note, new FocusEvent('blur'));
        });
        await step('done', () => click(button('Done')));
        await step('the next: score as a place typed in', () => {
          press('ArrowRight');
          click(find('button', 'Score as…', { within: entryCards()[0] }));
          typeInto(one('input[placeholder="Where to measure from — any coordinate format"]'), '44.95, 9.85');
          click(button('Set'));
        });
        await step('done again', () => click(button('Done')));
        await step('and remove it again', () => click(find('button', '✕', { within: entryCards()[0] })));
        await step('close; the list says it is scored as', () => press('Escape'));
      },
    },
    {
      name: 'review: Street View without a Maps key, the embed and its cone, hidden and shown',
      url: '/host/submissions',
      before: withContext(() => cup('Embed Cup'), ROSTER),
      ...embed,
      run: async ({ step }) => {
        await step('the thread', () => paste(PART_1));
        await step('open review', () => click(button('Review · 2 new')));
        await step('drag the cone to aim it east', () => dragCone(700, 320));
        await step('PeakFinder looks the same way', () => press('p'));
        await step('the next submission', () => press('ArrowRight'));
        await step('hide Street View', () => click(button('Hide Street View')));
        await step('close, and open review again', () => {
          press('Escape');
          click(button('Review · 2 new'));
        });
        await step('show it again', () => click(button('Show Street View')));
      },
    },
    {
      name: 'review: Street View with a Maps key, the interactive panorama both ways',
      url: '/host/submissions',
      before: withContext(() => cup('Panorama Cup'), ROSTER),
      ...pano,
      run: async ({ step }) => {
        await step('the thread', () => paste(`${PART_1}\n${PART_2}`));
        await step('open review', () => click(button('Review · 4 new')));
        await step('a person turns the panorama', () => pano.google().turn(123));
        await step('a person walks it along', () => pano.google().walk(45.1003, 10.1004));
        await step('the next submission', () => press('ArrowRight'));
        await step('the next', () => press('ArrowRight'));
        await step('the post at sea: no coverage', () => press('ArrowRight'));
        await step('close', () => press('Escape'));
      },
    },
    {
      name: "review: the map's layers, switched on and off, and kept; the shape a coordinate is in",
      url: '/host/submissions',
      before: withContext(() => cup('Layers Cup'), ROSTER),
      ...layers,
      run: async ({ step }) => {
        await step('the thread', () => paste(PART_1));
        await step('open review: the dataset is off', () => click(button('Review · 2 new')));
        await step('the layers', () => click(titled('Display options')));
        await step('the dataset on', () => tick(layerSwitch('Dataset'), true));
        await step('the Street View cone off: the pane stays', () => tick(layerSwitch('Street View cone'), false));
        await step('the targets and the distance lines off', () => {
          tick(layerSwitch('Targets'), false);
          tick(layerSwitch('Distance lines'), false);
        });
        await step('the targets on again', () => tick(layerSwitch('Targets'), true));
        await step('Space on a switch is the switch’s: nothing is approved', () => keyIn(layerSwitch('Targets'), ' '));
        await step('the next submission, from the switch', () => keyIn(layerSwitch('Targets'), 'ArrowRight'));
        await step('close, and open review again: as they were', () => {
          press('Escape');
          click(button('Review · 2 new'));
        });
        await step('moved into Country A: the card says so', () => {
          typeInto(coordField(0), '42, 12');
          keyIn(coordField(0), 'Enter');
        });
        await step('hide Street View: no cone to switch', () => {
          click(button('Hide Street View'));
          click(titled('Display options'));
        });
      },
    },
    {
      name: 'botHook off: a context linked to a game on the bot pastes its thread as before',
      url: '/host/submissions',
      before: withContext(
        () => cup('Linked Cup'),
        ROSTER,
        [],
        (host) => host.setBotLink(GAME_LINK),
      ),
      ...hookOff,
      run: async ({ step, page }) => {
        await step('the thread', () => paste(PART_1));
        await step('setup: no bot card', () => page.go('/host/setup'));
      },
    },
    {
      name: 'botHook on: Setup connects a game on the bot, says what it fills in, updates and disconnects',
      url: '/host/setup',
      flags: { botHook: true },
      before: withContext(() => cup('Connect Cup'), ROSTER),
      ...card1,
      run: async ({ step }) => {
        await step('open the bot card', () => click(card('TPG bot')));
        await step('start it in a thread: the link', () => {
          click(button('Start it in a Discord thread', { prefix: true }));
          typeInto(
            cardOf('TPG bot').querySelector('input[placeholder="https://discord.com/channels/…"]') as HTMLElement,
            'https://discord.com/channels/guild-a/thread-9',
          );
        });
        await step('start the game there: not a thread link', () => click(button('Start the game there')));
        await step('a thread on a server the bot is not set up on', () => {
          typeInto(
            cardOf('TPG bot').querySelector('input[placeholder="https://discord.com/channels/…"]') as HTMLElement,
            'https://discord.com/channels/123/456',
          );
          click(button('Start the game there'));
        });
        await step('connect a game I already run', () => click(button('Connect a game you already run', { prefix: true })));
        await step('pick the game', () => click(button('Game 1Server A')));
        await step('the names differ: back', () => click(button('Back')));
        await step('pick it again, and keep its name', () => {
          click(button('Game 1Server A'));
          click(button('“Game 1”'));
        });
        await step('update now', () => click(button('Update now')));
        await step('disconnect: keep it', () => {
          click(button('Disconnect'));
          click(button('Keep it'));
        });
        await step('disconnect', () => {
          click(button('Disconnect'));
          click(find('button', 'Disconnect', { within: find('div', 'Submissions stop coming from the bot.', { prefix: true }).parentElement }));
        });
      },
    },
    {
      name: 'botHook on: the Submissions page takes its posts from the bot, and Review decides them there',
      url: '/host/submissions',
      flags: { botHook: true },
      before: async (host, t) => {
        // Player C's post with a photo the bot keeps, marked as a spoiler; player-b's edited after the round closed.
        t.control.edit((state) => {
          state.bot.submissions.set(
            'round-2',
            (state.bot.submissions.get('round-2') ?? []).map((post) =>
              post.id === 'sub-3'
                ? { ...post, photos: [{ id: 'photo-1', isSpoiler: true, state: 'stored' }] }
                : post.id === 'sub-2'
                  ? { ...post, heldEdit: true }
                  : post,
            ) as never,
          );
        });
        await withContext(
          () => cup('Bot Cup'),
          ROSTER,
          [],
          (h) => h.setBotLink(GAME_LINK),
        )(host, t);
      },
      ...onBot,
      run: async ({ step }) => {
        await step('where the posts come from');
        await step('change it, then done', () => click(button('Change')));
        await step('done', () => click(button('Done')));
        await step('the edit made after closing: accept it', () => click(button('Accept the edit')));
        await step('open review', () => click(button('Review', { prefix: true })));
        await step('the spoiler: show it', () => click(button('Show it')));
        await step('verify it (V)', () => press('v'));
        await step('the next: ask them to edit it, then cancel', () => {
          click(button('Ask to edit'));
          click(button('Cancel'));
        });
        await step('reject it (X): too short a reason', () => {
          press('x');
          typeInto(one('#bot-reject-reason'), 'no');
        });
        await step('a reason, and send it', () => {
          typeInto(one('#bot-reject-reason'), 'Not in the area');
          click(button('Reject, and say so in the thread'));
        });
        await step('open review again', () => click(button('Review', { prefix: true })));
        await step('the map: move the point here', () => rightClickMenu('Move point here', 42.25, 12.95));
        await step('reopen it', () => click(button('Reopen')));
        await step('not a submission', () => click(button('Not a submission')));
        await step('close', () => press('Escape'));
      },
    },
    // What the cases above leave unpinned. Approving a submission excluded a step before clears the
    // exclusion.
    {
      name: 'review: an excluded submission approved after all',
      url: '/host/submissions',
      before: withContext(() => cup('Review Cup'), ROSTER),
      ...approveAgain,
      run: async ({ step }) => {
        await step('the thread', () => paste(PART_1));
        await step('open review', () => click(button('Review', { prefix: true })));
        await step('exclude it (X)', () => press('x'));
        await step('back (←)', () => press('ArrowLeft'));
        await step('approve it after all (Enter)', () => press('Enter'));
        await step('close (Esc)', () => press('Escape'));
      },
    },
    // A context that ran on the bot, the flag off since: Review shows the posts the bot brought, and fetches
    // none of their photos from it (H1, ReviewModal's liveBotLink).
    {
      name: 'botHook off since: Review on the posts the bot brought fetches none of their photos',
      url: '/host/submissions',
      flags: { botHook: true },
      before: async (host, t) => {
        t.control.edit((state) => {
          state.bot.submissions.set(
            'round-2',
            (state.bot.submissions.get('round-2') ?? []).map((post) => ({ ...post, photos: [{ id: 'photo-1', isSpoiler: false, state: 'stored' }] })) as never,
          );
        });
        await withContext(
          () => cup('Bot Cup'),
          ROSTER,
          [],
          (h) => h.setBotLink(GAME_LINK),
        )(host, t);
      },
      ...offAgain,
      run: async ({ step }) => {
        await step('where the posts come from');
        await step('the flag off', () => {
          const site = caseSite();
          site.flags = { ...site.flags, botHook: false };
        });
        await step('open review', () => click(button('Review', { prefix: true })));
        await step('the next (→)', () => press('ArrowRight'));
        await step('close (Esc)', () => press('Escape'));
      },
    },
    // Review's own guards on a bot post (V1, J1), which the bot refuses too, and a coordinate moved on a post
    // with two (E1): its second entry, by number.
    {
      name: "botHook on: Review's guards on a bot post, and the second of two coordinates moved",
      url: '/host/submissions',
      flags: { botHook: true },
      before: async (host, t) => {
        t.control.edit((state) => {
          state.bot.submissions.set(
            'round-2',
            (state.bot.submissions.get('round-2') ?? []).map((post) =>
              post.id === 'sub-5'
                ? { ...post, text: 'no coordinate here', entries: [] }
                : post.id === 'sub-3'
                  ? {
                      ...post,
                      text: 'two spots',
                      entries: [
                        ...post.entries,
                        {
                          ...post.entries[0],
                          id: 'entry-3b',
                          position: 1,
                          effective: { ...post.entries[0].effective, lat: 42.3, lon: 13.0 },
                          sourceLine: '42.3, 13',
                        },
                      ],
                    }
                  : post,
            ) as never,
          );
        });
        await withContext(
          () => cup('Bot Cup'),
          ROSTER,
          [],
          (h) => h.setBotLink(GAME_LINK),
        )(host, t);
      },
      ...guards,
      run: async ({ step }) => {
        /** Back through Review to its first post, then on until the post whose raw message this is (never past the last, which closes it). */
        const reviewTo = (text: string) => {
          const shown = () => [...document.body.querySelectorAll('div.fixed.inset-0.bg-bg-primary pre')].some((pre) => words(pre) === text);
          for (let i = 0; i < 6 && !shown(); i++) press('ArrowLeft');
          for (let i = 0; i < 6 && !shown(); i++) press('ArrowRight');
          if (!shown()) throw new Error(`no post saying "${text}" in Review`);
        };
        await step('where the posts come from');
        await step('open review', () => click(button('Review', { prefix: true })));
        await step('the post with no coordinate', () => reviewTo('no coordinate here'));
        await step('verify it (V): it needs one first', () => press('v'));
        await step('the post with two', () => reviewTo('two spots'));
        await step('move its second coordinate', () => {
          typeInto(coordField(1), '42.35, 13.05');
          keyIn(coordField(1), 'Enter');
        });
        await step('reject it (X): a two-letter reason, the form sent anyway', () => {
          press('x');
          const reason = one('#bot-reject-reason') as HTMLInputElement;
          typeInto(reason, 'no');
          reason.form?.requestSubmit();
        });
        await step('close', () => press('Escape'));
      },
    },
  ];
}

/** The whole card with this title: its header and its body (as the frame cases find one). */
function cardOf(title: string): HTMLElement {
  return card(title).parentElement?.parentElement?.parentElement as HTMLElement;
}
