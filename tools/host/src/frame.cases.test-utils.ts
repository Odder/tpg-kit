// The host's frame and setup pages, case by case: the sign-in gate, the onboarding, a new
// context through the wizard, the Setup page's cards (the pairingFormats flag off and on), the
// generator library and the context menu, and every /host/* page. frame.equivalence.test.tsx plays
// them against their recording, over
// the platform and the site of the store's site cases (site-cases.test-utils.ts: one fake-indexeddb,
// Map-backed storages, ids, randomness, the clock and the time zone pinned, the mock's fake Worker,
// signed in as one of its cast). Timers of five seconds or more wait for the case: the backup's soon
// tick and the bot's poll, which the frame starts, never run.
//
// A tab is a fresh module registry with the store started and the frame mounted in a router
// (frame.mount.test-utils.tsx): the gate around the page, and the context menu beside it when the case
// asks. A case drives it with DOM events only. After each step (every tab saved and caught up, as the
// store cases wait) it writes where the router is, the tab's title, the <body> (serialised as the ui
// packages' equivalence harness does: every element, every attribute, every text) and the form
// controls' values (a property, not an attribute), then the host database's records (the store's
// cases' lines: a record that changed written whole), the requests the mock saw, and any console
// warning or error. Bodies are kept once, in `bodies`, and named by number; every other key is a case's
// lines.
//
// The fixtures are synthetic (D24): the mock's cast and servers, made-up contexts and countries
// (frame.site.test-utils.ts).

import { CAST, MOCK_UNREADABLE_BACKUP, storeBackup } from '@tpg-kit/client/mock';
import { defaultContext } from '@tpg-kit/browser/host';
import { contextToYaml } from '@tpg-kit/scoring';
import { serialise } from '../../../tooling/vitest/equiv.test-utils';
import type { FrameParts, Mounted } from './frame.mount.test-utils';
import { type SiteCase, type SiteSteps, playOnSite } from './site-cases.test-utils';
import type { HostStore } from './stores/store.cases.test-utils';

/** A tab: the store, the pages' parts, and the mount (from the tab's own registry). */
export interface FrameModules {
  host: HostStore;
  parts: FrameParts;
  mount: (parts: FrameParts, url: string, opts?: { menu?: boolean; signedOut?: boolean; bench?: string }) => Mounted;
  /** The round bar's Review ask, from the tab's own registry (the submissions cases ask it as the bar does). */
  askForReview?: () => void;
}

/** What a case's steps get: the steps of the site cases, the mounted frame, the tab's store. */
interface FrameSteps {
  t: SiteSteps<FrameModules>;
  page: Mounted;
  host: HostStore;
  /** The tab's modules. */
  tab: FrameModules;
  /** Do something, wait for the page to settle, and write down everything. */
  step(label: string, act?: () => unknown): Promise<void>;
}

export interface FrameCase {
  name: string;
  url: string;
  flags?: Record<string, boolean>;
  menu?: boolean;
  signedOut?: boolean;
  /** Store calls before the frame is mounted (made-up contexts). */
  before?: (host: HostStore, t: SiteSteps<FrameModules>) => Promise<void>;
  /** Before the case's site is set up: stand-ins of its own (the page's browser APIs); what it returns undoes them. */
  prepare?: () => (() => void) | undefined;
  /** More lines after each step, after the form controls (a case's own recorders). */
  observe?: () => [label: string, value: unknown][];
  /** What the console says that isn't the pages' doing in these cases, besides TEST_NOISE (words it says). */
  quiet?: string[];
  /** Timers set for this long or longer wait for the case (default five seconds; the Communications cases hold the "Copied!" flash). */
  holdFrom?: number;
  /** A bench the mount shows in place of the page (the Communications cases' export format editor), by name. */
  bench?: string;
  run(s: FrameSteps): Promise<void>;
}

/** Each case's lines by its name, and under `bodies` every <body> once (a line `body = "#N"` names one). */
export type FrameGoldens = { bodies: string[] } & Record<string, string[]>;

// ── Finding things the way a person does (the submissions cases use them too) ─────────

export const words = (e: Element) => (e.textContent ?? '').replace(/\s+/g, ' ').trim();

