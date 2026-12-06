// The World Cup page's equivalence cases: worldcup.equivalence.test.tsx plays them on the page, so a
// case uses only DOM events, localStorage and the world (worldcup.world.test-utils.ts says what the
// page reads there).
//
// The data is synthetic (D24, D60): the mock's World Cup config and CSV (packages/client's mock: a whole
// cup in its group stage, 17 groups of four, player-a to player-bp), and two more whole cups made by
// @tpg-kit/worldcup's own golden generator (packages/worldcup/src/golden.test-utils.ts, the cups
// its goldens pin the engine with). Their players' submissions and the land seeds are made up here from
// a seeded generator. The settings are stored small (240 tournaments, 150 seeds, the lottery's
// smallest budget), so a forecast takes a moment.
//
// Each case renders the page in a router of its own (the import gate's link is an anchor the router
// takes the click of), over a fresh world: a case sets the CSV, the player source, the tracker's state and the players; its
// steps click, type and choose, and wait until the page is quiet (`settle`).
import { createRouter, memoryHistory } from '@solidjs/router';
import type { Point } from '@tpg-kit/geo';
import type { User } from '@tpg-kit/import';
import type { JSX } from '@solidjs/web';
import { flush, onCleanup } from 'solid-js';
import { cupCsv, syntheticCup } from '../../../packages/worldcup/src/golden.test-utils';
import { MOCK_WORLDCUP } from '../../../packages/client/src/mock/seed';
import { $, $$, type Case, click as clickNow, type Log, type Run, typeInto as typeIntoNow } from '../../../tooling/vitest/equiv.test-utils';
import { install, rng, type Setup, settle, type World } from './worldcup.world.test-utils';

/** The page the cases play on. */
export interface Kit {
  // biome-ignore lint/suspicious/noExplicitAny: the page is taken as it is.
  WorldCup: (props: any) => JSX.Element;
}

/** 2026-06-20 16:30 UTC: the group stage's tenth day, half an hour after its 18:00 Copenhagen kick-off. Date is frozen here. */
export const CLOCK = Date.UTC(2026, 5, 20, 16, 30, 0);

/** The stored settings every case starts from: small, so a forecast is quick. */
const SMALL = { tpg_wc_iterations: '240', tpg_wc_poolsize: '150', tpg_wc_lottery: '600' };

/** A cup in its group stage (60% played) and one in its knockouts (the groups and 40% of the knockouts played). */
const GROUPS = syntheticCup('a cup in its group stage', { seed: 410, seeds: 100, playedGroup: 0.6, playedKnockout: 0, nulls: 0, twins: 0, quantise: 0 });
const KNOCKOUTS = syntheticCup('a cup in its knockouts', { seed: 411, seeds: 100, playedGroup: 1, playedKnockout: 0.4, nulls: 0, twins: 0, quantise: 0 });
export const CSV = { groups: cupCsv(GROUPS, 0), knockouts: cupCsv(KNOCKOUTS, 0), mock: MOCK_WORLDCUP.csv };

/**
 * The player data source's players for a roster: most matched exactly, every eleventh with no
 * player at all, some under a longer name (a fuzzy match), one with no submissions, and two who
 * aren't in the cup (to pick by hand). Most points first, as the players facade returns them.
 */
function playersFor(roster: string[]): { users: User[]; points: Record<string, Point[]> } {
  const users: User[] = [];
  const points: Record<string, Point[]> = {};
  const names = [...roster, 'player-zz', 'stranger-a'];
  names.forEach((name, i) => {
    if (i % 11 === 3) return;
    const shown = i % 11 === 6 ? `${name}.tpg` : name;
    const id = `tracker:${shown}`;
    const r = rng(1000 + i);
    const count = i === 10 ? 0 : 6 + Math.floor(r() * 20);
    const home = { lat: r() * 120 - 55, lng: r() * 340 - 170 };
    points[id] = Array.from({ length: count }, () => ({
      lat: Math.max(-85, Math.min(85, home.lat + (r() - 0.5) * 40)),
      lng: home.lng + (r() - 0.5) * 60,
    }));
    users.push({ discord_id: id, name: shown, username: shown.toLowerCase(), pointCount: count });
  });
  users.sort((a, b) => b.pointCount - a.pointCount);
  return { users, points };
}

