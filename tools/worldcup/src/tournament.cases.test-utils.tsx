// The Tournament page's equivalence cases: tournament.equivalence.test.tsx plays them on the page, so
// a case uses only DOM events, localStorage and the world (tournament.world.test-utils.ts says what
// the page reads there).
//
// The data is synthetic (D24, D60): the mock's two Challonge brackets (packages/client's mock: four
// players, player-a to player-d, one match played; and its copy marked complete), its cast for
// whoever is signed in and its alias map, and three brackets made by @tpg-kit/bracket's own golden
// generator (packages/bracket/src/golden.test-utils.ts, the brackets its goldens pin the engine with):
// 23 entrants with a play-in round and a third played, 12 all played, 16 none played. The page reads
// the registry's two seasons (TPG Tournament S3 and S2), so the world answers those slugs with these
// brackets. The players' submissions and the land seeds are made up here from a seeded generator.
// The settings are stored small (120 possible targets, 60 re-draws), so an analysis takes a moment.
//
// Each case renders the page in a router of its own at its URL (the import gate's link is an anchor
// the router takes the click of; the page keeps ?t= in step with the season), over a fresh world: a case sets the brackets,
// the player source, the tracker's state, the players and who is signed in; its steps click, type
// and choose, and wait until the page is quiet (`settle`).
import { createRouter, memoryHistory } from '@solidjs/router';
import { fromSnapshot, type TournamentData } from '@tpg-kit/bracket';
import type { Point } from '@tpg-kit/geo';
import type { User } from '@tpg-kit/import';
import type { JSX } from '@solidjs/web';
import { flush, onCleanup } from 'solid-js';
import { syntheticTournament } from '../../../packages/bracket/src/golden.test-utils';
import { MOCK_TOURNAMENT, MOCK_TOURNAMENT_B } from '../../../packages/client/src/mock/seed';
import { $, $$, type Case, click as clickNow, type Log, type Run, typeInto as typeIntoNow } from '../../../tooling/vitest/equiv.test-utils';
import { install, rng, type Setup, settle, type World } from './tournament.world.test-utils';

/** The page the cases play on. */
export interface Kit {
  // biome-ignore lint/suspicious/noExplicitAny: the page is taken as it is.
  Tournament: (props: any) => JSX.Element;
}

/** 2026-11-19 18:45 UTC. Date is frozen here: a live bracket is "synced" now. */
export const CLOCK = Date.UTC(2026, 10, 19, 18, 45, 0);

/** The registry's two seasons (@tpg-kit/bracket's TOURNAMENTS): the page reads only these. */
export const S3 = 'tpgtournament3';
export const S2 = 'tpgtournament2';

/** The stored settings every case starts from: small, so an analysis is quick. */
const SMALL = { tpg_tt_poolsize: '120', tpg_tt_redraws: '60' };

/** A snapshot as the page reads it live: TournamentData, without the snapshot mark. */
const live = (snap: Parameters<typeof fromSnapshot>[0]): TournamentData => {
  const { fromSnapshot: _, ...data } = fromSnapshot(structuredClone(snap));
  return data;
};

/** The brackets: the mock's two, and three generated ones. */
export const BRACKETS = {
  mock: live(MOCK_TOURNAMENT),
  mockComplete: live(MOCK_TOURNAMENT_B),
  third: syntheticTournament({ n: 23, seed: 501, played: 0.3, openNext: true, name: 'Synthetic Cup 23' }),
  done: syntheticTournament({ n: 12, seed: 502, played: 'all', name: 'Synthetic Cup 12' }),
  fresh: syntheticTournament({ n: 16, seed: 503, played: 0, name: 'Synthetic Cup 16' }),
};

/**
 * The player data source's players for a bracket: most matched exactly, every seventh from the
 * fourth with no player at all, every seventh from the sixth under a longer name (a fuzzy match),
 * player-b's tracker under its alias in the mock's map (player-bee: an alias match once the map is
 * loaded), one with no submissions, and two who aren't in the draw (to pick by hand). Most points
 * first, as the players facade returns them.
 */