export function find(selector: string, text: string, opts: { prefix?: boolean; within?: Element | null } = {}): HTMLElement {
  const root = opts.within ?? document.body;
  const all = [...root.querySelectorAll(selector)].filter((e) => (opts.prefix ? words(e).startsWith(text) : words(e) === text));
  if (all.length !== 1) throw new Error(`${all.length} ${selector} with the words ${JSON.stringify(text)}${opts.prefix ? '…' : ''}`);
  return all[0] as HTMLElement;
}
export function one(selector: string): HTMLElement {
  const all = [...document.body.querySelectorAll(selector)];
  if (all.length !== 1) throw new Error(`${all.length} elements match ${selector}`);
  return all[0] as HTMLElement;
}
export const button = (text: string, opts: { prefix?: boolean; within?: Element | null } = {}) => find('button', text, opts);
/** The control inside the label whose words start with `text`. */
const field = (text: string, tag = 'input') => find('label', text, { prefix: true }).querySelector(tag) as HTMLInputElement;
export const titled = (title: string) => one(`[title="${title}"]`);
/** A card's header, by its title (a click on it folds or unfolds a collapsible card). */
export const card = (title: string) => find('h3', title);
/** The whole card with this title: its header and its body. */
const cardOf = (title: string) => card(title).parentElement?.parentElement?.parentElement as HTMLElement;
/** The control beside the caption with these words (a caption and its control in one box). */
const beside = (caption: string, tag = 'input') => find('span', caption).parentElement?.querySelector(tag) as HTMLInputElement;

// A person's events are a browser task each, and Solid has flushed before the next one (it flushes in a
// microtask). The cases fire theirs in one go, so each is followed by the tab's own flush (the mount's:
// the cases module isn't in the tab's registry, and its Solid isn't the tab's).
let flushTab: () => void = () => {};
/** The flush that follows each event: the mounted page's, set as a case mounts. */
export function settleWith(flush: () => void): void {
  flushTab = flush;
}
/** After an event fired some other way (a click). */
export const afterEvent = (): void => flushTab();
/** Fire an event as a person's: the page handles it, then Solid flushes. */
export function fire(target: EventTarget, event: Event): void {
  target.dispatchEvent(event);
  flushTab();
}

export const click = (e: HTMLElement) => {
  e.click();
  afterEvent();
};
export function typeInto(e: HTMLElement, value: string): void {
  const input = e as HTMLInputElement;
  input.value = value;
  fire(input, new InputEvent('input', { bubbles: true }));
}
export function choose(e: HTMLElement, value: string): void {
  const select = e as HTMLSelectElement;
  select.value = value;
  fire(select, new Event('change', { bubbles: true }));
}
function pickFile(e: HTMLElement, name: string, text: string): void {
  const input = e as HTMLInputElement;
  // jsdom's File has no text(): what the page reads of one.
  const file = { name, type: 'text/yaml', size: text.length, text: async () => text };
  Object.defineProperty(input, 'files', { configurable: true, value: [file] });
  fire(input, new Event('change', { bubbles: true }));
}
const mousedown = (e: Element) => fire(e, new MouseEvent('mousedown', { bubbles: true }));

/** Every form control's state, in document order: what the attributes don't show. */
function controls(): string[] {
  return [...document.body.querySelectorAll('input, select, textarea')].map((e) => {
    const c = e as HTMLInputElement;
    const what = c.getAttribute('aria-label') ?? c.getAttribute('placeholder') ?? c.getAttribute('type') ?? c.tagName.toLowerCase();
    const state = c.type === 'checkbox' || c.type === 'radio' ? `checked ${c.checked}` : `value ${JSON.stringify(c.value)}`;
    return `${c.tagName.toLowerCase()} ${what}: ${state}`;
  });
}

// ── Playing a case ──────────────────────────────────────────────────────────

/**
 * What Solid's dev build says because each tab is a fresh registry: a second copy of
 * Solid loading, and the dev build's hot-refresh wrapper (the Solid plugin's, around the shell's
 * components) making its memo with the first registry's Solid, outside the tab's render. Neither is
 * the pages' doing; every other warning or error is written down.
 */
const TEST_NOISE = ['You appear to have multiple instances of Solid', 'computations created outside a `createRoot` or `render`'];

/**
 * Play every case; `load` makes a tab (vi.resetModules, connectSite, the modules and parts). The
 * cases are the frame's unless others are given (the submissions cases are played the same way).
 */
export async function playFrame(load: () => Promise<FrameModules>, cases: FrameCase[] = frameCases()): Promise<FrameGoldens> {
  const bodies: string[] = [];
  const index = new Map<string, number>();
  const out = { bodies } as FrameGoldens;
  for (const c of cases) out[c.name] = await playOne(c, load, bodies, index);
  return out;
}

