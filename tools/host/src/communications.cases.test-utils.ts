// The host's Communications page, case by case: the messages a host keeps ready (samples until the
// round has targets, then real), copied for Discord or sent through the TPG bot (the botHook flag off and
// on), a new one from each template, deleted; the announcement editor (the name, a message in Discord's
// markdown with chips, the palette and the toolbar, the formats of a chip, the per-target, per-result
// lines, the round's end, reset and delete); the Discord preview of all of it; the flags the vocabulary
// reads ({verify}, offered only with fairDraw on but rendered whatever the flag says; the map link with
// analysisLinks on); and the export format editor (ExportFormatModal, which only the Leaderboard page
// opens: a bench, communications.mount.test-utils.tsx). communications.equivalence.test.tsx plays them
// against their recording, as the frame's cases are (frame.cases.test-utils.ts: the frame
// mounted in a router, signed in as the mock's owner, on the site cases' platform and mock site); every step
// writes what those do, then:
//
// - `clipboard`: what a step copied;
// - `confirm`: what a step asked with window.confirm (each case says what the host answers);
// - `bot`: the actions the mock's TPG bot took since the step before, by name, with what they were sent;
// - `off-site`: any request a step made with the global fetch (none: the site's client is the mock's).
//
// What the settings give: the land check and the distance unit (communications.site.test-utils.ts; a case may
// render in miles). The site's origin, which the links in a message start with (D60), is
// https://tpg.odder.dev here; communications.equivalence.test.tsx plays a case on another
// origin too. Timers of a second or more wait for the case ("Copied!" fading, the bot's poll, the backup's
// ticks). The clock is the site cases' (Date.now), `new Date()` included, and the default locale of dates,
// times and numbers is pinned (the Discord preview's "Today at", its timestamps), so a golden doesn't
// follow the machine it was recorded on.
//
// The round bar on this page and the Round and Submissions sidebars are the frame cases' placeholders, so
// these cases are about the Communications page and its editors. The fixtures are synthetic (D24): the
// mock's cast, its server and game, made-up names (north-fox, south-owl, …).

import { CAST } from '@tpg-kit/client/mock';
import { defaultContext } from '@tpg-kit/browser/host';
import type { HostConfig } from '@tpg-kit/scoring';
import { setCaseUnit } from './communications.site.test-utils';
import { button, click, type FrameCase, type FrameGoldens, type FrameModules, find, one, playFrame, typeInto } from './frame.cases.test-utils';
import { caseSite, type SiteSteps } from './site-cases.test-utils';
import type { HostStore } from './stores/store.cases.test-utils';
import { groupDigits } from './submissions.cases.test-utils';

// ── Playing them ────────────────────────────────────────────────────────────

/** Play every case (frame.cases.test-utils.ts' playFrame), each line and body with its long digit runs grouped in six (the mock's ids). */
export async function playCommunications(load: () => Promise<FrameModules>, cases: FrameCase[] = communicationsCases()): Promise<FrameGoldens> {
  const played = await playFrame(load, cases);
  return Object.fromEntries(Object.entries(played).map(([k, lines]) => [k, lines.map(groupDigits)])) as FrameGoldens;
}

// ── The page's browser APIs, for a case ─────────────────────────────────────

/** A locale the caller left out ([] or undefined: the machine's), pinned. */
const pinned = (fallback: string) => (locales?: Intl.LocalesArgument) =>
  locales === undefined || (Array.isArray(locales) && locales.length === 0) ? fallback : locales;

/**
 * The clock and the default locale, for a case: `new Date()` reads the site cases' clock (Date.now, which
 * they pin once the case starts), and the locale-sensitive calls the pages make without naming one use
 * en-GB for dates and times, en-US for numbers. What it returns undoes them.
 */
