// The host's Leaderboard, Standings and Contexts pages, case by case: a round's results and their
// exports, the board's pages, colour and 5K distance; the public board published from the Publish dialog,
// updated (the live board's button and the drift bar), listed on the Games page, renamed, finished and
// unpublished, and on a game on the TPG bot (the botHook flag on) its live round switched on and off; the
// standings and their exports (standard and gauntlet); the contexts duplicated, exported, imported, renamed,
// switched and deleted; the cloud backup card (Back up now, the list, a restore with its diff and an undo, a
// backup deleted). publishing.equivalence.test.tsx plays them against their recording, as the frame's
// cases are (frame.cases.test-utils.ts: the frame mounted
// in a router, signed in as the mock's owner, on the site cases' platform and mock site); every step writes
// what those do, then:
//
// - `clipboard`, `confirm`, `alert`: what a step copied, asked and said (each case says what the host answers);
// - `download`: each file a step downloaded: its name, type, length and sha256;
// - `bot`: the actions the mock's TPG bot took, by name, with what they were sent; `bot keys`: its keys
//   (ids, scopes, expiry, revoked; never a key itself);
// - `board <slug>`: what the mock's Worker stores for a board that changed (its meta, its snapshot, its live
//   round's setup, the key in it as its length): the snapshot as JSON, every field, so a field the recording
//   lacks shows. The one exception is the scoring engine a new board names (D48), which the recording
//   lacks: it's taken off here, and `engines` keeps what each snapshot named, which
//   publishing.equivalence.test.tsx checks is this engine;
//   and the same for the engine each of its rounds names (D50), with every stamped round in a stored context
//   or a downloaded YAML (engine-stamps.test-utils.ts);
// - `off-site`: any request a step made with the global fetch (none: the site's client is the mock's).
//
// The site: the frame cases', with the settings' land check and units (communications.site.test-utils.ts) and
// a location identifier that knows a made-up place for every coordinate (publishing.site.test-utils.ts), so a
// board's rounds carry labels. The clock, the default locale and the random bytes a board's salt is made of are
// pinned. Timers of a second or more wait for the case ("Copied!" and "Board updated." fading, the bot's poll,
// the backup's ticks). The fixtures are synthetic (D24): the mock's cast, its servers, boards, backups and game,
// made-up names (north-fox, south-owl, …).

import { createHash } from 'node:crypto';
import { CAST, MOCK_UNREADABLE_BACKUP, storeBackup } from '@tpg-kit/client/mock';
import { defaultContext } from '@tpg-kit/browser/host';
import { contextToYaml } from '@tpg-kit/scoring';
import {
  botActions,
  change,
  cup,
  dialog,
  fadeCopied,
  GAME_LINK,
  msg,
  ONE_TARGET,
  pinClockAndLocale,
  POSTS,
  ROSTER,
  withContext,
} from './communications.cases.test-utils';
import {
  button,
  click,
  type FrameCase,
  type FrameGoldens,
  type FrameModules,
  find,
  fire,
  one,
  playFrame,
  titled,
  typeInto,
  words,
} from './frame.cases.test-utils';
import { clearStamps, unstampSnapshot, unstampYaml } from './engine-stamps.test-utils';
import { caseSite, type SiteSteps } from './site-cases.test-utils';
import type { HostStore } from './stores/store.cases.test-utils';
import { groupDigits } from './submissions.cases.test-utils';

// ── Playing them ────────────────────────────────────────────────────────────

/** Play every case (frame.cases.test-utils.ts' playFrame), each line and body with its long digit runs grouped in six (the mock's ids). */
export async function playPublishing(load: () => Promise<FrameModules>, cases: FrameCase[] = publishingCases()): Promise<FrameGoldens> {
  engines.length = 0;
  clearStamps();
  const played = await playFrame(load, cases);
  return Object.fromEntries(Object.entries(played).map(([k, lines]) => [k, lines.map(groupDigits)])) as FrameGoldens;
}

/** What each snapshot the cases published named as its scoring engine (D48), in order: undefined where none. */
export const engines: unknown[] = [];

// ── The page's browser APIs, for a case ─────────────────────────────────────

