// The equivalence cases for the tracker's Settings page (`tracker:settings`, D45): before an
// import (the servers and games loading, the sign-in gate in front of the community trackers in all
// three states, the selection), during one (every phase, a cancel, a failure), after one (the
// dataset, the exports, the player source, the background refresh) and cleared.
// settings.equivalence.test.tsx plays them on the page. The world is tracker.world.test-utils.ts.
import type { ImportMeta } from '@tpg-kit/tracker';
import { syntheticIndex } from '../../../packages/explorer/src/golden.test-utils';
import { type Case, click, type Step, typeInto } from '../../../tooling/vitest/equiv.test-utils';
import { button, CLOCK, checkbox, find, type Kit, logTitle, now, pageCase, step } from './cases.test-utils';
import { confirmAnswer, readBlob, type Setup, type World } from './tracker.world.test-utils';

const HOUR = 60 * 60 * 1000;

/** The dataset an import brings: a synthetic tracker index (@tpg-kit/explorer's golden generator). */
export const INDEX = syntheticIndex({ seed: 61, players: 9, games: 3, seasons: 2, rounds: 3 });

const guesses = INDEX.users.reduce((n, u) => n + u.n, 0);
export const META: ImportMeta = {
  sheetUrl: 'https://sheets.example.invalid/trackers',
  importedAt: CLOCK - 2 * HOUR,
  durationMs: 83_400,
  trackerCount: 12,
  fetchedCount: 11,
  failedCount: 1,
  guessCount: guesses,
  answerCount: 24,
  userCount: INDEX.users.length,
  gameCount: INDEX.games.length,
  official: { games: 3, rounds: 27, guesses: 1234, failedRounds: 2 },
};
/** An import with no official games and nothing failed, quick. */
const PLAIN_META: ImportMeta = { ...META, failedCount: 0, fetchedCount: 12, durationMs: 41_900, official: undefined };

const URL = '/tracker/settings';
/** A list on the page (Discord servers, Games, Official TPG API): its heading's block. */
const list = (title: string) => find('span', title, { prefix: true }).closest('div')!.parentElement!;
/** The downloads, read back: their bytes' count and digest. */
const logDownloads = (from: number, to: number) => ({
  name: 'the downloads, read back',
  act: async (log: (s: string) => void) => {
    for (let n = from; n <= to; n++) log(`blob:case/${n}: ${await readBlob(`blob:case/${n}`)}`);
  },
});