export function pinClockAndLocale(): () => void {
  const g = globalThis as { Date: DateConstructor };
  const RealDate = g.Date;
  class CaseDate extends RealDate {
    constructor(...args: unknown[]) {
      if (args.length === 0) super(CaseDate.now());
      else super(...(args as [string]));
    }
    // A date made before the case (or by the real constructor) is a date too.
    static [Symbol.hasInstance](x: unknown): boolean {
      return x instanceof RealDate;
    }
  }
  const date = pinned('en-GB');
  const number = pinned('en-US');
  const proto = RealDate.prototype;
  const { toLocaleString: dateToLocale, toLocaleDateString: dateToLocaleDate, toLocaleTimeString: dateToLocaleTime } = proto;
  const numberToLocale = Number.prototype.toLocaleString;
  const RelativeTimeFormat = Intl.RelativeTimeFormat;
  g.Date = CaseDate as unknown as DateConstructor;
  proto.toLocaleString = function (this: Date, locales?: Intl.LocalesArgument, options?: Intl.DateTimeFormatOptions) {
    return dateToLocale.call(this, date(locales), options);
  };
  proto.toLocaleDateString = function (this: Date, locales?: Intl.LocalesArgument, options?: Intl.DateTimeFormatOptions) {
    return dateToLocaleDate.call(this, date(locales), options);
  };
  proto.toLocaleTimeString = function (this: Date, locales?: Intl.LocalesArgument, options?: Intl.DateTimeFormatOptions) {
    return dateToLocaleTime.call(this, date(locales), options);
  };
  Number.prototype.toLocaleString = function (this: number, locales?: Intl.LocalesArgument, options?: Intl.NumberFormatOptions) {
    return numberToLocale.call(this, number(locales), options);
  };
  const intl = Intl as { RelativeTimeFormat: typeof Intl.RelativeTimeFormat };
  intl.RelativeTimeFormat = class extends RelativeTimeFormat {
    constructor(locales?: Intl.LocalesArgument, options?: Intl.RelativeTimeFormatOptions) {
      super(date(locales), options);
    }
  } as typeof Intl.RelativeTimeFormat;
  return () => {
    g.Date = RealDate;
    proto.toLocaleString = dateToLocale;
    proto.toLocaleDateString = dateToLocaleDate;
    proto.toLocaleTimeString = dateToLocaleTime;
    Number.prototype.toLocaleString = numberToLocale;
    intl.RelativeTimeFormat = RelativeTimeFormat;
  };
}

/**
 * A case's own stand-ins: the clock and the locale pinned, the clipboard, window.confirm (answering with
 * `answers` in turn, then yes) and the global fetch recorded, the case's unit; `observe` writes what each
 * recorded since the step before, and the bot's new actions.
 */
function recorders(opts: { answers?: boolean[]; unit?: 'miles' } = {}): Pick<FrameCase, 'prepare' | 'observe' | 'holdFrom'> {
  const copied: string[] = [];
  const asked: string[] = [];
  const offSite: string[] = [];
  let botSeen = 0;
  const take = (list: string[]) => list.splice(0);
  return {
    holdFrom: 1_000,
    prepare: () => {
      const g = globalThis as Record<string, unknown>;
      const nav = navigator as unknown as Record<string, unknown>;
      const fetch = g.fetch;
      const confirm = window.confirm;
      const hadClipboard = Object.getOwnPropertyDescriptor(nav, 'clipboard');
      const answers = [...(opts.answers ?? [])];
      const unpin = pinClockAndLocale();
      botSeen = 0;
      setCaseUnit(opts.unit);
      Object.defineProperty(nav, 'clipboard', {
        configurable: true,
        value: {
          writeText: async (text: string) => {
            copied.push(text);
          },
        },
      });
      window.confirm = (message?: string) => {
        const yes = answers.shift() ?? true;
        asked.push(`${message ?? ''} -> ${yes ? 'yes' : 'no'}`);
        return yes;
      };
      g.fetch = (input: unknown) => {
        offSite.push(String(input instanceof Request ? input.url : input));
        return Promise.reject(new TypeError('Failed to fetch'));
      };
      return () => {
        unpin();
        setCaseUnit(undefined);
        window.confirm = confirm;
        g.fetch = fetch;
        if (hadClipboard) Object.defineProperty(nav, 'clipboard', hadClipboard);
        else delete nav.clipboard;
      };
    },
    observe: () => {
      const out: [string, unknown][] = [];
      if (copied.length) out.push(['clipboard', take(copied)]);
      if (asked.length) out.push(['confirm', take(asked)]);
      if (offSite.length) out.push(['off-site', take(offSite)]);
      const bot = botActions().slice(botSeen);
      botSeen += bot.length;
      if (bot.length) out.push(['bot', bot]);
      return out;
    },
  };
}