async function playOne(c: FrameCase, load: () => Promise<FrameModules>, bodies: string[], index: Map<string, number>): Promise<string[]> {
  const caught: string[] = [];
  const { warn, error } = console;
  const confirm = window.confirm;
  const scrollTo = window.scrollTo;
  // jsdom has no scrolling; the router scrolls to the top on a navigation.
  window.scrollTo = () => {};
  console.warn = (...a: unknown[]) => caught.push(`console.warn ${a.map((x) => (x instanceof Error ? `${x.name}: ${x.message}` : String(x))).join(' ')}`);
  console.error = (...a: unknown[]) => caught.push(`console.error ${a.map((x) => (x instanceof Error ? `${x.name}: ${x.message}` : String(x))).join(' ')}`);
  document.body.innerHTML = '';
  document.title = '';
  const undo = c.prepare?.();
  const site: SiteCase<FrameModules> = {
    name: c.name,
    as: 'owner',
    flags: c.flags,
    holdFrom: c.holdFrom ?? 5_000,
    run: async (t) => {
      const tab = await t.tab('a');
      await c.before?.(tab.host, t);
      const page = tab.mount(tab.parts, c.url, { menu: c.menu, signedOut: c.signedOut, ...(c.bench ? { bench: c.bench } : {}) });
      settleWith(page.flush);
      const s: FrameSteps = {
        t,
        page,
        host: tab.host,
        tab,
        step: async (label, act) => {
          await act?.();
          await t.step(label);
          t.out('where', page.where());
          t.out('title', document.title);
          const dom = serialise(document.body);
          let n = index.get(dom);
          if (n === undefined) {
            n = bodies.push(dom) - 1;
            index.set(dom, n);
          }
          t.out('body', `#${n}`);
          t.out('controls', controls());
          for (const [label, value] of c.observe?.() ?? []) t.out(label, value);
          for (const line of caught.splice(0)) if (![...TEST_NOISE, ...(c.quiet ?? [])].some((n) => line.includes(n))) t.out('said', line);
        },
      };
      try {
        await s.step('open');
        await c.run(s);
      } finally {
        page.dispose();
      }
      await s.step('closed');
    },
  };
  try {
    return await playOnSite(site, load, () => []);
  } finally {
    undo?.();
    console.warn = warn;
    console.error = error;
    window.confirm = confirm;
    window.scrollTo = scrollTo;
    document.body.innerHTML = '';
  }
}

/** One case's lines with its bodies written out, for a readable comparison. */
export function expand(g: FrameGoldens, name: string): string[] {
  return (name === 'bodies' ? [] : (g[name] ?? [])).flatMap((line) => {
    const m = /^body = "#(\d+)"$/.exec(line);
    return m ? ['body =', ...g.bodies[Number(m[1])].split('\n')] : [line];
  });
}

// ── Fixtures ────────────────────────────────────────────────────────────────

/**
 * A made-up competition, exported as the Contexts page exports one (the onboarding's file import): a new
 * context's defaults with a name, a season and rules. Made during the step, so its ids are the case's.
 */
function yamlFixture(): string {
  return contextToYaml({ ...defaultContext('Cup from a file'), season: 3, rules: { mode: 'markdown', markdown: '# Rules\n\nOne submission per round.' } });
}

const create = (name: string) => async (host: HostStore, t: SiteSteps<FrameModules>) => {
  await t.call(`createContext(${JSON.stringify(name)})`, () => host.createContext(name));
};

// ── The cases ───────────────────────────────────────────────────────────────

