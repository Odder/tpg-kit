// The host's round, case by case: the Round page (its generator, timing, Fair Draw, generated and
// target cards, the Generate and Rig buttons) under the round bar, with the map beside it; Setup's roster;
// and the round's pieces the Submissions, Leaderboard and Communications pages show (the CSV import, the
// KML tracker note, the token editor, the formula editor, "score as", the eliminations and matchups
// cards), each on a bench. round.equivalence.test.tsx plays them against their recording, over the
// platform and the site of the frame's cases
// (site-cases.test-utils.ts), signed in as the mock's owner.
//
// As the frame's cases (frame.cases.test-utils.ts) do, a tab is a fresh module registry with the store
// started, and a case drives the page with DOM events only. After each step: every tab saved and caught
// up, the host database's records (a record that changed written whole), the requests the mock saw,
// where the router is, the title, the <body> (every element, attribute and text; each body kept once, in
// `bodies`), the form controls' values, what went to the clipboard, and any console warning or error.
// The map and the target card are the probes (round.probes.test-utils.tsx); the settings, the trackers
// sheet and the location identifier the stand-ins (round.site.test-utils.ts).
//
// Timers of a second or more wait for the case (the 1 Hz Fair Draw clock, "Copied!" and the roster's
// notes fading, the bar's 30 s clock, the backup's ticks and the bot's poll), so nothing changes under a
// step. Digit runs of 17 or more are written in groups of six (the privacy sweep
// flags such runs in a golden). The fixtures are synthetic (D24): the mock's cast, made-up contexts.

import { defaultContext } from '@tpg-kit/browser/host';
import { RECORDED_DRAW_TIME } from '@tpg-kit/client/mock';
import { bytesToHex, contractAnchorRound, QUICKNET, roundToTime } from '@tpg-kit/fairdraw';
import type { HostConfig } from '@tpg-kit/scoring';
import { serialise } from '../../../tooling/vitest/equiv.test-utils';
import { afterEvent, expand, fire, settleWith } from './frame.cases.test-utils';
import type { Bench, Mounted, RoundParts } from './round.mount.test-utils';
import { type SiteCase, type SiteSteps, playOnSite } from './site-cases.test-utils';
import type { HostStore } from './stores/store.cases.test-utils';

export { expand };

/** The Fair Draw contract module the pages use (@tpg-kit/fairdraw), for what a case pins of its own. */
export interface FairDrawModule {
  contractHash(contract: never): { hex: string };
  deriveContractSeed(contract: never, randomness: string | string[]): Uint8Array;
  runContract(contract: never, randomness: string | string[]): Promise<{ coord: { lat: number; lng: number } }[]>;
}

/** A tab: the store, the pages' parts, and the mount (from the tab's own registry); its Fair Draw contract module. */
export interface RoundModules {
  host: HostStore;
  parts: RoundParts;
  mount: (parts: RoundParts, url: string, opts?: { bench?: Bench }) => Mounted;
  fairdraw: FairDrawModule;
}

interface RoundSteps {
  t: SiteSteps<RoundModules>;
  page: Mounted;
  host: HostStore;
  /** The tab's modules. */
  tab: RoundModules;
  /** Do something, wait for the page to settle, and write down everything. */
  step(label: string, act?: () => unknown): Promise<void>;
}

export interface RoundCase {
  name: string;
  url: string;
  bench?: Bench;
  flags?: Record<string, boolean>;
  /** Store calls before the page is mounted (a made-up context). */
  before?: (host: HostStore, t: SiteSteps<RoundModules>, tab: RoundModules) => Promise<void>;
  /**
   * What only the host's own contract gives (a commitment made at its algorithm): each value written as its
   * name, in every line and body of the case, so the rest compares with the recording line for line.
   */
  own?: (tab: RoundModules) => Promise<[value: string, name: string][]>;
  run(s: RoundSteps): Promise<void>;
}

/** Each case's lines by its name, and under `bodies` every <body> once (a line `body = "#N"` names one). */
export type RoundGoldens = { bodies: string[] } & Record<string, string[]>;

// ── Finding things the way a person does ────────────────────────────────────

const words = (e: Element) => (e.textContent ?? '').replace(/\s+/g, ' ').trim();