const sha = (text: string) => createHash('sha256').update(text, 'utf8').digest('hex');

/** What the mock's Worker and bot hold that a step may change, written once per change. */
function worldLines(seen: Map<string, string>, first: boolean): [string, unknown][] {
  const out: [string, unknown][] = [];
  const note = (key: string, label: string, value: unknown) => {
    const text = JSON.stringify(value);
    if (seen.get(key) === text) return;
    seen.set(key, text);
    if (!first) out.push([label, value]);
  };
  caseSite().control.edit((state) => {
    for (const [slug, board] of state.boards) {
      const { last_updated_ms: _updated, ...meta } = board.meta;
      note(`meta ${slug}`, `board ${slug} meta`, { ...meta, last_updated: board.meta.last_updated_ms });
      let snapshot: Record<string, unknown> | string;
      try {
        snapshot = JSON.parse(board.snapshot) as Record<string, unknown>;
      } catch {
        snapshot = board.snapshot;
      }
      const key = `snapshot ${slug}`;
      if (typeof snapshot === 'object' && snapshot && seen.get(key) !== board.snapshot) {
        if (!first) engines.push(snapshot.engine);
        const baked = snapshot.engine !== undefined;
        delete snapshot.engine;
        unstampSnapshot(snapshot, baked);
      }
      if (typeof snapshot === 'object' && snapshot && Array.isArray(snapshot.poolSeeds)) {
        // The seed pool, 8,000 points: by its size and hash.
        const pool = snapshot.poolSeeds as number[];
        snapshot.poolSeeds = `${pool.length} numbers, sha256 ${sha(JSON.stringify(pool))}`;
      }
      if (seen.get(key) !== board.snapshot) {
        seen.set(key, board.snapshot);
        if (!first) out.push([`board ${slug} snapshot`, snapshot]);
      }
      note(`live ${slug}`, `board ${slug} live`, board.live ? { ...board.live, key: `${board.live.key.length} chars` } : null);
      note(`kml ${slug}`, `board ${slug} kml`, board.kml === null ? null : `${board.kml.length} chars, sha256 ${sha(board.kml)}`);
    }
    for (const slug of [...seen.keys()].filter((k) => k.startsWith('meta ')).map((k) => k.slice(5))) {
      if (!state.boards.has(slug) && seen.get(`gone ${slug}`) === undefined) {
        seen.set(`gone ${slug}`, '1');
        if (!first) out.push([`board ${slug}`, 'gone']);
      } else if (state.boards.has(slug)) seen.delete(`gone ${slug}`);
    }
    note(
      'bot keys',
      'bot keys',
      [...state.bot.keys.values()].map((k) => ({ id: k.id, gameId: k.gameId, scopes: k.scopes, expiresAt: k.expiresAt, revokedAt: k.revokedAt })),
    );
    note('listing', 'moderation', [...state.moderation.entries()]);
  });
  return out;
}

/**
 * A case's own stand-ins: the clock, the locale and the random bytes pinned, the clipboard, window.confirm
 * (answering with `answers` in turn, then yes), window.alert, downloads and the global fetch recorded;
 * `observe` writes what each recorded since the step before, the bot's new actions and what changed on the
 * mock's side.
 */