export function playersFor(data: TournamentData): { users: User[]; points: Record<string, Point[]> } {
  const users: User[] = [];
  const points: Record<string, Point[]> = {};
  const names = [...data.participants.map((p) => p.name), 'player-zz', 'stranger-a'];
  names.forEach((name, i) => {
    if (i % 7 === 3) return;
    const shown = name === 'player-b' ? 'player-bee' : i % 7 === 5 ? `${name}.tpg` : name;
    const id = `tracker:${shown}`;
    const r = rng(2000 + i);
    const count = i === 8 ? 0 : 6 + Math.floor(r() * 20);
    const home = { lat: r() * 110 - 50, lng: r() * 340 - 170 };
    points[id] = Array.from({ length: count }, () => ({
      lat: Math.max(-85, Math.min(85, home.lat + (r() - 0.5) * 40)),
      lng: home.lng + (r() - 0.5) * 60,
    }));
    users.push({ discord_id: id, name: shown, username: shown.toLowerCase(), pointCount: count });
  });
  users.sort((a, b) => b.pointCount - a.pointCount);
  return { users, points };
}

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
export const buttonStarting = (label: string) => {
  const b = $$('button').find((e) => e.textContent?.trim().startsWith(label));
  if (!b) throw new Error(`no button starting "${label}"`);
  return b;
};
/** Picks `value` in a <select> (the page reads it on change). */
export const choose = (select: Element | null | undefined, value: string) => {
  if (!select) throw new Error(`no select for ${value}`);
  (select as HTMLSelectElement).value = value;
  select.dispatchEvent(new Event('change', { bubbles: true }));
  flush();
};
/** The <select> whose first option reads `text`. */
const selectFirst = (text: string) => $$('select').find((s) => s.querySelector('option')?.textContent?.trim() === text) ?? null;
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

/** Where the router is: what a step logs to show ?t= following the season. */
let where: () => string = () => '';
export const logLocation = (name: string) => ({ name, act: (log: Log) => log(`location ${where()}`) });

/**
 * A case: the page in a router at its URL (/closest/tournament unless given), over the case's world.
 * Its first step, "open", waits for the page's start (initTracker, then the analysis or the gate) up
 * to whatever waits.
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
      const history = memoryHistory(rest.url ?? '/closest/tournament');
      where = () => history.get();
      const Router = createRouter({ routes: [{ path: '*all', component: () => null }], history });
      return <Router>{() => <k.Tournament />}</Router>;
    },
    steps: [{ name: 'open', act: () => settle('the page opens', { spinner: !rest.gated }) }, ...(steps(() => world!) ?? [])],
  };
}

/** A bracket on the local source (no import gate), as season 3. */
export const local = (data: TournamentData, extra: Partial<Setup> = {}): Setup => ({
  live: { [S3]: data },
  playerSource: 'local',
  ...playersFor(data),
  ...extra,
});