function all(selector: string, text?: string, opts: { prefix?: boolean; within?: Element | null } = {}): HTMLElement[] {
  const root = opts.within ?? document.body;
  return [...root.querySelectorAll(selector)].filter(
    (e) => text === undefined || (opts.prefix ? words(e).startsWith(text) : words(e) === text),
  ) as HTMLElement[];
}
function find(selector: string, text: string, opts: { prefix?: boolean; within?: Element | null } = {}): HTMLElement {
  const found = all(selector, text, opts);
  if (found.length !== 1) throw new Error(`${found.length} ${selector} with the words ${JSON.stringify(text)}${opts.prefix ? '…' : ''}`);
  return found[0];
}
function one(selector: string, within: Element | null = null): HTMLElement {
  const found = [...(within ?? document.body).querySelectorAll(selector)];
  if (found.length !== 1) throw new Error(`${found.length} elements match ${selector}`);
  return found[0] as HTMLElement;
}
const button = (text: string, opts: { prefix?: boolean; within?: Element | null } = {}) => find('button', text, opts);
/** The first of several elements with this title (one per card). */
const firstTitled = (title: string) => {
  const found = all(`[title="${title}"]`);
  if (found.length === 0) throw new Error(`nothing titled ${JSON.stringify(title)}`);
  return found[0];
};
/** A card's header, by its title (a click on it folds or unfolds a collapsible card). */
const card = (title: string, prefix = false) => find('h3', title, { prefix });
/** The open dialog (the shared Modal). */
const dialog = () => one('[role="dialog"]');
/** The control inside the label whose words start with `text`. */
const field = (text: string, tag = 'input') => find('label', text, { prefix: true }).querySelector(tag) as HTMLInputElement;

const click = (e: HTMLElement) => {
  e.click();
  afterEvent();
};
function typeInto(e: HTMLElement, value: string): void {
  const input = e as HTMLInputElement;
  input.value = value;
  fire(input, new InputEvent('input', { bubbles: true }));
}
function choose(e: HTMLElement, value: string): void {
  const select = e as HTMLSelectElement;
  select.value = value;
  fire(select, new Event('change', { bubbles: true }));
}
function check(e: HTMLElement, on: boolean): void {
  const box = e as HTMLInputElement;
  box.checked = on;
  fire(box, new Event('change', { bubbles: true }));
}
const enter = (e: HTMLElement) => fire(e, new KeyboardEvent('keydown', { key: 'Enter', bubbles: true }));
const blur = (e: HTMLElement) => fire(e, new FocusEvent('blur', { bubbles: false }));

/** Every form control's state, in document order: what the attributes don't show. */
function controls(): string[] {
  return [...document.body.querySelectorAll('input, select, textarea')].map((e) => {
    const c = e as HTMLInputElement;
    const what = c.getAttribute('aria-label') ?? c.getAttribute('placeholder') ?? c.getAttribute('type') ?? c.tagName.toLowerCase();
    const state = c.type === 'checkbox' || c.type === 'radio' ? `checked ${c.checked}` : `value ${JSON.stringify(c.value)}`;
    return `${c.tagName.toLowerCase()} ${what}: ${state}`;
  });
}

/** Digit runs of 17 or more in groups of six (the privacy sweep flags them in a golden). */
const grouped = (s: string) => s.replace(/\d{17,}/g, (m) => (m.match(/\d{1,6}/g) as string[]).join(' '));

// ── Playing a case ──────────────────────────────────────────────────────────

/** What Solid's dev build says because each tab is a fresh registry (frame.cases.test-utils.ts' TEST_NOISE). */
const TEST_NOISE = ['You appear to have multiple instances of Solid', 'computations created outside a `createRoot` or `render`'];

/** Play every case (or these); `load` makes a tab (vi.resetModules, connectSite, the modules and parts). */
export async function playRound(load: () => Promise<RoundModules>, cases: RoundCase[] = roundCases()): Promise<RoundGoldens> {
  const bodies: string[] = [];
  const index = new Map<string, number>();
  const out = { bodies } as RoundGoldens;
  for (const c of cases) out[c.name] = (await playOne(c, load, bodies, index)).map(grouped);
  return out;
}

/** `text` with each of the host's own values written as its name. */
const named = (text: string, own: [string, string][]) => own.reduce((out, [value, name]) => (value ? out.split(value).join(name) : out), text);

/** Each case's own BroadcastChannel names: a store a case before this one left open hears none of this one's saves (their ids are the same counters). */
let played = 0;