/** The actions the mock's bot has taken, in order: each one's name and what it was sent. */
export function botActions(): string[] {
  const out: string[] = [];
  caseSite().control.edit((state) => {
    for (const { name, body } of state.bot.actions.values()) out.push(`${name} ${JSON.stringify(body)}`);
  });
  return out;
}

// ── Doing things the way a person does ──────────────────────────────────────

/** The open dialog (the shared Modal). */
export const dialog = () => one('[role="dialog"]');

/** The template fields (TokenInput's editable boxes) in the open dialog, in order. */
function editors(): HTMLElement[] {
  return [...dialog().querySelectorAll('div[contenteditable]:not([contenteditable="false"])')] as HTMLElement[];
}

/** A template field's whole box: its label, the field, its format panel and its own palette. */
const fieldOf = (editor: HTMLElement) => editor.closest('.space-y-1\\.5') as HTMLElement;

/** The chip for this token in the open dialog (or `within`). */
function chip(raw: string, within: Element = dialog()): HTMLElement {
  const all = [...within.querySelectorAll('.token-chip')].filter((c) => (c as HTMLElement).dataset.raw === raw);
  if (all.length !== 1) throw new Error(`${all.length} chips ${raw}`);
  return all[0] as HTMLElement;
}

/** The format panel of the selected chip, by the token's name ("Format results:"). */
const panel = (name: string) => find('span', `Format ${name}:`).parentElement as HTMLElement;
/** A choice in a chip's format panel. */
const option = (name: string, label: string) => button(label, { within: panel(name) });

/** A paste into a template field, as Ctrl+V there sends it. */
function pasteInto(field: HTMLElement, text: string): void {
  const e = new Event('paste', { bubbles: true, cancelable: true });
  Object.defineProperty(e, 'clipboardData', { value: { getData: (type: string) => (type === 'text/plain' ? text : ''), setData: () => {} } });
  field.dispatchEvent(e);
}

/** A template field emptied (select all, delete). */
function clearField(field: HTMLElement): void {
  field.textContent = '';
  field.dispatchEvent(new InputEvent('input', { bubbles: true }));
}

/** Focus moved into a template field (which field the shared palette inserts into). */
const focusField = (field: HTMLElement) => field.dispatchEvent(new FocusEvent('focus'));

/** Select these words in a template field. */
function selectWords(field: HTMLElement, text: string): void {
  const walker = document.createTreeWalker(field, NodeFilter.SHOW_TEXT);
  for (let node = walker.nextNode(); node; node = walker.nextNode()) {
    const at = node.textContent?.indexOf(text) ?? -1;
    if (at < 0) continue;
    const range = document.createRange();
    range.setStart(node, at);
    range.setEnd(node, at + text.length);
    const selection = window.getSelection() as Selection;
    selection.removeAllRanges();
    selection.addRange(range);
    return;
  }
  throw new Error(`no ${JSON.stringify(text)} in the field`);
}

/** A field changed and left (what a change event follows). */
export function change(e: HTMLElement, value: string): void {
  const input = e as HTMLInputElement;
  input.value = value;
  input.dispatchEvent(new Event('change', { bubbles: true }));
}

/** The page's "Copied!" fades: its 1.5 s timers, which wait for the case (holdFrom), run. */
export function fadeCopied(t: SiteSteps<FrameModules>): void {
  for (let i = t.timers.length - 1; i >= 0; i--) {
    const timer = t.timers[i];
    if (timer.kind === 'timeout' && timer.ms === 1_500) {
      t.timers.splice(i, 1);
      timer.run();
    }
  }
}

/** A key pressed in a field. */
const keyIn = (e: HTMLElement, key: string) => e.dispatchEvent(new KeyboardEvent('keydown', { key, bubbles: true }));

/** The one element with this title (any characters in it). */
function byTitle(title: string): HTMLElement {
  const all = [...document.body.querySelectorAll('[title]')].filter((e) => e.getAttribute('title') === title);
  if (all.length !== 1) throw new Error(`${all.length} elements titled ${JSON.stringify(title)}`);
  return all[0] as HTMLElement;
}