function recorders(opts: { answers?: boolean[] } = {}): Pick<FrameCase, 'prepare' | 'observe' | 'holdFrom'> {
  const copied: string[] = [];
  const asked: string[] = [];
  const said: string[] = [];
  const downloads: string[] = [];
  const offSite: string[] = [];
  let botSeen = 0;
  let world: Map<string, string> | null = null;
  const take = (list: string[]) => list.splice(0);
  return {
    holdFrom: 1_000,
    prepare: () => {
      const g = globalThis as Record<string, unknown>;
      const nav = navigator as unknown as Record<string, unknown>;
      const fetch = g.fetch;
      const { confirm, alert } = window;
      const hadClipboard = Object.getOwnPropertyDescriptor(nav, 'clipboard');
      const answers = [...(opts.answers ?? [])];
      const unpin = pinClockAndLocale();
      botSeen = 0;
      world = null;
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
      window.alert = (message?: string) => {
        said.push(String(message ?? ''));
      };
      g.fetch = (input: unknown) => {
        offSite.push(String(input instanceof Request ? input.url : input));
        return Promise.reject(new TypeError('Failed to fetch'));
      };
      // The random bytes a board's salt is made of, the same every case.
      const random = crypto.getRandomValues.bind(crypto);
      let next = 0;
      Object.defineProperty(crypto, 'getRandomValues', {
        configurable: true,
        writable: true,
        value: <T extends ArrayBufferView | null>(array: T): T => {
          if (array) {
            const bytes = new Uint8Array(array.buffer, array.byteOffset, array.byteLength);
            for (let i = 0; i < bytes.length; i++) bytes[i] = (next++ * 37 + 11) & 0xff;
          }
          return array;
        },
      });
      // Downloads: the file's words, kept from the Blob the page makes; the link's click, written down.
      const RealBlob = g.Blob as typeof Blob;
      const texts = new WeakMap<Blob, string>();
      class CaseBlob extends RealBlob {
        constructor(parts?: BlobPart[], options?: BlobPropertyBag) {
          super(parts, options);
          if (parts?.every((p) => typeof p === 'string')) texts.set(this, (parts as string[]).join(''));
        }
      }
      g.Blob = CaseBlob;
      const urls = URL as unknown as Record<string, unknown>;
      const { createObjectURL, revokeObjectURL } = urls;
      const made = new Map<string, Blob>();
      urls.createObjectURL = (blob: Blob) => {
        const url = `blob:download-${made.size + 1}`;
        made.set(url, blob);
        return url;
      };
      urls.revokeObjectURL = () => {};
      const anchorClick = HTMLAnchorElement.prototype.click;
      HTMLAnchorElement.prototype.click = function (this: HTMLAnchorElement) {
        const blob = made.get(this.href);
        if (this.download && blob) {
          // A context's YAML without the host's engine stamps (D50, engine-stamps.test-utils.ts).
          const text = unstampYaml(texts.get(blob) ?? '');
          downloads.push(`${this.download} (${blob.type}): ${text.length} chars, sha256 ${sha(text)}`);
          return;
        }
        anchorClick.call(this);
      };
      return () => {
        unpin();
        window.confirm = confirm;
        window.alert = alert;
        g.fetch = fetch;
        g.Blob = RealBlob;
        urls.createObjectURL = createObjectURL;
        urls.revokeObjectURL = revokeObjectURL;
        HTMLAnchorElement.prototype.click = anchorClick;
        Object.defineProperty(crypto, 'getRandomValues', { configurable: true, writable: true, value: random });
        delete (crypto as unknown as Record<string, unknown>).getRandomValues;
        if (hadClipboard) Object.defineProperty(nav, 'clipboard', hadClipboard);
        else delete nav.clipboard;
      };
    },
    observe: () => {
      const out: [string, unknown][] = [];
      if (copied.length) out.push(['clipboard', take(copied)]);
      if (asked.length) out.push(['confirm', take(asked)]);
      if (said.length) out.push(['alert', take(said)]);
      if (downloads.length) out.push(['download', take(downloads)]);
      if (offSite.length) out.push(['off-site', take(offSite)]);
      const bot = botActions().slice(botSeen);
      botSeen += bot.length;
      if (bot.length) out.push(['bot', bot]);
      const first = world === null;
      world ??= new Map();
      out.push(...worldLines(world, first));
      return out;
    },
  };
}

// ── Doing things the way a person does ──────────────────────────────────────

/** The control inside the label whose words start with `text` (in the open dialog, else anywhere). */
function labelled(text: string, tag = 'input', within?: Element): HTMLInputElement {
  return find('label', text, { prefix: true, within: within ?? null }).querySelector(tag) as HTMLInputElement;
}

/** A file picked in a file input: what the page reads of it (jsdom's File has no text()). */
function pickFile(e: HTMLElement, name: string, text: string): void {
  const input = e as HTMLInputElement;
  const file = { name, type: 'text/yaml', size: text.length, text: async () => text };
  Object.defineProperty(input, 'files', { configurable: true, value: [file] });
  fire(input, new Event('change', { bubbles: true }));
}