export function cases(k: Kit): Case[] {
  const out: Case[] = [];
  const add = (id: string, setup: CaseSetup, steps: (world: () => World) => Case['steps']) => out.push(pageCase(k, id, setup, steps));
  const { mock, mockComplete, third, done, fresh } = BRACKETS;

  // ─── the import gate ───

  add(
    'the gate: the tracker source with nothing imported; an import fails, then one works',
    { live: { [S3]: mock }, playerSource: 'tracker', trackerReady: false, ...playersFor(mock) },
    (world) => [
      { name: 'import', act: () => click(button('Import trackers')) },
      quiet('the import fails', () => world().finishImport({ ok: false, message: 'the trackers sheet is private.' })),
      { name: 'try again', act: () => click(button('Try again')) },
      quiet('the import works: the analysis runs', () => world().finishImport({ ok: true })),
    ],
  );

  add('no gate: the tracker source, imported', { live: { [S3]: mock }, playerSource: 'tracker', trackerReady: true, ...playersFor(mock) }, () => []);

  // ─── the analysis, then every tab ───

  add("the mock's bracket (four players, a match played), signed out: every tab", { ...local(mock), gated: true }, (world) => [
    quiet('the data arrives', () => world().release(), 'the analysis'),
    tab('Profile'),
    tab('Players'),
    tab('Bracket'),
    tab('Matches'),
    tab('Matchup'),
    { name: 'the title', act: (log) => log(`document.title ${document.title}`) },
  ]);

  add('23 players, a third played, signed in and found: every tab', local(third, { signedIn: 'member' }), () => [
    tab('Profile'),
    tab('Players'),
    tab('Bracket'),
    tab('Matches'),
    tab('Matchup'),
    tab('Overview'),
  ]);

  add('12 players, all played: how it ended', local(done), () => [tab('Bracket'), tab('Matches'), tab('Profile')]);

  add('16 players, none played', local(fresh), () => [tab('Bracket')]);

  // ─── each tab's controls and its links into the others ───

  add('overview: the full field, a matchup, a name', local(third), () => [
    quiet('the full field opens Profile', () => click(button('full field →'))),
    tab('Overview'),
    quiet('a matchup opens', () => click($('button[title="Open the matchup"]'))),
    tab('Overview'),
    quiet('a name opens Profile', () => click($('.wc-link[title="Open in the player explorer"]'))),
  ]);

  add('profile: pick a player, back to me, the route in the bracket, a match', local(third, { signedIn: 'member' }), () => [
    tab('Profile'),
    quiet('pick seed 5', () => choose($('select'), '4')),
    quiet('back to me', () => click(button('back to me'))),
    quiet('pick seed 9, then their route in the bracket', () => {
      choose($('select'), '8');
      click(buttonStarting('show their route in the bracket'));
    }),
    tab('Profile'),
    quiet('a step on the route opens the matchup', () => click($('tr[title="Open the matchup"]'))),
  ]);

  add('players: sort by each column, the other way, a player into Profile', local(third), () => {
    const sortable = () => $$('th').filter((t) => t.className.includes('cursor-pointer'));
    return [
      tab('Players'),
      ...[0, 1, 2, 3, 4, 5, 6, 7].map((i) => quiet(`sort by sortable column ${i + 1}`, () => click(sortable()[i] ?? null))),
      quiet('the last column again: the other way', () => click(sortable()[7] ?? null)),
      quiet('a player opens Profile', () => click($('tr[title="Open their profile"]'))),
    ];
  });

  add("bracket: trace a player's route, clear it, a box into the matchup", local(third), () => [
    tab('Bracket'),
    quiet('trace seed 6', () => choose(selectFirst("Trace a player's route…"), '5')),
    quiet('trace nobody', () => choose(selectFirst("Trace a player's route…"), '')),
    quiet('a box opens the matchup', () => click($('.tt-box[title="Open in Matches"]'))),
  ]);

  add('matches: the filters, a round, a search, a match into the matchup, and back to clear it', local(third), () => [
    tab('Matches'),
    quiet('ready', () => click(buttonStarting('Ready'))),
    quiet('played', () => click(buttonStarting('Played'))),
    quiet('later', () => click(buttonStarting('Later'))),
    quiet('all, and the first round', () => {
      click(buttonStarting('All'));
      choose(selectFirst('Every round'), '1');
    }),
    quiet('every round, and a search', () => {
      choose(selectFirst('Every round'), 'all');
      typeInto($('input[placeholder="Find a player or a match code…"]'), 'player-c');
    }),
    quiet('a search nobody matches', () => typeInto($('input[placeholder="Find a player or a match code…"]'), 'nobody')),
    quiet('a match opens the matchup', () => {
      typeInto($('input[placeholder="Find a player or a match code…"]'), '');
      click($('tr[title="Open the matchup"]'));
    }),
    tab('Matches'),
    quiet('clear the highlight', () => click(button('clear highlight'))),
  ]);

  add('matchup: both sides picked, the same player twice, open that match, compare anyone instead', local(third), () => [
    tab('Matchup'),
    quiet('seed 2 on the left', () => choose($$('select')[0], '1')),
    quiet('seed 4 (no tracker) on the right', () => choose($$('select')[1], '3')),
    quiet('seed 7 on the right', () => choose($$('select')[1], '6')),
    quiet('the same player on both sides', () => choose($$('select')[1], '1')),
    quiet('seed 23 on the right, then open that match', () => {
      choose($$('select')[1], '22');
      click(button('open that match'));
    }),
    quiet('compare anyone instead', () => click(button('compare anyone instead'))),
  ]);

  // ─── your run ───

  add('your run, signed out: sign in, and the run is found', local(third), (world) => [
    quiet('sign in with Discord', () => click(button('Sign in with Discord'))),
    quiet('signed in as player-a', () => world().signIn('owner')),
  ]);

  add("your run, signed in but not in the draw: follow someone, then I'm not in this one", local(mock, { signedIn: 'host' }), () => [
    quiet('follow player-c', () => choose(selectFirst('Pick a player to follow…'), 'player-c')),
    quiet('follow someone else', () => click(button('follow someone else'))),
    quiet("I'm not in this one", () => click(button("I'm not in this one"))),
  ]);

  add('your run, signed in and found: not you, pick another, close', local(third, { signedIn: 'owner' }), () => [
    quiet('not you?', () => click(button('not you?'))),
    quiet('pick player-d', () => {
      const s = $$('select').find((x) => (x as HTMLSelectElement).value === 'player-a');
      choose(s, 'player-d');
    }),
    quiet('follow someone else, then close', () => {
      click(button('follow someone else'));
      click(button('close'));
    }),
  ]);

  // ─── setup and player matching ───

  add('setup: the roster, a match by hand (search, pick), clear, auto, refresh from Challonge', local(third, { signedIn: 'member' }), () => [
    // The smallest tab underneath: every override re-runs the analysis.
    tab('Matchup'),
    quiet('open the setup', () => click(buttonStarting('Setup & player matching'))),
    quiet('change the first player: a search', () => {
      click(button('change'));
      typeInto($('input[placeholder="Search tracker players…"]'), 'player-z');
    }),
    quiet('pick player-zz', () => click($$('button').find((b) => b.textContent?.trim().startsWith('player-zz')) ?? null)),
    quiet('another: a search nobody matches, then close', () => {
      click($$('button').filter((b) => b.textContent?.trim() === 'change')[1] ?? null);
      typeInto($('input[placeholder="Search tracker players…"]'), 'nobody at all');
    }),
    quiet('close it', () => click(button('close'))),
    quiet('clear a match', () => click(button('clear'))),
    quiet('auto for a player with none', () => click(button('auto'))),
    quiet('refresh from Challonge', () => click(button('Refresh from Challonge'))),
    quiet('close the setup', () => click(buttonStarting('Setup & player matching'))),
  ]);

  add('setup, signed out: no alias map, so player-bee is only a fuzzy match', local(mock), () => [
    quiet('open the setup', () => click(buttonStarting('Setup & player matching'))),
  ]);

  add('no player data: the setup says where to import it', { ...local(mock), users: [], points: {} }, () => [
    quiet('open the setup', () => click(buttonStarting('Setup & player matching'))),
  ]);

  add('each setting changed and stored (possible targets, re-draws), each re-runs', local(mock), () => [
    quiet('open the setup', () => click(buttonStarting('Setup & player matching'))),
    quiet('2,500 possible targets', () => choose(selectLabelled('Possible targets'), '2500')),
    quiet('500 re-draws', () => choose(selectLabelled('Draw-luck re-draws'), '500')),
  ]);

  add(
    "stored settings that are no number fall back (Challonge can't be reached, so nothing runs)",
    { ...local(mock), challongeDown: true, seed: { tpg_tt_poolsize: 'abc', tpg_tt_redraws: '-5' } },
    () => [quiet('open the setup', () => click(buttonStarting('Setup & player matching')))],
  );

  // ─── Challonge, the snapshot, the seasons ───

  add(
    "Challonge can't be reached: the Worker's snapshot (an offline copy), then try live",
    { ...local(mock), challongeDown: true, snapshots: { [S3]: { ...mock, fetchedAt: CLOCK - 86_400_000 } } },
    (world) => [
      quiet('Challonge is back: try live', () => {
        world().setChallongeDown(false);
        click(button('Try live'));
      }),
    ],
  );

  add("Challonge and the snapshot both can't be reached: the error, then a retry that works", { ...local(mock), challongeDown: true }, (world) => [
    quiet('retry', () => {
      world().setChallongeDown(false);
      click(button('Retry'));
    }),
  ]);

  add('the season switcher: S2, then S3; the URL and the stored season follow', { ...local(mock), live: { [S3]: mock, [S2]: mockComplete } }, () => [
    logLocation('where it opened'),
    quiet('S2', () => click(button('S2'))),
    logLocation('where S2 is'),
    quiet('S3', () => click(button('S3'))),
    logLocation('where S3 is'),
  ]);

  add('the URL picks the season (?t=tpgtournament2)', { ...local(done), live: { [S3]: mock, [S2]: done }, url: `/closest/tournament?t=${S2}` }, () => [
    logLocation('where it is'),
  ]);

  add(
    "a stored season wins over a ?t= the registry doesn't know",
    { ...local(done), live: { [S3]: mock, [S2]: done }, url: '/closest/tournament?t=not-a-season', seed: { ...SMALL, tpg_tt_slug: S2 } },
    () => [logLocation('where it is')],
  );

  return out;
}