async function playOne(c: RoundCase, load: () => Promise<RoundModules>, bodies: string[], index: Map<string, number>): Promise<string[]> {
  const Channel = globalThis.BroadcastChannel;
  const tag = `#round-case-${++played}`;
  globalThis.BroadcastChannel = class extends Channel {
    constructor(name: string) {
      super(name + tag);
    }
  } as typeof BroadcastChannel;
  const caught: string[] = [];
  const clipboard: string[] = [];
  const { warn, error } = console;
  const confirm = window.confirm;
  const scrollTo = window.scrollTo;
  const nav = navigator as unknown as Record<string, unknown>;
  const hadClipboard = Object.getOwnPropertyDescriptor(nav, 'clipboard');
  Object.defineProperty(nav, 'clipboard', { configurable: true, value: { writeText: async (text: string) => void clipboard.push(text) } });
  window.scrollTo = () => {};
  window.confirm = () => true;
  console.warn = (...a: unknown[]) => caught.push(`console.warn ${a.map((x) => (x instanceof Error ? `${x.name}: ${x.message}` : String(x))).join(' ')}`);
  console.error = (...a: unknown[]) => caught.push(`console.error ${a.map((x) => (x instanceof Error ? `${x.name}: ${x.message}` : String(x))).join(' ')}`);
  document.body.innerHTML = '';
  // A modal before this case left the body's style (overflow) behind: each case starts on a bare body.
  document.body.removeAttribute('style');
  document.title = '';
  const site: SiteCase<RoundModules> = {
    name: c.name,
    as: 'owner',
    flags: c.flags,
    holdFrom: 1_000,
    run: async (t) => {
      const tab = await t.tab('a');
      await c.before?.(tab.host, t, tab);
      ownOf = c.own ? () => c.own!(tab) : null;
      const page = tab.mount(tab.parts, c.url, { bench: c.bench });
      settleWith(page.flush);
      const s: RoundSteps = {
        t,
        page,
        host: tab.host,
        tab,
        step: async (label, act) => {
          await act?.();
          await t.step(label);
          t.out('where', page.where());
          t.out('title', document.title);
          const dom = named(grouped(serialise(document.body)), ownOf ? await ownOf() : []);
          let n = index.get(dom);
          if (n === undefined) {
            n = bodies.push(dom) - 1;
            index.set(dom, n);
          }
          t.out('body', `#${n}`);
          t.out('controls', controls());
          if (clipboard.length) t.out('clipboard', clipboard.splice(0));
          for (const line of caught.splice(0)) if (!TEST_NOISE.some((x) => line.includes(x))) t.out('said', line);
        },
      };
      try {
        await s.step('open');
        await c.run(s);
      } catch (e) {
        // A step that can't find what it acts on ends the case, said in its lines (the goldens hold none).
        t.out('the case stopped', e instanceof Error ? e.message : String(e));
        t.out('text', (document.body.textContent ?? '').replace(/s+/g, ' ').slice(0, 4000));
      } finally {
        page.dispose();
      }
      await s.step('closed');
    },
  };
  let ownOf: (() => Promise<[string, string][]>) | null = null;
  try {
    const lines = await playOnSite(site, load, () => []);
    const own = ownOf ? await (ownOf as () => Promise<[string, string][]>)() : [];
    return lines.map((line) => named(line, own));
  } finally {
    globalThis.BroadcastChannel = Channel;
    console.warn = warn;
    console.error = error;
    window.confirm = confirm;
    window.scrollTo = scrollTo;
    if (hadClipboard) Object.defineProperty(nav, 'clipboard', hadClipboard);
    else delete nav.clipboard;
    document.body.innerHTML = '';
  }
}

// ── Fixtures ────────────────────────────────────────────────────────────────

/** A post from the thread: one coordinate, already looked at unless `waiting`. */
const msg = (id: string, player: string, lat: number, lng: number, waiting = false) => ({
  id,
  fingerprint: `fp-${id}`,
  username: player,
  timestamp: '2025-12-31T18:00:00Z',
  body: `${lat}, ${lng}`,
  imageUrls: [],
  hasImageIndicator: true,
  entries: [{ player, playerId: '', coord: { lat, lng }, rawCoord: `${lat}, ${lng}` }],
  excluded: false,
  reviewed: !waiting,
  source: 'thread',
});

/** A formula that reads the land check: distance points, and 1000 for a submission on land. */
const LAND_FORMULA = {
  terms: [
    { id: 'dist', kind: 'distance', enabled: true, maxPoints: 5000, zeroKm: 20000 },
    { id: 'land', kind: 'custom', enabled: true, expr: 'isLand * 1000' },
  ],
};

/**
 * A made-up competition: a new context's defaults, one point a round anywhere in the world, the land
 * formula, and `change` on top. Made during the case, so its ids are the case's.
 */
export function context(name: string, change: Partial<HostConfig> & Record<string, unknown> = {}): HostConfig {
  const base = defaultContext(name);
  const generation = { ...base.generation, area: 'world', targetCount: 1 } as HostConfig['generation'];
  return {
    ...base,
    generation,
    generators: base.generators?.map((g) => ({ ...g, settings: JSON.parse(JSON.stringify(generation)) })),
    scoring: { ...base.scoring, formula: LAND_FORMULA } as HostConfig['scoring'],
    ...change,
  } as HostConfig;
}

/** Create the context and let the tab open it. */
export const open = (make: () => HostConfig) => async (host: HostStore, t: SiteSteps<RoundModules>) => {
  await t.call('createContextFromConfig', () => host.createContextFromConfig(make()).name);
  await host.flushHost();
  await t.step('the context');
};

/** A submission at sea and one on land (the cases' coastline is the equator), both looked at. */
const SEA_AND_LAND = [msg('sea', 'player-a', -10, 20), msg('land', 'player-b', 10, 20)];

/**
 * A context whose round was drawn with Fair Draw: committed, then drawn, its targets on screen. The
 * commitment is a fixed one (its fingerprint and algorithm made up): a contract the host builds pins the
 * generation algorithm v5 (the fix to the Natural Earth order), the recording's v4, so no fingerprint
 * could match both. Both show it as committed with settings changed since.
 */