const rosterOf = (csv: string) => {
  const seen: string[] = [];
  for (const line of csv.split('\n').slice(1)) {
    const cells = line.split(',');
    if (cells[1] !== 'Group') continue;
    for (const p of [cells[3], cells[4]]) if (p && !seen.includes(p)) seen.push(p);
  }
  return seen;
};
const CUP_PLAYERS = playersFor(rosterOf(CSV.groups));
const MOCK_PLAYERS = playersFor(rosterOf(CSV.mock));

// ─── steps ───

// A person's click and their typing are separate events, and Solid shows an event's writes at its next
// flush, before the next event. A step that does two things in a row flushes between them the same
// way, so the second finds the page as the first left it (a row a cleared search brings back).
export const click = (e: Element | null) => {
  clickNow(e);
  flush();
};
export const typeInto = (e: Element | null, value: string) => {
  typeIntoNow(e, value);
  flush();
};

export const button = (label: string) => {
  const b = $$('button').find((e) => e.textContent?.trim() === label);
  if (!b) throw new Error(`no button "${label}"`);
  return b;
};
const buttonStarting = (label: string) => {
  const b = $$('button').find((e) => e.textContent?.trim().startsWith(label));
  if (!b) throw new Error(`no button starting "${label}"`);
  return b;
};
/** The n-th element (0-based) matching `selector` whose text is `label`. */
const nth = (selector: string, label: string, n = 0) => {
  const e = $$(selector).filter((x) => x.textContent?.trim() === label)[n];
  if (!e) throw new Error(`no ${selector} "${label}" #${n}`);
  return e;
};
/** Picks `value` in a <select> (the page reads it on change). */
const choose = (select: Element | null, value: string) => {
  if (!select) throw new Error(`no select for ${value}`);
  (select as HTMLSelectElement).value = value;
  select.dispatchEvent(new Event('change', { bubbles: true }));
  flush();
};
/** A <select> by the text of its label. */
const selectLabelled = (label: string) => {
  const l = $$('label').find((x) => x.querySelector('span')?.textContent?.trim() === label);
  return l?.querySelector('select') ?? null;
};

export const quiet = (name: string, act: () => void, what = name) => ({
  name,
  act: async () => {
    act();
    await settle(what);
  },
});
/**
 * Digit runs of 17 or more (a percentage's float digits in a bar's width) written in groups of six, in
 * every frame and log line: the privacy sweep flags such runs in a golden (D77).
 */
export function grouped(run: Run): Run {
  const g = (s: string) => s.replace(/\d{17,}/g, (m) => m.match(/\d{1,6}/g)!.join(' '));
  return { frames: run.frames.map((f) => ({ ...f, dom: g(f.dom) })), log: run.log.map(g), storage: run.storage };
}

export const tab = (label: string) => quiet(`the ${label} tab`, () => click(button(label)));

/** A case's setup: the world's, and localStorage before the page opens (the small settings unless given). */
export type CaseSetup = Setup & { seed?: Record<string, string> };

/**
 * A case: the page in a router at /closest/worldcup, over the case's world. Its first step, "open",
 * waits for the page's start (initTracker, then the forecast or the gate) up to whatever waits.
 */
export function pageCase(k: Kit, id: string, setup: CaseSetup, steps: (world: () => World) => Case['steps']): Case {
  let world: World | null = null;
  const { seed, ...rest } = setup;
  return {
    id,
    seed: seed ?? SMALL,
    view: (log: Log) => {
      const installed = install(rest, log);
      world = installed.world;
      onCleanup(installed.restore);
      const Router = createRouter({ routes: [{ path: '*all', component: () => null }], history: memoryHistory('/closest/worldcup') });
      return <Router>{() => <k.WorldCup />}</Router>;
    },
    steps: [{ name: 'open', act: () => settle('the page opens', { spinner: !rest.gated }) }, ...(steps(() => world!) ?? [])],
  };
}