/** A context's row on the Contexts page, by its name. */
function row(name: string): HTMLElement {
  const all = [...document.body.querySelectorAll('div.rounded-xl')].filter((e) => {
    const title = e.querySelector('button.font-semibold');
    return title ? words(title) === name : false;
  });
  if (all.length !== 1) throw new Error(`${all.length} context rows named ${JSON.stringify(name)}`);
  return all[0] as HTMLElement;
}
/** The control in that row with this title. */
const inRow = (name: string, title: string) => row(name).querySelector(`[title="${title}"]`) as HTMLElement;

/** The cloud backup card's row for a backup, by the backup's name. */
function backupRow(name: string): HTMLElement {
  const all = [...document.body.querySelectorAll('div.bg-bg-tertiary\\/40')].filter((e) => e.querySelector('span.font-medium') && words(e).startsWith(name));
  if (all.length !== 1) throw new Error(`${all.length} backup rows named ${JSON.stringify(name)}`);
  return all[0] as HTMLElement;
}

/** A key pressed in a field. */
const keyIn = (e: HTMLElement, key: string) => fire(e, new KeyboardEvent('keydown', { key, bubbles: true }));

/** The live board button's "Board updated." fades: its 2.5 s timer, which waits for the case, runs. */
function fadeNote(t: SiteSteps<FrameModules>): void {
  for (let i = t.timers.length - 1; i >= 0; i--) {
    const timer = t.timers[i];
    if (timer.kind === 'timeout' && timer.ms === 2_500) {
      t.timers.splice(i, 1);
      timer.run();
    }
  }
}

/** The words a button shows while its work is on its way. */
const BUSY = ['Publishing…', 'Updating…', 'Renaming…', 'Requesting…', 'Withdrawing…', 'Removing…'];

/** Until no button says it's busy (a board's bake samples its seed pool in slices): up to ten seconds. */
async function settled(): Promise<void> {
  for (let i = 0; i < 1_000; i++) {
    if (![...document.body.querySelectorAll('button')].some((b) => BUSY.includes(words(b)))) return;
    await new Promise((r) => setTimeout(r, 10));
  }
  throw new Error('still busy after ten seconds');
}

/**
 * A case played a minute at a time: before each step, the clocks (this side's and the mock's) move on a
 * minute, past the Worker's rate limits on publishing a board and changing its listing.
 */
function paced(c: FrameCase): FrameCase {
  return {
    ...c,
    run: async (s) => {
      const step = s.step;
      await c.run({
        ...s,
        step: (label, act) =>
          step(label, async () => {
            s.t.control.advance(61_000);
            s.t.advance(61_000);
            await act?.();
            await settled();
          }),
      });
    },
  };
}

// ── Fixtures ────────────────────────────────────────────────────────────────

const SECOND_TARGET = '44, 9';
const SECOND_POSTS = [msg('q1', 'north-fox', 44.3, 9.4), msg('q2', 'south-owl', 44.05, 9.05), msg('q3', 'west-ram', 43, 8)] as never;

/** Lock the round on screen (its targets and posts), then the next one with `next` posts, and move on. */
const twoRoundsLocked = (more?: (host: HostStore) => void | Promise<void>) => async (host: HostStore) => {
  await host.startNextRound();
  await host.flushHost();
  host.hostTargets.updateTargetInput(host.hostTargets.targets[0].id, SECOND_TARGET);
  host.setThreadMessages(SECOND_POSTS);
  await host.flushHost();
  await host.startNextRound();
  await more?.(host);
};

/**
 * A made-up competition drawn anywhere in the world: its board's seed pool is sampled from its own draw,
 * where a draw on land needs the coastline, which the tests don't load.
 */
function worldCup(name: string, change: Parameters<typeof cup>[1] = {}): ReturnType<typeof cup> {
  const c = cup(name, change);
  return { ...c, generation: { ...c.generation, area: 'world' }, generators: c.generators?.map((g) => ({ ...g, settings: { ...g.settings, area: 'world' } })) };
}

/** The mock's game, as a context linked to it holds it, in a season the mock's bot runs. */
const linked = (host: HostStore) => host.setBotLink(GAME_LINK);