const drawn = async (host: HostStore, t: SiteSteps<RoundModules>) => {
  await open(() => context('Fair Cup', { targets: [{ input: '41.9, 12.5', lineEndInput: '' }] }))(host, t);
  host.setFairDraw({ enabled: true, drawTimeUtc: '2025-12-31T18:00', seed: 'Fair Cup — Round 1' });
  await host.flushHost();
  const contract = host.buildFairDrawContract();
  host.setFairDraw({
    committed: {
      code: 'draw-a',
      specHash: 'ef'.repeat(32),
      url: 'https://mock.invalid/verify?c=draw-a',
      roundNumber: contractAnchorRound(contract),
      roundCount: contract.target.roundCount,
      drawTimeUtc: contract.target.drawTimeUtc,
      algo: 'tpg-gen.v4',
    },
    result: {
      round: contractAnchorRound(contract),
      roundCount: contract.target.roundCount,
      beaconRandomness: 'ab'.repeat(32),
      derivedSeed: 'cd'.repeat(32),
      matchingRelays: ['https://relay-a.invalid', 'https://relay-b.invalid'],
      generatedAt: Date.now(),
    },
  });
  host.applyGeneratedTargets([{ coord: { lat: 41.9, lng: 12.5 } }] as never);
  await host.flushHost();
  await t.step('a round drawn with Fair Draw');
};

// ── Fair Draw drawn at its time ──
// The mock's drand relays serve one round, the one RECORDED_DRAW_TIME resolves to; the page asks them
// through the site's fetch (siteFetch(), mocked to the mock's network). The draw time is after the cases' clock starts, so
// the page counts down until a step moves the clock on and runs the page's 1 Hz clock.

/** The draw time, as the card's field writes it (the cases' time zone is UTC). */
const DRAW_TIME = RECORDED_DRAW_TIME.slice(0, 16);
/** A spot so small (a few hundredths of a metre) that every draw in it lands on one coordinate to six decimals. */
const SPOT = JSON.stringify({
  type: 'FeatureCollection',
  features: [
    {
      type: 'Feature',
      properties: { name: 'a spot' },
      geometry: {
        type: 'Polygon',
        coordinates: [
          [
            [12.5000001, 41.9000001],
            [12.5000004, 41.9000001],
            [12.5000004, 41.9000004],
            [12.5000001, 41.9000004],
            [12.5000001, 41.9000001],
          ],
        ],
      },
    },
  ],
});

/** `base` drawing from `generation` (its generators too). */
function generatingFrom(base: HostConfig, generation: Partial<HostConfig['generation']>): HostConfig {
  const g = { ...base.generation, ...generation } as HostConfig['generation'];
  return { ...base, generation: g, generators: base.generators?.map((x) => ({ ...x, settings: JSON.parse(JSON.stringify(g)) })) } as HostConfig;
}

/**
 * The round's Fair Draw on, at the draw time, committed to its contract: at the host's own algorithm, or
 * at `algo`. The commitment is the one the store keeps, its fingerprint the host's own contractHash.
 */
export const committedAt =
  (name: string, generation: Partial<HostConfig['generation']>, algo?: string) => async (host: HostStore, t: SiteSteps<RoundModules>, tab: RoundModules) => {
    await open(() => generatingFrom(context(name), generation))(host, t);
    host.setFairDraw({ enabled: true, drawTimeUtc: DRAW_TIME, seed: `${name} — Round 1` });
    await host.flushHost();
    const built = host.buildFairDrawContract();
    const contract = algo ? { ...built, algo } : built;
    host.setFairDraw({
      committed: {
        code: 'draw-b',
        specHash: tab.fairdraw.contractHash(contract as never).hex,
        url: 'https://mock.invalid/verify?c=draw-b',
        roundNumber: contractAnchorRound(contract),
        roundCount: contract.target.roundCount,
        drawTimeUtc: contract.target.drawTimeUtc,
        algo: contract.algo,
      },
    });
    await host.flushHost();
    await t.step('committed');
  };

/** The draw time comes: the clock moved past it, the page's 1 Hz clock run, and the draw waited for. */
async function drawTimeComes(t: SiteSteps<RoundModules>, host: HostStore): Promise<void> {
  const committed = host.fairDrawState().committed;
  if (!committed) throw new Error('nothing committed');
  t.advance(roundToTime(committed.roundNumber, QUICKNET) * 1000 - Date.now() + 5_000);
  for (const timer of t.timers.filter((x) => x.kind === 'interval' && x.ms === 1000)) timer.run();
  for (let i = 0; i < 300 && !host.fairDrawState().result; i++) await new Promise((r) => setTimeout(r, 10));
}