/** A cup's data on the local source (no import gate). */
export const local = (csv: string, players = CUP_PLAYERS): Setup => ({ csv, playerSource: 'local', ...players });

export function cases(k: Kit): Case[] {
  const out: Case[] = [];
  const add = (id: string, setup: CaseSetup, steps: (world: () => World) => Case['steps']) => out.push(pageCase(k, id, setup, steps));

  // ─── the import gate ───

  add(
    'the gate: the tracker source with nothing imported; an import fails, then one works',
    { csv: CSV.groups, playerSource: 'tracker', trackerReady: false, ...CUP_PLAYERS },
    (world) => [
      { name: 'import', act: () => click(button('Import trackers')) },
      quiet('the import fails', () => world().finishImport({ ok: false, message: 'the trackers sheet is private.' })),
      { name: 'try again', act: () => click(button('Try again')) },
      quiet('the import works: the forecast runs', () => world().finishImport({ ok: true })),
    ],
  );

  add('no gate: the tracker source, imported', { csv: CSV.mock, playerSource: 'tracker', trackerReady: true, ...MOCK_PLAYERS }, () => []);

  // ─── the forecast ───

  add("the mock's cup (17 groups of four, in its group stage), on the local source", { ...local(CSV.mock, MOCK_PLAYERS), gated: true }, (world) => [
    quiet('the data arrives', () => world().release(), 'the forecast'),
    tab('Bracket'),
    tab('Bribe Tracker™'),
  ]);

  add('a cup in its group stage: the forecast, then every tab', { ...local(CSV.groups), gated: true }, (world) => [
    quiet('the data arrives', () => world().release(), 'the forecast'),
    tab('Odds'),
    tab('Groups'),
    tab('Players'),
    tab('Bracket'),
    tab('Matches'),
    tab('Head to Head'),
    tab('Bribe Tracker™'),
    { name: 'the title', act: (log) => log(`document.title ${document.title}`) },
  ]);

  add('a cup in its knockouts: the overview, the bracket, the players', local(CSV.knockouts), () => [tab('Bracket'), tab('Players')]);

  // ─── each tab's controls and its links into the others ───

  add('overview: the power modes, a group, a matchup', local(CSV.groups), () => [
    quiet('power: top 3', () => click(button('Top 3'))),
    quiet('power: bubble', () => click(button('Bubble'))),
    quiet('a group opens in Groups, flashing', () => click($('.wc-link[title^="Open Group"]'))),
    tab('Overview'),
    quiet('a matchup opens in Head to Head', () => click($('tr[title="Open in Head to Head"]'))),
  ]);

  add('odds: a search, a sort by each column, a group', local(CSV.groups), () => [
    tab('Odds'),
    quiet('search', () => typeInto($('input[placeholder="Search players…"]'), 'player-b')),
    ...[1, 2, 3, 4, 5, 6, 7, 8].map((i) => quiet(`sort by column ${i + 1}`, () => click($$('th')[i] ?? null))),
    quiet('the last column again: the other way', () => click($$('th')[8] ?? null)),
    quiet('a search nobody matches', () => typeInto($('input[placeholder="Search players…"]'), 'nobody')),
    quiet("a group's letter opens Groups", () => {
      typeInto($('input[placeholder="Search players…"]'), 'player-c');
      click($('.wc-link[title^="Open Group"]'));
    }),
  ]);

  add('matches: the filters, a search, a match into Head to Head, a name into Players', local(CSV.groups), () => [
    tab('Matches'),
    quiet('upcoming', () => click(button('Upcoming'))),
    quiet('played', () => click(button('Played'))),
    quiet('all, and a search', () => {
      click(button('All'));
      typeInto($('input[placeholder="Search…"]'), 'player-c');
    }),
    quiet('a search nobody matches', () => typeInto($('input[placeholder="Search…"]'), 'nobody')),
    quiet('an upcoming match opens Head to Head', () => {
      typeInto($('input[placeholder="Search…"]'), 'player-c');
      click($('[title="Open in Head to Head"]'));
    }),
    quiet('a name in Matches opens Players', () => {
      click(button('Matches'));
      click($('.wc-link'));
    }),
  ]);

  add('players: pick a player, the ladder modes, an opponent into Head to Head', local(CSV.groups), () => [
    tab('Players'),
    quiet('pick player-q', () => choose($('select'), 'player-q')),
    quiet('relative', () => click(button('Relative'))),
    quiet('absolute', () => click(button('Absolute'))),
    quiet('pick a player with no submissions', () => choose($('select'), 'player-k')),
    quiet('pick a player with no source', () => choose($('select'), 'player-d')),
    quiet('an opponent opens Head to Head', () => {
      choose($('select'), 'player-q');
      click($('.wc-link[title="Open this matchup in Head to Head"]'));
    }),
  ]);

  add('head to head: both sides picked', local(CSV.groups), () => [
    tab('Head to Head'),
    quiet('player-a on the left', () => choose($$('select')[0] ?? null, 'player-a')),
    quiet('player-b on the right', () => choose($$('select')[1] ?? null, 'player-b')),
    quiet('player-d (no source) on the right', () => choose($$('select')[1] ?? null, 'player-d')),
    quiet('the same player on both sides', () => choose($$('select')[1] ?? null, 'player-a')),
  ]);

  add('groups and bribes: a name opens Players, a suspect opens Players', local(CSV.groups), () => [
    tab('Groups'),
    quiet('a name opens Players', () => click($('.wc-link[title="Open in player explorer"]'))),
    tab('Bribe Tracker™'),
    quiet('a suspect opens Players', () => click($('tr[title="Open in player explorer"], tr[title="Under active investigation"]'))),
  ]);

  // ─── setup and player matching ───

  add('setup: match players by hand (search, pick, clear, auto), refresh the data', local(CSV.groups), () => [
    // The smallest tab underneath: every override re-runs the forecast.
    tab('Head to Head'),
    quiet('open the setup', () => click(buttonStarting('Setup & player matching'))),
    quiet('change the first player: a search', () => {
      click(nth('button', 'change', 0));
      typeInto($('input[placeholder="Search tracker players…"]'), 'player-z');
    }),
    quiet('pick player-zz', () => click($$('button').find((b) => b.textContent?.trim().startsWith('player-zz')) ?? null)),
    quiet('another: a search nobody matches, then close', () => {
      click(nth('button', 'change', 1));
      typeInto($('input[placeholder="Search tracker players…"]'), 'nobody at all');
    }),
    quiet('close it', () => click(button('close'))),
    quiet('clear a match', () => click(nth('button', 'clear', 0))),
    quiet('auto for a player with none', () => click(nth('button', 'auto', 0))),
    quiet('refresh live data', () => click(button('Refresh live data'))),
    quiet('close the setup', () => click(buttonStarting('Setup & player matching'))),
  ]);

  add('no player data: the setup says where to import it', { ...local(CSV.groups), users: [], points: {} }, () => [
    quiet('open the setup', () => click(buttonStarting('Setup & player matching'))),
  ]);

  // ─── failures and stored settings ───

  add("the CSV can't be fetched: the error, then a retry that works", { ...local(CSV.groups), csv: null }, (world) => [
    quiet('retry', () => {
      world().setCsv(CSV.groups);
      click(button('Retry'));
    }),
  ]);

  add("each setting changed and stored, while the CSV can't be fetched (each change re-runs, and fails)", { ...local(CSV.groups), csv: null }, () => [
    quiet('open the setup', () => click(buttonStarting('Setup & player matching'))),
    quiet('2,000 tournaments', () => choose(selectLabelled('Tournaments'), '2000')),
    quiet('10,000 land seeds', () => choose(selectLabelled('Land seeds'), '10000')),
    quiet('a 10,000 tournament lottery', () => choose(selectLabelled('Draw lottery'), '10000')),
  ]);

  add(
    'stored settings that are no number fall back (the fetch fails, so nothing runs)',
    { ...local(CSV.groups), csv: null, seed: { tpg_wc_iterations: 'abc', tpg_wc_poolsize: '-5', tpg_wc_lottery: '0' } },
    () => [quiet('open the setup', () => click(buttonStarting('Setup & player matching')))],
  );

  return out;
}