export function frameCases(): FrameCase[] {
  return [
    {
      name: 'the gate: signed out, then signed in, then out again',
      url: '/host/setup',
      signedOut: true,
      run: async ({ step, page }) => {
        await step('signed in', () => page.signIn({ discord_id: CAST.owner.id, username: CAST.owner.username, global_name: CAST.owner.global_name ?? null }));
        await step('signed out', () => page.signIn(null));
      },
    },
    {
      name: "the onboarding: the cloud backups, folded again, then I'll explore on my own",
      url: '/host/round',
      run: async ({ step }) => {
        await step('restore', () => click(button('I already host one — restore it', { prefix: true })));
        await step('restore again (folds it)', () => click(button('I already host one — restore it', { prefix: true })));
        await step('explore on my own', () => click(button("I'll just explore on my own →")));
      },
    },
    {
      name: "the onboarding: restore from the cloud, a backup that can't be read",
      url: '/host/setup',
      // The mock world's own backup is a context: the one there is planted, no context.
      before: async (_host, t) => t.control.edit((state) => storeBackup(state, CAST.owner.id, MOCK_UNREADABLE_BACKUP)),
      run: async ({ step }) => {
        await step('restore', () => click(button('I already host one — restore it', { prefix: true })));
        await step("restore the one there (the mock world's, whose blob is no context)", () => click(button('Restore')));
      },
    },
    {
      name: 'the onboarding: import a context from a file',
      url: '/host/setup',
      run: async ({ step }) => {
        await step('a file that is not a context', () => pickFile(one('input[type="file"]'), 'notes.yaml', 'just: some notes\n'));
        await step('an exported context', () => pickFile(one('input[type="file"]'), 'cup.yaml', yamlFixture()));
      },
    },
    {
      name: 'a new context through the wizard, from the onboarding',
      url: '/host/round',
      run: async ({ step }) => {
        await step('set up my TPG', () => click(button('Set up my TPG', { prefix: true })));
        await step('no name yet: Next is off', () => click(button('Next →')));
        await step('the name', () => typeInto(one('input[placeholder="Euro TPG"]'), 'Synthetic Cup'));
        await step('next: the format', () => click(button('Next →')));
        await step('a gauntlet', () => click(button('Gauntlet', { prefix: true })));
        await step('next: the area', () => click(button('Next →')));
        await step('specific countries', () => click(button('Specific countries', { prefix: true })));
        await step('next: the scoring', () => click(button('Next →')));
        await step('distance only', () => click(button('Distance only', { prefix: true })));
        await step('back, then on again', async () => {
          click(button('← Back'));
          await Promise.resolve();
          click(button('Next →'));
        });
        await step('next: the rhythm', () => click(button('Next →')));
        await step('three days from 18:00', () => {
          typeInto(one('input[type="number"]'), '3');
          typeInto(one('input[type="time"]'), '18:00');
        });
        await step('next: the announcements', () => click(button('Next →')));
        await step('no reminder', () => click(button('Reminder', { prefix: true })));
        await step('next: the public board', () => click(button('Next →')));
        await step('not for now', () => click(button('Not for now', { prefix: true })));
        await step('next: the wrap-up', () => click(button('Next →')));
        await step('create and open Generators', () => click(button('Create & open Generators')));
      },
    },
    {
      name: 'the context menu: switch, close, and a blank context',
      url: '/host/setup',
      menu: true,
      before: async (host, t) => {
        await create('Cup A')(host, t);
        await create('Cup B')(host, t);
      },
      run: async ({ step }) => {
        await step('open the menu', () => click(titled('Switch context')));
        await step('pick Cup A', () => click(button('Cup A', { within: one('div.fixed.w-56') })));
        await step('open it again', () => click(titled('Switch context')));
        await step('a click outside closes it', () => mousedown(document.body));
        await step('open it, and new context…', () => {
          click(titled('Switch context'));
          click(button('+New context…'));
        });
        await step('a name, then a blank context', () => {
          typeInto(one('input[placeholder="Euro TPG"]'), 'Cup C');
          click(button('Skip the questions — start with a blank context'));
        });
      },
    },
    {
      name: 'setup: the cards, with the pairing formats off',
      url: '/host/setup',
      before: create('Cup A'),
      run: async ({ step }) => {
        await step('the name', () => typeInto(one('input[placeholder="Name this competition"]'), 'Cup A, renamed'));
        await step('season 2, from round 3', () => {
          typeInto(field('Season'), '2');
          typeInto(field('First round'), '3');
        });
        await step('the server', () => choose(field('Discord community', 'select'), 'guild-a'));
        await step('a thread link that is not Discord', () => typeInto(one('input[aria-label="Discord thread"]'), 'https://example.com/thread'));
        await step('a Discord thread', () => typeInto(one('input[aria-label="Discord thread"]'), 'https://discord.com/channels/1/2/3'));
        await step('rules, written', () => typeInto(one('textarea'), '# House rules\n\n- One submission per round'));
        await step('rules from a doc that is not a Google Doc', () => {
          click(button('Google Doc'));
          typeInto(one('input[placeholder="https://docs.google.com/document/d/…"]'), 'https://example.com/rules');
        });
        await step('open the competition card', () => click(card('Competition')));
        await step('a pairing format is not offered', () => click(button('Tournamentsoon')));
        await step('a gauntlet', () => click(button('Gauntlet')));
        await step('the worst 10%', () => {
          click(button('%'));
          typeInto(beside('Eliminate each round'), '10');
        });
        await step('on a rolling average over 4 rounds', () => {
          click(button('Rolling avg'));
          typeInto(field('Window (rounds)'), '4');
        });
        await step('round length 3 days, from 16:00', () => {
          choose(find('span', 'Rounds run for').parentElement?.querySelector('select') as HTMLElement, 'days');
          typeInto(find('span', 'Rounds run for').parentElement?.querySelector('input[type="number"]') as HTMLElement, '3');
          typeInto(one('input[type="time"]'), '16:00');
        });
        await step('clear the start time', () => click(titled('Clear the start time')));
        await step('fold the schedule', () => click(card('Round schedule')));
      },
    },
    {
      name: 'setup: the competition card, with the pairing formats on',
      url: '/host/setup',
      flags: { pairingFormats: true },
      before: create('Cup A'),
      run: async ({ step }) => {
        await step('open the competition card', () => click(card('Competition')));
        await step('a tournament', () => click(button('Tournament')));
        await step('swiss, over 5 rounds', () => {
          click(button('Swiss'));
          typeInto(field('Rounds'), '5');
        });
        await step('a group stage', () => click(button('Group stage')));
        await step('back to standard', () => click(button('Standard')));
      },
    },
    // Flags gate creating, not honouring: a context already playing a parked
    // format keeps it selectable with the flag off, until the host leaves it.
    {
      name: 'setup: a tournament the context already plays, with the pairing formats off',
      url: '/host/setup',
      before: create('Cup A'),
      run: async ({ step, host }) => {
        await step('the context plays a tournament (set through the store)', () => host.setCompetitionFormat({ mode: 'tournament' }));
        await step('open the competition card', () => click(card('Competition')));
        await step('swiss is not offered', () => click(button('Swisssoon')));
        await step('tournament again (no change)', () => click(button('Tournament')));
        await step('back to standard', () => click(button('Standard')));
        await step('tournament is not offered any more', () => click(button('Tournamentsoon')));
      },
    },
    {
      name: 'the generator library: add, rename, edit, select, duplicate and delete',
      url: '/host/generators',
      before: create('Cup A'),
      run: async ({ step }) => {
        await step('a new generator', () => click(titled('Add another generator — e.g. a themed area or different rules')));
        await step('rename it', () => click(button('Rename')));
        await step('a name', () => typeInto(cardOf('Generators').querySelector('input:not([type])') as HTMLElement, 'Coast run'));
        await step('save', () => click(button('Save')));
        await step('three per round', () => typeInto(beside('How many per round'), '3'));
        await step('countries', () => click(button('Countries')));
        await step('pick the first generator', () => {
          const picker = document.body.querySelector('select') as HTMLSelectElement;
          choose(picker, picker.options[0].value);
        });
        await step('duplicate it', () => click(button('Duplicate')));
        await step('delete it: no', () => {
          window.confirm = () => false;
          click(button('Delete'));
        });
        await step('delete it: yes', () => {
          window.confirm = () => true;
          click(button('Delete'));
        });
      },
    },
    {
      name: 'the generator in miles: typed in miles, kept in km',
      url: '/host/generators',
      before: create('Cup A'),
      run: async ({ step }) => {
        // The page's own copy of the settings: the modules are loaded afresh for every case.
        const { setSettings } = await import('@tpg-kit/shell/settings');
        const pick = (pickedUnit: 'km' | 'miles') => {
          setSettings({ pickedUnit });
          afterEvent();
        };
        await step('miles, in the settings', () => pick('miles'));
        await step('circles', () => click(button('Circles')));
        await step('a radius of 300 miles', () => typeInto(beside('Circle radius (mi)'), '300'));
        await step('the rules', () => click(card('Rules')));
        await step('100 miles apart', () => typeInto(beside('Min (mi)'), '100'));
        await step('and 1,000 at most', () => typeInto(beside('Max (0 = off)'), '1000'));
        await step('the same rules, in km', () => pick('km'));
      },
    },
    {
      name: 'every page of the frame',
      url: '/host/setup',
      before: create('Cup A'),
      run: async ({ step, page }) => {
        for (const path of [
          '/host/generators',
          '/host/round',
          '/host/communications',
          '/host/submissions',
          '/host/leaderboard',
          '/host/scoreboard',
          '/host/configurations',
        ])
          await step(path, () => page.go(path));
      },
    },
  ];
}