/** The host's own values (its contractHash of the committed contract, its algorithm, the seed its contract derives): each by its name. */
async function ownValues(tab: RoundModules): Promise<[string, string][]> {
  const host = tab.host;
  const contract = host.buildFairDrawContract();
  const out: [string, string][] = [
    [tab.fairdraw.contractHash(contract as never).hex, '<this side’s fingerprint>'],
    [contract.algo, '<this side’s algorithm>'],
  ];
  const result = host.fairDrawState().result;
  if (result) out.push([bytesToHex(tab.fairdraw.deriveContractSeed(contract as never, [result.beaconRandomness])), '<this side’s derived seed>']);
  return out;
}

// ── The cases ───────────────────────────────────────────────────────────────

export const LAND_CASE = 'a round: generated, locked (the land check), unlocked, locked again, and the next round';
export const BAR_ANNOUNCE_CASE = 'the round bar: targets and no posts, so announce (Communications)';
export const BAR_PASTE_CASE = 'the round bar: the round timing, an end that has passed, so paste (Submissions)';
export const BAR_REVIEW_CASE = 'the round bar: posts waiting, so review (Submissions)';
export const BAR_MENU_CASE = "the round bar's menu: lock-ready, a round ahead, delete asked, make it current, discard";
export const FAIR_OFF_CASE = 'Fair Draw with the flag off: a context that has a draw keeps it, and the round generates by hand';
export const FAIR_ON_CASE = 'Fair Draw with the flag on: the draw is shown, the round stays as drawn, the switch off and on';
export const ROSTER_CASE = 'the roster: add, paste a list, a team, pings, lock, rebuild and clear';
export const FAIR_OWN_CASE = "Fair Draw with the flag on: committed at this side's own algorithm, drawn at its time";
export const FAIR_V4_CASE = 'Fair Draw with the flag on: a commitment the old site made (v4), drawn at its time';
export const SWITCH_CASE = 'Generate, and another competition opened before the targets land: they are dropped';
export const LAND_DRAW_CASE = "a round generated over land (the cases' made-up countries)";
export const LOCK_AHEAD_CASE = 'a round locked with the next one set up ahead';