/** The number fields of a chip's format panel. */
const numbers = (name: string) => [...panel(name).querySelectorAll('input[type="number"]')] as HTMLElement[];

// ── Fixtures ────────────────────────────────────────────────────────────────

export const ROSTER = ['north-fox', 'south-owl', 'east-elk', 'west-ram'];

/** A post from the thread: one coordinate, already looked at. */
export const msg = (id: string, player: string, lat: number, lng: number) => ({
  id,
  fingerprint: `fp-${id}`,
  username: player,
  timestamp: '2025-12-31T18:00:00Z',
  body: `${lat}, ${lng}`,
  imageUrls: [],
  hasImageIndicator: true,
  entries: [{ player, playerId: '', coord: { lat, lng }, rawCoord: `${lat}, ${lng}` }],
  excluded: false,
  reviewed: true,
  source: 'thread',
});

export const ONE_TARGET = [{ input: '45, 10', lineEndInput: '' }];
const TWO_TARGETS = [...ONE_TARGET, { input: '46.5, 11.25', lineEndInput: '' }];
/** Three of the roster in, one at sea; west-ram yet to post. */
export const POSTS = [msg('p1', 'north-fox', 45.1, 10.1), msg('p2', 'south-owl', 44.8, 9.7), msg('p3', 'east-elk', -2, 12)] as never;

/** A made-up competition: a new context's defaults and the change. */
export function cup(name: string, change: Partial<HostConfig> & Record<string, unknown> = {}): HostConfig {
  return { ...defaultContext(name), ...change } as HostConfig;
}

/** The mock's game on its server, as a context linked to it holds it. */
export const GAME_LINK = {
  guildId: 'guild-a',
  gameId: 'game-1',
  seasonId: 'season-1',
  threadId: 'thread-1',
  guildName: 'Server A',
  gameTitle: 'Game 1',
  seasonNumber: 1,
};

/** Make the context and open it, then the roster (each on a team of their own), then `more`. */
export const withContext =
  (ctx: () => HostConfig, roster: string[] = [], more?: (host: HostStore) => void | Promise<void>) =>
  async (host: HostStore, t: SiteSteps<FrameModules>) => {
    await t.call('createContextFromConfig', () => host.createContextFromConfig(ctx()).name);
    await t.step('a context');
    // One at a time: a player joins the roster once the registry holds them.
    for (const name of roster) {
      host.addRosterPlayer(name);
      await host.flushHost();
    }
    await more?.(host);
    await host.flushHost();
    await t.step('its roster');
  };

/** One more message, made as the store makes one, with these words. */
function addMessage(host: HostStore, name: string, template: string): void {
  const made = host.addAnnouncement(host.blankAnnouncement(name));
  host.updateAnnouncement(made.id, { template });
}

/** Discord's markdown, every kind the preview draws, around the vocabulary's tokens. */
const MARKDOWN = [
  '# Round {round} is open',
  '## Where: {count} targets',
  '### How',
  '-# small print, {targets}',
  '> a quote with **bold** and *italic*',
  '`inline code` ~~struck~~ __under__ _lean_ shout',
  '[the map](https://example.invalid/map) <https://example.invalid/quiet> https://example.invalid/loud',
  'Ends {end:relative}, <t:1767312000:t> <t:1767312000:T> <t:1767312000:d> <t:1767312000:D> <t:1767312000:F> <t:1767312000:R> <t:1767312000>',
  '{maplink} {leaderboard}',
  '```js',
  'const where = "{count}";',
  '```',
  'after the block',
].join('\n');

/** A message too long for one Discord post: two of them. */
const LONG = ['{maplink}', ...Array.from({ length: 45 }, (_, i) => `${i + 1}. One photo and the coordinates, both in the same post, please.`)].join('\n');

// ── The cases ───────────────────────────────────────────────────────────────