// ── The cases ───────────────────────────────────────────────────────────────

export function publishingCases(): FrameCase[] {
  return [
    {
      name: "leaderboard: a round's results, the formula and export editors, the exports, the board's pages, colour and 5K distance",
      url: '/host/leaderboard',
      before: withContext(() => cup('Board Cup', { targets: ONE_TARGET, threadMessages: POSTS }), ROSTER),
      ...recorders(),
      run: async ({ step, t }) => {
        await step('the formula editor', () => click(button('Edit formula', { prefix: true })));
        await step('closed', () => click(button('Done', { within: dialog() })));
        await step('copy the results', () => click(titled('Copy to clipboard in your export format')));
        await step('"Copied!" fades', () => fadeCopied(t));
        await step('download them', () => click(titled('Download as a file in your export format')));
        await step('the KML', () => click(button('KML')));
        await step('the export format editor', () => click(titled('Customize export format')));
        await step('closed again', () => click(button('Done', { within: dialog() })));
        await step('the leaderboard card folded', () => click(find('h3', 'Leaderboard (3)')));
        await step('and unfolded', () => click(find('h3', 'Leaderboard (3)')));
        await step('hide the Rules page', () => click(button('Rules')));
        await step('hide every page but one', () => {
          for (const label of ['Overview', 'Rounds', 'Table', 'Map', 'Players', 'Head to head', 'Seeds', '5K tracker']) click(button(label));
        });
        await step('the last one stays', () => click(button('Scoring')));
        await step('show two again', () => {
          click(button('Overview'));
          click(button('Rules'));
        });
        await step('a game colour', () => typeInto(one('input[type="color"]'), '#22c55e'));
        await step('its reset', () => click(button('reset')));
        await step('a 5K distance of 250 m', () => change(one('input[type="number"]'), '250'));
        await step('more than it takes', () => change(one('input[type="number"]'), '99999'));
        await step('cleared', () => change(one('input[type="number"]'), ''));
        await step('back to the default', () => {
          change(one('input[type="number"]'), '40');
          click(titled('Back to 100 m'));
        });
        await step('a TPG in miles: the choice goes into the YAML below', () => change(one('select[aria-label="Distance unit"]'), 'miles'));
        await step('the YAML', () => click(button('YAML')));
        await step('the TPG-STD export', () => click(button('TPG-STD')));
      },
    },
    paced({
      name: 'publishing: the dialog, published, the live board updated, the drift bar, the Games page, renamed, finished, unpublished',
      url: '/host/leaderboard',
      before: withContext(
        () => worldCup('Publish Cup', { targets: ONE_TARGET, threadMessages: POSTS, discordServer: 'SERVER-A', season: 4 }),
        ROSTER,
        twoRoundsLocked(),
      ),
      ...recorders({ answers: [true] }),
      run: async ({ step, t, page }) => {
        await step('the publish dialog', () => click(button('Publish public board…')));
        await step('a title: the URL follows it', () => typeInto(labelled('Title'), 'Spring Final 2026'));
        await step('a URL of my own', () => typeInto(labelled('Public URL'), 'Final!'));
        await step('a valid one', () => typeInto(labelled('Public URL'), 'spring-final'));
        await step('the allow-list', () => click(button('Allow-list', { within: dialog() })));
        await step('two ids and a word', () => typeInto(one('textarea'), `${CAST.member.id}, ${CAST.admin.id} nope`));
        await step('private', () => click(button('Private', { within: dialog() })));
        await step('public again, with screenshots', () => {
          click(button('Public', { within: dialog() }));
          click(labelled('Include submission screenshots'));
        });
        await step('no screenshots after all', () => click(labelled('Include submission screenshots')));
        await step('publish it', () => click(button('Publish', { within: dialog() })));
        await step('copy the link', () => click(button('Copy', { within: dialog() })));
        await step('done', () => click(button('Done', { within: dialog() })));
        await step('update the live board', () => click(button('Update live board')));
        await step('"Board updated." fades', () => fadeNote(t));
        await step('a page hidden: the drift bar', () => click(button('Seeds')));
        await step('update now', () => click(button('Update now')));
        await step('the Games page: request a listing', () => click(button('Request listing')));
        await step('withdraw it', () => click(button('Withdraw request')));
        await step('request it again', () => click(button('Request listing')));
        await step('approved on the Worker, the page left', () => {
          caseSite().control.edit((state) => {
            state.moderation.set('spring-final', { state: 'approved', discord_id: CAST.owner.id });
          });
          page.go('/host/scoreboard');
        });
        await step('the page again: listed', () => page.go('/host/leaderboard'));
        await step('off the Games page', () => click(button('Remove from Games page')));
        await step('the KML tracker note', () => click(titled("Feed this board's submissions into the Tracker via its combined-rounds KML")));
        await step('closed', () => click(button('Done', { within: dialog() })));
        await step('publish settings: as the board is', () => click(button('Publish settings…')));
        await step('a URL another host has', () => typeInto(labelled('Public URL'), 'pending-cup'));
        await step('rename it: taken', () => click(button('Rename URL', { within: dialog() })));
        await step('a free one', () => typeInto(labelled('Public URL'), 'spring-final-2026'));
        await step('rename it', () => click(button('Rename URL', { within: dialog() })));
        await step('done again', () => click(button('Done', { within: dialog() })));
        await step('publish settings: finished', () => {
          click(button('Publish settings…'));
          click(labelled('Mark as finished'));
        });
        await step('update the board', () => click(button('Update board', { within: dialog() })));
        await step('done, finished', () => click(button('Done', { within: dialog() })));
        await step('unpublish it', () => {
          click(button('Publish settings…'));
          click(button('Unpublish', { within: dialog() }));
        });
      },
    }),
    paced({
      name: "publishing over an existing board: the board's own settings, a board gone, a board another host has",
      url: '/host/leaderboard',
      before: withContext(
        () => worldCup('Existing Cup', { targets: ONE_TARGET, threadMessages: POSTS, published: { slug: 'list-cup', lastUpdated: 1, status: 'live' } }),
        ROSTER,
      ),
      ...recorders(),
      run: async ({ step }) => {
        await step('publish settings: the allow-list the board has', () => click(button('Publish settings…')));
        await step('update the board', () => click(button('Update board', { within: dialog() })));
        await step('done', () => click(button('Done', { within: dialog() })));
        await step('the board removed on the Worker', () => {
          caseSite().control.edit((state) => {
            state.boards.delete('list-cup');
          });
        });
        await step('update the live board: gone', () => click(button('Update live board')));
        await step('publish one at a URL another host has', () => {
          click(button('Publish public board…'));
          typeInto(labelled('Public URL'), 'pending-cup');
        });
        await step('publish: taken', () => click(button('Publish', { within: dialog() })));
      },
    }),
    paced({
      name: "a game on the TPG bot: its server's board, the live round switched on, updated as it goes, switched off",
      url: '/host/leaderboard',
      flags: { botHook: true },
      before: withContext(
        () => worldCup('Bot Board Cup', { targets: ONE_TARGET, threadMessages: POSTS, submissionNameKind: 'username' }),
        ['player-b', 'north-fox'],
        linked,
      ),
      ...recorders(),
      run: async ({ step }) => {
        await step('the publish dialog: the game is in its server', () => click(button('Publish public board…')));
        await step('the live round on', () => click(labelled('Show the current round live')));
        await step('publish it', () => click(button('Publish', { within: dialog() })));
        await step('done', () => click(button('Done', { within: dialog() })));
        await step('update the live board', () => click(button('Update live board')));
        await step('publish settings: the live round off', () => {
          click(button('Publish settings…'));
          click(labelled('Show the current round live'));
        });
        await step('update the board', () => click(button('Update board', { within: dialog() })));
        await step('done', () => click(button('Done', { within: dialog() })));
        await step('publish settings: on again, and finished', () => {
          click(button('Publish settings…'));
          click(labelled('Show the current round live'));
        });
        await step('update it', () => click(button('Update board', { within: dialog() })));
        await step('finished', () => {
          click(button('Done', { within: dialog() }));
          click(button('Publish settings…'));
          click(labelled('Mark as finished'));
        });
        await step('update it, finished', () => click(button('Update board', { within: dialog() })));
        await step('unpublish it', () => {
          click(button('Done', { within: dialog() }));
          click(button('Publish settings…'));
          click(button('Unpublish', { within: dialog() }));
        });
      },
    }),
    {
      name: "a game on a server this site doesn't know: no board",
      url: '/host/leaderboard',
      flags: { botHook: true },
      before: withContext(
        () => worldCup('Far Cup', { targets: ONE_TARGET }),
        ROSTER,
        (host) => host.setBotLink({ ...GAME_LINK, guildId: 'guild-z', guildName: 'Far Server' }),
      ),
      ...recorders(),
      run: async ({ step }) => {
        await step('the publish dialog', () => click(button('Publish public board…')));
      },
    },
    {
      name: 'standings: no rounds, then two locked: the table, the stats, the exports',
      url: '/host/scoreboard',
      before: withContext(() => cup('Standings Cup', { targets: ONE_TARGET, threadMessages: POSTS }), ROSTER),
      ...recorders(),
      run: async ({ step, t, host }) => {
        await step('the stats, before a round is locked', () => click(button('Stats')));
        await step('two rounds locked', async () => {
          click(button('Standings'));
          await twoRoundsLocked()(host);
          await t.step('locked');
        });
        await step('a row opened', () => click(document.querySelector('details summary') as HTMLElement));
        await step('copy the standings', () => click(button('Copy standings')));
        await step('"Copied!" fades', () => fadeCopied(t));
        await step('download them', () => click(button('Download')));
        await step('the map', () => click(titled('All rounds as a KML map — one layer per round')));
        await step('the stats', () => click(button('Stats')));
      },
    },
    {
      name: 'standings: a gauntlet, its eliminations',
      url: '/host/scoreboard',
      before: withContext(
        () => cup('Gauntlet Cup', { targets: ONE_TARGET, threadMessages: POSTS, format: { mode: 'gauntlet', eliminateMode: 'count', eliminateCount: 1 } }),
        ROSTER,
        twoRoundsLocked(),
      ),
      ...recorders(),
      run: async ({ step }) => {
        await step('the stats', () => click(button('Stats')));
      },
    },
    {
      name: 'contexts: renamed, switched, duplicated, exported, imported, a round viewed, deleted',
      url: '/host/configurations',
      before: withContext(
        () => cup('First Cup', { targets: ONE_TARGET, threadMessages: POSTS }),
        ROSTER,
        async (host) => {
          await twoRoundsLocked()(host);
          const first = host.activeContextId();
          host.createContextFromConfig(cup('Second Cup', { season: 2 }));
          if (first) host.switchContext(first);
        },
      ),
      ...recorders({ answers: [false, true] }),
      run: async ({ step, host, page }) => {
        await step('the first one renamed', () => click(button('First Cup')));
        await step('a new name', () => typeInto(one('input.px-2'), 'First Cup, renamed'));
        await step('kept', () => keyIn(one('input.px-2'), 'Enter'));
        await step('the second one: rename, then escape', () => {
          click(button('Second Cup'));
          typeInto(one('input.px-2'), 'Never mind');
          keyIn(one('input.px-2'), 'Escape');
        });
        await step('its rounds', () => click(row('First Cup, renamed').querySelector('summary') as HTMLElement));
        await step('exported', () => click(inRow('First Cup, renamed', 'Export settings (YAML)')));
        await step('duplicated', () => click(inRow('First Cup, renamed', 'Duplicate')));
        await step('switch to the copy', () => click(button('Switch', { within: row('First Cup, renamed (copy)') })));
        await step('back to the first', () => click(button('Switch', { within: row('First Cup, renamed') })));
        await step('view its round 1: the Leaderboard page', () =>
          click([...row('First Cup, renamed').querySelectorAll('button')].find((b) => words(b) === 'View') as HTMLElement),
        );
        await step('back to the contexts', () => page.go('/host/configurations'));
        await step('a file that is not a context', () => pickFile(one('input[type="file"]'), 'notes.yaml', 'just: some notes'));
        await step('the first one, as it exports, imported back', () =>
          pickFile(
            one('input[type="file"]'),
            'first.yaml',
            contextToYaml(host.contexts().find((c) => c.name === 'First Cup, renamed') as never, host.players()),
          ),
        );
        await step('the copy deleted: not sure', () => click(inRow('First Cup, renamed (copy)', 'Delete')));
        await step('deleted', () => click(inRow('First Cup, renamed (copy)', 'Delete')));
      },
    },
    {
      name: 'contexts: a new season, its rounds carried on, then another from round 1',
      url: '/host/configurations',
      before: withContext(() => cup('Season Cup', { targets: ONE_TARGET, threadMessages: POSTS }), ROSTER, twoRoundsLocked()),
      ...recorders(),
      run: async ({ step, host }) => {
        await step('start season 2: the ask', () => click(inRow('Season Cup', 'Start season 2')));
        await step('not now', () => click(button('Cancel', { within: dialog() })));
        await step('asked again: carry on from round 3', () => {
          click(inRow('Season Cup', 'Start season 2'));
          click(button('Carry on from round 3', { prefix: true, within: dialog() }));
        });
        await step('started: it is the one on show', () => click(button('Start season 2', { within: dialog() })));
        await step('its round 3 played', async () => {
          host.setThreadMessages(SECOND_POSTS);
          await host.flushHost();
        });
        await step('season 3: carries on by default, as season 2 did', () => click(inRow('Season Cup Season 2', 'Start season 3')));
        await step('from round 1', () => {
          click(button('Start at round 1', { prefix: true, within: dialog() }));
          click(button('Start season 3', { within: dialog() }));
        });
      },
    },
    {
      name: 'contexts: a new one from the wizard, an imported file',
      url: '/host/configurations',
      before: withContext(() => cup('Only Cup'), ROSTER),
      ...recorders(),
      run: async ({ step }) => {
        await step('the wizard', () => click(button('+ New context')));
        await step('closed (its backdrop)', () => click(dialog().previousElementSibling as HTMLElement));
        await step('a context from a file', () =>
          pickFile(one('input[type="file"]'), 'cup.yaml', contextToYaml({ ...defaultContext('Imported Cup'), season: 3 })),
        );
      },
    },
    {
      name: 'the cloud backup card: Back up now, the list, a restore with its diff, undone, a backup deleted',
      url: '/host/configurations',
      before: withContext(() => cup('Backup Cup', { targets: ONE_TARGET, threadMessages: POSTS }), ROSTER),
      ...recorders({ answers: [false, true] }),
      run: async ({ step, host }) => {
        await step('back up now', () => click(button('Back up now')));
        await step('changed here since: renamed, a season, the round locked and the next one started', async () => {
          host.renameContext(host.activeContextId() ?? '', 'Backup Cup, changed');
          host.setContextSeason(5);
          await host.startNextRound();
          await host.flushHost();
        });
        await step('restore it: the diff', () => click(button('Restore', { within: backupRow('Backup Cup') })));
        await step('cancel', () => click(button('Cancel', { within: dialog() })));
        await step('restore it again', () => click(button('Restore', { within: backupRow('Backup Cup') })));
        await step('overwrite it: held back', () => click(button('Overwrite local context', { within: dialog() })));
        await step('the box ticked', () => click(labelled('Replace my local context anyway')));
        await step('overwrite it', () => click(button('Overwrite local context', { within: dialog() })));
        await step('undo', () => click(button('Undo')));
        // The mock world's own backup is a context: in its place, one that isn't, as a restore's refusal.
        await step('the seeded backup: restore it', () => {
          caseSite().control.edit((state) => storeBackup(state, CAST.owner.id, MOCK_UNREADABLE_BACKUP));
          click(button('Restore', { within: backupRow('Spring Cup') }));
        });
        await step('delete a backup: not sure', () => click(backupRow('Backup Cup').querySelector('[title="Delete cloud backup"]') as HTMLElement));
        await step('delete it', () => click(backupRow('Backup Cup').querySelector('[title="Delete cloud backup"]') as HTMLElement));
      },
    },
  ];
}