export function cases(k: Kit): Case[] {
  const out: Case[] = [];
  const add = (id: string, setup: Setup, steps: (world: () => World) => Step[]) => out.push(pageCase(k, 'TrackerSettings', id, { url: URL, ...setup }, steps));

  // ─── before an import ───

  add(
    'before an import, signed out: the servers and games load; the community trackers wait behind the sign-in',
    { facets: 'ask', signedIn: 'out' },
    (world) => [
      logTitle(),
      now('load the servers and games', () => click(button('Load servers & games'))),
      step('they arrive', () => world().deliverFacets({ ok: true })),
      step("the gate's Discord sign-in", () => click(button('Continue with Discord'))),
    ],
  );

  add("the servers and games don't load, then do", { facets: 'ask', signedIn: 'servers' }, (world) => [
    now('load the servers and games', () => click(button('Load servers & games'))),
    step('the sheet is private', () => world().deliverFacets({ ok: false, message: 'The trackers sheet is not public.' })),
    now('try again', () => click(button('Load servers & games'))),
    step('they arrive', () => world().deliverFacets({ ok: true })),
  ]);

  add('signed in without the servers scope: the gate asks you to reconnect', { signedIn: 'noScope' }, (world) => [
    step('reconnect', () => click(button('Reconnect Discord'))),
    step('signed in with your servers', () => world().setSignIn('servers')),
    step('signed out', () => world().setSignIn('out')),
  ]);

  add('signed in with your servers: the servers, the games, the filter, the official games and the sheet', { signedIn: 'servers' }, () => [
    step('leave SERVER-B out', () => click(checkbox('SERVER-B', list('Discord servers')))),
    step('no servers', () => click(button('None', { within: list('Discord servers') }))),
    step('every server', () => click(button('All', { within: list('Discord servers') }))),
    step('filter the games: "b"', () => typeInto(list('Games').querySelector('input[type="text"]'), 'b')),
    step('filter the games: "zz"', () => typeInto(list('Games').querySelector('input[type="text"]'), 'zz')),
    step('clear the filter', () => typeInto(list('Games').querySelector('input[type="text"]'), '')),
    step('leave Game A out', () => click(checkbox('Game A', list('Games')))),
    step('no games', () => click(button('None', { within: list('Games') }))),
    step('every game', () => click(button('All', { within: list('Games') }))),
    step('leave an official game out', () => click(checkbox('Official Gauntlet', list('Official TPG API')))),
    step('no official games', () => click(button('None', { within: list('Official TPG API') }))),
    step('every official game', () => click(button('All', { within: list('Official TPG API') }))),
    step('reload the sheet', () => click(button('Reload'))),
    step('another trackers sheet', () =>
      typeInto(document.querySelector('input[placeholder^="https://docs.google.com"]'), 'https://sheets.example.invalid/other'),
    ),
  ]);

  add("nothing selected: the import can't start", { signedIn: 'servers', official: [] }, () => [
    step('no servers', () => click(button('None', { within: list('Discord servers') }))),
    step('a server again', () => click(checkbox('SERVER-A', list('Discord servers')))),
  ]);

  add('signed out with no official games: only the gate', { signedIn: 'out', official: null }, () => []);

  // ─── during an import ───

  add('an import from start to finish: the sheet, the maps, the index, saving, done', { signedIn: 'servers' }, (world) => [
    step('start the import', () => click(button('Start import'))),
    step('the maps: 4 of 12', () => world().setProgress({ phase: 'fetching', total: 12, completed: 4, failed: 0, rows: 1234 })),
    step('the maps: 9 of 12, one failed', () => world().setProgress({ phase: 'fetching', total: 12, completed: 9, failed: 1, rows: 4321 })),
    step('the maps: a message instead of the count', () =>
      world().setProgress({ phase: 'fetching', total: 12, completed: 11, failed: 1, rows: 5000, message: 'Fetching the official games…' }),
    ),
    step('building the index', () => world().setProgress({ phase: 'building', total: 12, completed: 12, failed: 1, rows: 5100 })),
    step('saving', () => world().setProgress({ phase: 'saving', total: 12, completed: 12, failed: 1, rows: 5100 })),
    step('done', () => world().finishImport({ ok: true, index: INDEX, meta: META })),
  ]);

  add('an import, cancelled', { signedIn: 'servers' }, (world) => [
    step('start the import', () => click(button('Start import'))),
    step('the maps: 2 of 12', () => world().setProgress({ phase: 'fetching', total: 12, completed: 2, failed: 0, rows: 300 })),
    step('cancel', () => click(button('Cancel'))),
  ]);

  add('an import that fails, then a re-import that works', { signedIn: 'servers', meta: PLAIN_META, index: INDEX }, (world) => [
    step('re-import', () => click(button('Re-import'))),
    step('it fails', () => world().finishImport({ ok: false, message: 'Could not read the trackers sheet.' })),
    step('re-import again', () => click(button('Re-import'))),
    step('done', () => world().finishImport({ ok: true, index: INDEX, meta: PLAIN_META })),
  ]);

  // ─── after an import ───

  add(
    'after an import: the dataset, the official API, the exports, the player source, the background refresh',
    { signedIn: 'servers', meta: META, index: INDEX, aliases: { [INDEX.users[0].h]: [INDEX.users[1].h] } },
    () => [
      step('use it for player search', () => click(button('Use this dataset for player search'))),
      step('export the CSVs', () => click(button('Export CSVs (.zip)'))),
      step('export the GeoJSON', () => click(button('Export GeoJSON'))),
      step('export TPG STD', () => click(button('Export TPG STD (.zip)'))),
      logDownloads(1, 3),
      step('keep it up to date', () => click(checkbox('Keep this up to date automatically'))),
      step('not any more', () => click(checkbox('Keep this up to date automatically'))),
    ],
  );

  add(
    'after an import with nothing failed, already the player source, kept up to date',
    { signedIn: 'servers', meta: PLAIN_META, index: INDEX, playerSource: 'tracker', autoUpdate: true },
    () => [],
  );

  add('cleared: no, then yes', { signedIn: 'servers', meta: META, index: INDEX }, () => [
    step('clear: not sure', () => click(button('Clear dataset'))),
    step('clear: yes', () => {
      confirmAnswer(true);
      click(button('Clear dataset'));
    }),
  ]);

  add(
    "a dataset gone stale while you're signed out: the paused notice",
    { signedIn: 'out', meta: { ...PLAIN_META, importedAt: CLOCK - 3 * 24 * HOUR }, index: INDEX },
    (world) => [
      step("the notice's sign-in", () => click(button('Sign in', { within: document.querySelector('[role="status"]') }))),
      step('signed in with your servers: the notice goes', () => world().setSignIn('servers')),
    ],
  );

  return out;
}