export function roundCases(): RoundCase[] {
  return [
    {
      name: LAND_CASE,
      url: '/host/round',
      // Generated links open Proximity (the shell's toolLinkOptions: the analysisLinks flag): the map link says which.
      flags: { analysisLinks: true },
      before: open(() =>
        context('Land Cup', { threadMessages: SEA_AND_LAND as never, format: { mode: 'gauntlet', eliminateMode: 'count', eliminateCount: 1 } }),
      ),
      run: async ({ step }) => {
        await step('generate', () => click(button('Generate 1 point')));
        await step('copy the first target', () => click(firstTitled('Copy coordinates')));
        await step('lock the results', () => click(button('Lock results')));
        await step('unlock: asked first', () => click(button('Unlock')));
        await step('unlock it', () => click(button('Unlock', { within: dialog() })));
        await step('lock again', () => click(button('Lock results')));
        await step('start round 2', () => click(button('Start round 2')));
        await step('two per round', () => typeInto(field('Count'), '2'));
        await step('generate round 2', () => click(button('Generate 2 points')));
        await step('re-roll the second', () => click(all('[title="Re-roll this target"]')[1]));
        await step('back to round 1', () => click(one('[aria-label="Previous round"]')));
        await step('back to round 2', () => click(button('Back to round 2')));
        await step('the Rig (dev only)', () => click(button('Rig')));
        await step('close the Rig', () => click(one('[aria-label="Close"], [role="dialog"] button', dialog())));
      },
    },
    // The round bar's pointers go to another page (Communications, Submissions), so each ends its case;
    // the states the bar walks through are cases of their own.
    {
      name: BAR_ANNOUNCE_CASE,
      url: '/host/round',
      before: open(() => context('Bar Cup', { targets: [{ input: '41.9, 12.5', lineEndInput: '' }] })),
      run: async ({ step }) => {
        await step('announce', () => click(button('Announce')));
      },
    },
    {
      name: BAR_PASTE_CASE,
      url: '/host/round',
      before: open(() => context('Bar Cup', { targets: [{ input: '41.9, 12.5', lineEndInput: '' }] })),
      run: async ({ step }) => {
        await step('open the timing card', () => click(card('Round timing')));
        await step('it starts the day before', () => typeInto(field('Starts / draws'), '2025-12-30T18:00'));
        await step('it ended yesterday', () => typeInto(field('Ends'), '2025-12-31T12:00'));
        await step('paste', () => click(button('Paste submissions')));
      },
    },
    {
      name: BAR_REVIEW_CASE,
      url: '/host/round',
      before: open(() =>
        context('Bar Cup', {
          targets: [{ input: '41.9, 12.5', lineEndInput: '' }],
          threadMessages: [msg('p1', 'player-a', 40, 10, true), msg('p2', 'player-b', 45, 15, true)] as never,
        }),
      ),
      run: async ({ step }) => {
        await step('review them', () => click(button('Review · 2')));
      },
    },
    {
      name: BAR_MENU_CASE,
      url: '/host/round',
      before: open(() => context('Bar Cup', { targets: [{ input: '41.9, 12.5', lineEndInput: '' }], threadMessages: SEA_AND_LAND as never })),
      run: async ({ step }) => {
        const menu = () => click(one('[aria-label="More round options"]'));
        await step('the menu', menu);
        await step('close it', () => click(one('div.fixed.inset-0.z-30')));
        await step('a round ahead', () => {
          menu();
          click(button('Set up a round ahead', { prefix: true }));
        });
        await step('its menu', menu);
        await step('delete it: asked first', () => click(button('Delete round 2')));
        await step('cancel', () => click(button('Cancel', { within: dialog() })));
        await step('back to round 1', () => click(button('Back to round 1')));
        await step('the next round, set up ahead', () => click(one('[aria-label="Next round"]')));
        await step('targets for it', () => {
          typeInto(one('input[data-probe="target-input"]'), '45, 45');
          click(button('target: type #1'));
        });
        await step('make it the current round', () => click(button('Make this the current round')));
        await step('the previous round', () => click(one('[aria-label="Previous round"]')));
        await step('back to the current one', () => click(button('Back to round 2')));
        await step('discard it: asked first', () => {
          menu();
          click(button('Discard round 2', { prefix: true }));
        });
        await step('discard it', () => click(button('Discard it', { within: dialog() })));
      },
    },
    {
      name: FAIR_OFF_CASE,
      url: '/host/round',
      before: drawn,
      run: async ({ step }) => {
        await step('generate by hand', () => click(button('Generate 1 point')));
        await step('re-roll it', () => click(firstTitled('Re-roll this target')));
      },
    },
    {
      name: FAIR_ON_CASE,
      url: '/host/round',
      flags: { fairDraw: true },
      before: drawn,
      run: async ({ step }) => {
        await step('open the Fair Draw card', () => click(card('Fair Draw')));
        await step('switch it off', () => click(one('[role="switch"]')));
        await step('switch it on again', () => click(one('[role="switch"]')));
      },
    },
    // A commitment at the host's own algorithm draws as committed, the round's targets its own
    // runContract's (the spot makes them one coordinate whatever the seed, so the rest compares line for
    // line; the fingerprint, algorithm and derived seed are the host's own, by name).
    {
      name: FAIR_OWN_CASE,
      url: '/host/round',
      flags: { fairDraw: true },
      before: committedAt('Draw Cup', { area: 'custom', customGeoJson: SPOT, customGeoJsonName: 'a spot', targetCount: 1 }),
      own: ownValues,
      run: async ({ step, t, host, tab }) => {
        await step('open the Fair Draw card', () => click(card('Fair Draw')));
        await step('the draw time comes: it draws', () => drawTimeComes(t, host));
        const result = host.fairDrawState().result;
        const mine = result ? await tab.fairdraw.runContract(host.buildFairDrawContract() as never, [result.beaconRandomness]) : [];
        const drawn = JSON.stringify(host.roundTargets().map((x) => x.coord));
        t.out("the round's targets are this side's own runContract's", mine.length > 0 && drawn === JSON.stringify(mine.map((x) => x.coord)));
        await step('its targets');
      },
    },
    // A v4 commitment, an older algorithm: the host draws it as committed (its drift check and draw build
    // the commitment's algorithm), so it draws the recording's targets over the world.
    {
      name: FAIR_V4_CASE,
      url: '/host/round',
      flags: { fairDraw: true },
      before: committedAt('Old Draw Cup', {}, 'tpg-gen.v4'),
      run: async ({ step, t, host }) => {
        await step('open the Fair Draw card', () => click(card('Fair Draw')));
        await step('the draw time comes: it draws', () => drawTimeComes(t, host));
      },
    },
    // A draw belongs to the competition it was started from.
    {
      name: SWITCH_CASE,
      url: '/host/round',
      before: async (host, t) => {
        await open(() => context('Other Cup'))(host, t);
        await open(() => context('Switch Cup'))(host, t);
      },
      run: async ({ step, host }) => {
        const idOf = (name: string) => host.contexts().find((c) => c.name === name)?.id ?? '';
        await step('generate, and open the other competition at once', () => {
          click(button('Generate 1 point'));
          host.switchContext(idOf('Other Cup'));
        });
        await step('back to Switch Cup', () => host.switchContext(idOf('Switch Cup')));
      },
    },
    // A draw over land, the countries the cases' made-up three (round.osm.test-utils.ts stands in for the
    // OpenStreetMap sampling).
    {
      name: LAND_DRAW_CASE,
      url: '/host/round',
      before: open(() => generatingFrom(context('Land Draw Cup'), { area: 'land', targetCount: 2 })),
      run: async ({ step }) => {
        await step('generate', () => click(button('Generate 2 points')));
      },
    },
    // The lock stamps the round it locks, not the one set up after it.
    {
      name: LOCK_AHEAD_CASE,
      url: '/host/round',
      before: open(() => context('Ahead Cup', { targets: [{ input: '41.9, 12.5', lineEndInput: '' }], threadMessages: SEA_AND_LAND as never })),
      run: async ({ step }) => {
        await step('a round ahead', () => {
          click(one('[aria-label="More round options"]'));
          click(button('Set up a round ahead', { prefix: true }));
        });
        await step('back to round 1', () => click(button('Back to round 1')));
        await step('lock the results', () => click(button('Lock results')));
      },
    },
    {
      name: ROSTER_CASE,
      url: '/host/setup',
      before: open(() => context('Roster Cup', { threadMessages: [...SEA_AND_LAND, msg('late', 'player-e', 30, 30)] as never })),
      run: async ({ step }) => {
        const add = () => one('input[placeholder^="Add a player by name"]');
        await step('two players by name', () => {
          typeInto(add(), 'kestrel, osprey');
          enter(add());
        });
        await step('paste a list', () => click(button('Paste list')));
        await step('the list', () => typeInto(one('textarea[placeholder^="Alice"]'), 'harrier, @harrier\nplover\tplover-handle\n\nwhinchat'));
        await step('add them', () => click(button('Add players')));
        await step('pick two for a team', () => {
          click(all('[title="Select to group into a team"]')[0]);
          click(all('[title="Select to group into a team"]')[0]);
        });
        await step('make a team', () => click(button('Make a team')));
        await step('name the team', () => {
          // The name shows as text until it's clicked, and is then a field whose placeholder is the members'
          // names. (Until jsdom 31 this step wrote into `input[placeholder*=" + "]`, which the old selector
          // engine matched to the "+ add a member…" field: it added a member called Team One.)
          click(one('button[aria-label="Team name"]'));
          const name = one('input[aria-label="Team name"]');
          if (!(name as HTMLInputElement).placeholder.includes(' + ')) throw new Error("the team's name field doesn't show its members");
          typeInto(name, 'Team One');
          blur(name);
        });
        await step('one player opts out of pings', () => click(all('[aria-label="Opt out of reminder pings"]')[0]));
        await step('everyone out, then in', () => {
          click(button('opt everyone out'));
          click(button('Opt everyone in'));
        });
        await step("don't allow new players", () =>
          check(find('label', "Don't allow new players", { prefix: true }).querySelector('input') as HTMLElement, true),
        );
        await step('remove a player', () => click(firstTitled('Remove from roster')));
        await step('players from the submissions', () => click(button('Create player list from submissions')));
        await step('clear all: no', () => {
          window.confirm = () => false;
          click(button('Clear all'));
        });
        await step('clear all: yes', () => {
          window.confirm = () => true;
          click(button('Clear all'));
        });
      },
    },
    {
      name: 'the CSV import: a sheet with one coordinate column, then one with latitude and longitude',
      url: '/host/submissions',
      bench: 'csv',
      run: async ({ step }) => {
        await step('paste a sheet', () => click(button('bench: paste a sheet')));
        await step('the note column is the player', () => choose(all('select', undefined, { within: dialog() })[2], 'player'));
        await step('back: the first column is the player', () => choose(all('select', undefined, { within: dialog() })[0], 'player'));
        await step('import', () => click(button('Import 2 submissions', { within: dialog() })));
        await step('a sheet with latitude and longitude', () => click(button('bench: paste a sheet with lat and lng')));
        await step('cancel', () => click(button('Cancel', { within: dialog() })));
      },
    },
    {
      name: 'the KML tracker note: the link, copied',
      url: '/host/leaderboard',
      bench: 'kml',
      run: async ({ step }) => {
        await step('copy the link', () => click(button('Copy', { within: dialog() })));
        await step('done', () => click(button('Done', { within: dialog() })));
      },
    },
    {
      name: 'the token editor: chips, an insert, a format, a template from outside',
      url: '/host/communications',
      bench: 'tokens',
      run: async ({ step }) => {
        const editor = () => one('div[contenteditable]');
        await step('focus it', () => fire(editor(), new FocusEvent('focus')));
        await step('pick the {name} chip', () => click(find('.token-chip', 'name', { prefix: true, within: editor() })));
        await step('format it', () => click(button('bench: format the chip')));
        await step('insert {rank}', () => click(button('bench: insert {rank}')));
        await step('type some text', () => {
          editor().append(document.createTextNode(' and more'));
          fire(editor(), new InputEvent('input', { bubbles: true }));
        });
        await step('leave it', () => blur(editor()));
        await step('a template from outside', () => click(button('bench: set the template')));
      },
    },
    {
      name: 'the formula editor: settings, terms, a saved formula, reset',
      url: '/host/leaderboard',
      bench: 'formula',
      before: open(() => context('Formula Cup')),
      run: async ({ step }) => {
        const modal = () => dialog();
        await step('measure the furthest', () => click(button('Furthest', { within: modal() })));
        await step('best post counts', () => click(button('Best', { within: modal() })));
        await step('dense ties', () => click(button('Dense', { within: modal() })));
        await step('a place term', () => click(button('+ Place', { within: modal() })));
        await step('a participation term', () => click(button('+ Participation', { within: modal() })));
        await step('participation is worth 50', () => typeInto(all('input[type="number"]', undefined, { within: modal() }).at(-1) as HTMLElement, '50'));
        await step('move it up', () => click(all('[title="Move up"]').at(-1) as HTMLElement));
        await step('switch the land term off', () => check(all('input[type="checkbox"]', undefined, { within: modal() })[1], false));
        await step('remove the place term', () => click(all('[title="Remove term"]').at(-2) as HTMLElement));
        await step('save it as…', () => click(button('Save current as…', { within: modal() })));
        await step('a name', () => typeInto(one('input[placeholder="Formula name"]'), 'Far and wide'));
        await step('save', () => click(button('Save', { within: modal() })));
        await step('reset to Main TPG', () => click(button('Reset to Main TPG', { within: modal() })));
        await step('start from the saved one', () => click(button('Far and wide', { within: modal() })));
        await step('delete the saved one', () => click(one('[title="Delete \\"Far and wide\\""]')));
        await step('done', () => click(button('Done', { within: modal() })));
      },
    },
    {
      name: 'score as: a spot, another submission, a note, removed',
      url: '/host/submissions',
      bench: 'scoreAs',
      run: async ({ step }) => {
        await step('open the editor', () =>
          click(firstTitled('Score this coordinate from somewhere else, or tie it with another submission — it stays where it is on every map')),
        );
        await step('a spot it cannot read', () => typeInto(one('input[placeholder^="Where to measure from"]'), 'not a place'));
        await step('a spot', () => typeInto(one('input[placeholder^="Where to measure from"]'), '41.6, 12.4'));
        await step('set it', () => click(button('Set')));
        await step('another submission', () => click(button('Another submission')));
        await step('tie it with the nearest', () => click(button('player-d', { prefix: true })));
        await step('a note', () => {
          const note = one('input[placeholder^="Note for the board"]');
          typeInto(note, 'same statue, per rule 4');
          blur(note);
        });
        await step('done', () => click(button('Done')));
        await step('edit it again', () => click(button('Edit')));
        await step('remove it', () => click(button('Remove')));
      },
    },
    {
      name: 'the round cards: eliminations in a gauntlet, after a lock',
      url: '/host/leaderboard',
      bench: 'cards',
      before: async (host, t) => {
        await open(() =>
          context('Gauntlet Cup', {
            targets: [{ input: '20, 20', lineEndInput: '' }],
            threadMessages: [msg('g1', 'kestrel', 21, 20), msg('g2', 'osprey', -15, 20), msg('g3', 'harrier', 25, 25)] as never,
            format: { mode: 'gauntlet', eliminateMode: 'count', eliminateCount: 1 },
          }),
        )(host, t);
        await t.call('importPlayersFromSubmissions', () => host.importPlayersFromSubmissions());
        await host.flushHost();
      },
      run: async ({ step, host, t }) => {
        await step('open the card', () => click(card('Eliminations', true)));
        await step('take one out by hand', () => choose(one('select'), (one('select') as HTMLSelectElement).options[1].value));
        await step('why', () => {
          const why = one('input[placeholder^="why?"]') as HTMLInputElement;
          why.value = 'broke a rule';
          fire(why, new Event('change', { bubbles: true }));
        });
        await step('put them back', () => click(firstTitled('Put them back in the running')));
        await step('take one out again', () => choose(one('select'), (one('select') as HTMLSelectElement).options[1].value));
        await t.call('lockRound', () => host.lockRound());
        await step('locked: the frozen result');
      },
    },
    {
      name: 'the round cards: the matchups of a tournament (pairing formats on)',
      url: '/host/leaderboard',
      bench: 'cards',
      flags: { pairingFormats: true },
      before: async (host, t) => {
        await open(() =>
          context('Bracket Cup', {
            targets: [{ input: '20, 20', lineEndInput: '' }],
            threadMessages: [msg('b1', 'kestrel', 21, 20), msg('b2', 'osprey', 22, 20), msg('b3', 'harrier', 25, 25), msg('b4', 'plover', 26, 25)] as never,
            format: { mode: 'tournament', bracket: 'single', seeding: 'random' },
          }),
        )(host, t);
        await t.call('importPlayersFromSubmissions', () => host.importPlayersFromSubmissions());
        await host.flushHost();
      },
      run: async ({ step, host, t }) => {
        await t.call('lockRound', () => host.lockRound());
        await step('round 1 locked');
        await t.call('startNextRound', () => host.startNextRound());
        await step('round 2: the matchups');
      },
    },
  ];
}