export function communicationsCases(): FrameCase[] {
  const samples = recorders({ answers: [false, true] });
  const real = recorders();
  const markdown = recorders();
  const formats = recorders();
  const verifyOff = recorders();
  const verifyOn = recorders();
  const links = recorders({ unit: 'miles' });
  const hookOff = recorders();
  const onBot = recorders();
  const exportFormat = recorders({ unit: 'miles' });
  return [
    {
      name: 'communications: the messages as samples, raw and copied, the round end, a new one from each template, deleted',
      url: '/host/communications',
      before: withContext(
        () => cup('Comms Cup'),
        ROSTER,
        (host) => {
          const quiet = host.players().find((p) => p.nickname === 'west-ram' || p.username === 'west-ram');
          if (quiet) host.setPlayerPing(quiet.id, false);
        },
      ),
      ...samples,
      run: async ({ step }) => {
        await step('the raw text', () => click(button('Raw')));
        await step('the Discord view', () => click(button('Discord')));
        await step('the reminder: who is missing', () => click(button('Reminder')));
        await step('copy it', () => click(button('Copy for Discord')));
        await step('the round ends', () => typeInto(one('#comms-round-end'), '2026-01-03T18:00'));
        await step('the results', () => click(button('Results')));
        await step('the new menu', () => click(button('New')));
        await step('a submission reminder from it', () => click(button('Submission reminder', { prefix: true })));
        await step('a blank message from it: the editor opens', () => {
          click(button('New'));
          click(button('Blank message', { prefix: true }));
        });
        await step('done', () => click(button('Done')));
        await step('delete it: not sure', () => click(button('Delete')));
        await step('delete it', () => click(button('Delete')));
      },
    },
    {
      name: 'communications: a round with targets and posts, the real message copied, a long one in two, a past round',
      url: '/host/communications',
      before: withContext(
        () => cup('Real Cup', { targets: TWO_TARGETS, threadMessages: POSTS }),
        ROSTER,
        (host) => addMessage(host, 'Long', LONG),
      ),
      ...real,
      run: async ({ step, host, t }) => {
        await step('copy it', () => click(button('Copy for Discord')));
        await step('“Copied!” fades', () => fadeCopied(t));
        await step('the reminder: who is missing', () => click(button('Reminder')));
        await step('the long one', () => click(button('Long')));
        await step('copy the first', () => click(button('Copy 1/2')));
        await step('copy the second', () => click(button('Copy 2/2')));
        await step('it fades', () => fadeCopied(t));
        await step('the results', () => click(button('Results')));
        await step('the next round', () => host.startNextRound());
        await step('round 1 again: its targets and times', () => host.selectRound(host.rounds()[0].id));
        await step('its new round message', () => click(button('New round')));
      },
    },
    {
      name: 'the announcement editor: the name, a message in Discord’s markdown, the toolbar, a chip’s format, the round end, raw, reset, delete',
      url: '/host/communications',
      before: withContext(
        () => cup('Markdown Cup', { targets: ONE_TARGET, threadMessages: POSTS, published: { slug: 'markdown-cup', lastUpdated: 1_767_225_600_000 } }),
        ROSTER,
      ),
      ...markdown,
      run: async ({ step }) => {
        await step('edit the new round message', () => click(button('Edit template')));
        await step('rename it', () => typeInto(one('input[placeholder="e.g. New round, Winner shoutout…"]'), 'Kick-off'));
        await step('clear the message', () => clearField(editors()[0]));
        await step('Discord’s markdown, pasted', () => pasteInto(editors()[0], MARKDOWN));
        await step('a word in bold, with the toolbar', () => {
          selectWords(editors()[0], 'shout');
          click(button('B'));
        });
        await step('italics with nothing selected', () => {
          window.getSelection()?.removeAllRanges();
          click(button('I'));
        });
        await step('the end’s chip: its formats', () => click(chip('{end:relative}')));
        await step('as a date', () => click(option('end', 'date')));
        await step('the round ends', () => typeInto(dialog().querySelector('input[type="datetime-local"]') as HTMLElement, '2026-01-02T20:30'));
        await step('the raw text', () => click(button('Raw', { within: dialog() })));
        await step('an unknown variable', () => pasteInto(editors()[0], ' {nope}'));
        await step('reset to the stock message', () => click(button('Reset to stock message')));
        await step('delete it', () => click(button('Delete announcement')));
      },
    },
    {
      name: 'the announcement editor: the formats of {results}, {missing}, {missingCount} and {winner}, and the result and target lines',
      url: '/host/communications',
      before: withContext(() => cup('Format Cup', { targets: ONE_TARGET, threadMessages: POSTS }), ROSTER),
      ...formats,
      run: async ({ step }) => {
        await step('edit the results message', () => {
          click(button('Results'));
          click(button('Edit template'));
        });
        await step('its {results}: the formats and the result line', () => click(chip('{results:top:3}')));
        await step('places 2 to 5', () => click(option('results', 'Places A–B')));
        await step('places 2 to 3', () => change(numbers('results')[1], '3'));
        await step('within a distance', () => click(option('results', 'Within (≤ dist)')));
        await step('within 500', () => change(numbers('results')[0], '500'));
        await step('in metres', () => click(option('results', 'metres')));
        await step('the top 3 again', () => click(option('results', 'Top N')));
        await step('the top 4', () => change(numbers('results')[0], '4'));
        await step('as tags', () => click(option('results', 'tag (@mention)')));
        await step('as distances', () => click(option('results', 'distance')));
        await step('in miles', () => click(option('results', 'miles')));
        await step('each on a line again', () => click(option('results', 'each on a line')));
        await step('the result line: its points', () => click(button('Points', { within: fieldOf(editors()[1]) })));
        await step('the result line’s distance: in miles', () => {
          click(chip('{distance}', editors()[1]));
          click(option('distance', 'miles'));
        });
        await step('done', () => click(button('Done')));
        await step('edit the reminder', () => {
          click(button('Reminder'));
          click(button('Edit template'));
        });
        await step('its {missing}', () => click(chip('{missing}')));
        await step('only who played lately', () => click(option('missing', 'played one of the last N rounds')));
        await step('in the last 2 rounds', () => change(numbers('missing')[0], '2'));
        await step('as a list', () => click(option('missing', 'bullet list')));
        await step('the missing count, from the palette', () => click(button('missing count')));
        await step('{winner}, pasted, and its formats', () => {
          pasteInto(editors()[0], ' {winner}');
          click(chip('{winner}'));
        });
        await step('the winner’s distance', () => click(option('winner', 'distance')));
        await step('in miles', () => click(option('winner', 'miles')));
        await step('done again', () => click(button('Done')));
        await step('edit the new round message: its {targets} and the target line', () => {
          click(button('New round'));
          click(button('Edit template'));
          click(chip('{targets}'));
        });
        await step('the target line: its latitude', () => click(button('lat')));
        await step('and done', () => click(button('Done')));
      },
    },
    {
      name: 'fairDraw off: the verify link is not offered, but a message that has one still renders it',
      url: '/host/communications',
      before: withContext(
        () => cup('Draw Cup', { targets: ONE_TARGET }),
        [],
        (host) => {
          host.setFairDraw({
            enabled: true,
            drawTimeUtc: '2025-12-31T18:00',
            seed: 'Draw Cup — Round 1',
            committed: {
              code: 'draw-a',
              specHash: 'ef'.repeat(32),
              url: 'https://mock.invalid/verify?c=draw-a',
              roundNumber: 1,
              roundCount: 1,
              drawTimeUtc: '2025-12-31T18:00:00.000Z',
              algo: 'tpg-gen.v4',
            },
          } as never);
          addMessage(host, 'Proof', 'Check the draw: {verify}');
        },
      ),
      ...verifyOff,
      run: async ({ step }) => {
        await step('the proof message', () => click(button('Proof')));
        await step('edit it: the palette', () => click(button('Edit template')));
      },
    },
    {
      name: 'fairDraw on: the verify link is offered, and inserted',
      url: '/host/communications',
      flags: { fairDraw: true },
      before: withContext(
        () => cup('Draw Cup', { targets: ONE_TARGET }),
        [],
        (host) => addMessage(host, 'Proof', 'Check the draw:'),
      ),
      ...verifyOn,
      run: async ({ step }) => {
        await step('the proof message', () => click(button('Proof')));
        await step('edit it: the palette', () => click(button('Edit template')));
        await step('the verify link', () => click(button('verify link')));
      },
    },
    {
      name: 'analysisLinks on, in miles: the map link, the board’s link and the results, on the page and in the editor',
      url: '/host/communications',
      flags: { analysisLinks: true },
      before: withContext(
        () => cup('Link Cup', { targets: TWO_TARGETS, threadMessages: POSTS, published: { slug: 'link-cup', lastUpdated: 1_767_225_600_000 } }),
        ROSTER,
        (host) => addMessage(host, 'Links', 'Map: {maplink}\nBoard: {leaderboard}\n{results}\nWinner: {winner:distance}'),
      ),
      ...links,
      run: async ({ step }) => {
        await step('the links message', () => click(button('Links')));
        await step('edit it: its preview', () => click(button('Edit template')));
        await step('done', () => click(button('Done')));
      },
    },
    {
      name: 'botHook off: a context linked to a game on the bot copies its messages, as before',
      url: '/host/communications',
      before: withContext(
        () => cup('Linked Cup', { targets: ONE_TARGET }),
        ROSTER,
        (host) => host.setBotLink(GAME_LINK),
      ),
      ...hookOff,
      run: async ({ step }) => {
        await step('the reminder', () => click(button('Reminder')));
      },
    },
    {
      name: 'botHook on: the messages go through the bot: the start post fixed, a reminder sent, a message posted',
      url: '/host/communications',
      flags: { botHook: true },
      before: withContext(
        () => cup('Bot Cup', { targets: ONE_TARGET, submissionNameKind: 'username' }),
        ['player-b', 'north-fox', CAST.admin.id],
        (host) => host.setBotLink(GAME_LINK),
      ),
      ...onBot,
      run: async ({ step }) => {
        await step('fix the start post: the question', () => click(button('Edit the post on Discord')));
        await step('not now', () => click(button('Cancel')));
        await step('fix it', () => {
          click(button('Edit the post on Discord'));
          click(button('Edit the post'));
        });
        await step('the reminder', () => click(button('Reminder')));
        await step('send it as a reminder: the question', () => click(button('Send as a reminder')));
        await step('send it', () => click(button('Send it')));
        await step('the results: posted from the round bar', () => click(button('Results')));
        await step('a message of my own', () => {
          click(button('New'));
          click(button('Blank message', { prefix: true }));
          pasteInto(editors()[0], 'Thanks for playing, {missingCount} still to post.');
          click(button('Done'));
        });
        await step('post it: the question', () => click(button('Post this in the thread')));
        await step('post it', () => click(button('Post it')));
      },
    },
    {
      name: 'the export format editor: presets, a row from the palette, a chip’s formats, a header, saved, deleted, reset, the leaderboard’s rows',
      url: '/host/leaderboard',
      bench: 'export',
      before: withContext(() => cup('Export Cup', { targets: ONE_TARGET, threadMessages: POSTS }), ROSTER),
      ...exportFormat,
      run: async ({ step }) => {
        await step('the table view', () => click(button('Table')));
        await step('the CSV preset', () => click(button('CSV')));
        await step('the text view', () => click(button('Text')));
        await step('the row cleared, then built from the palette', () => {
          const row = editors()[1];
          focusField(row);
          clearField(row);
          for (const label of ['Rank', 'Tab', 'Name', 'Tab', 'Distance']) click(button(label));
        });
        await step('its distance in miles, to 2 dp', () => {
          click(chip('{distance}', editors()[1]));
          click(option('distance', 'miles'));
          click(option('distance', '2 dp'));
        });
        await step('a header', () => {
          const header = editors()[0];
          focusField(header);
          clearField(header);
          pasteInto(header, 'Place\tWho\tHow far ({unit})');
        });
        await step('save it as…', () => click(button('Save current as…')));
        await step('a name', () => typeInto(one('input[placeholder="Format name"]'), 'Mine'));
        await step('saved', () => keyIn(one('input[placeholder="Format name"]'), 'Enter'));
        await step('the TSV preset, then mine again', () => {
          click(button('Spreadsheet (TSV)'));
          click(button('Mine'));
        });
        await step('delete mine', () => click(byTitle('Delete "Mine"')));
        await step('reset to the default', () => click(button('Reset to default')));
        await step('the leaderboard’s rows', () => click(button("bench: the leaderboard's rows")));
        await step('done', () => click(button('Done')));
      },
    },
  ];
}
