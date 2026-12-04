// The equivalence cases for the tracker's Aliases page. The page reads the tracker's own aliases
// (handles merged into one person) and nothing of the sign-in: it has no gate and reads no auth, so it
// is recorded signed out and signed in, the same page either way. aliases.equivalence.test.tsx plays
// them on the page. The world is tracker.world.test-utils.ts.
import { type AliasMap, buildIndex, type ImportRow } from '@tpg-kit/tracker';
import { rng } from '../../../packages/explorer/src/golden.test-utils';
import { type Case, click, type Step } from '../../../tooling/vitest/equiv.test-utils';
import { button, find, type Kit, logTitle, pageCase, step, titled } from './cases.test-utils';
import type { Setup, World } from './tracker.world.test-utils';

/**
 * Synthetic handles, each person under the spellings the scan groups: a digit suffix (player-alpha2),
 * a typo (player-bravoo), a short tag (player-charliedk) and decoration (player-delta★); the others
 * stand alone. Each submits a number of times of its own, from a seeded generator.
 */
const HANDLES: [string, number][] = [
  ['player-alpha', 9],
  ['player-alpha2', 3],
  ['player-alpha77', 1],
  ['player-bravo', 7],
  ['player-bravoo', 2],
  ['player-charlie', 6],
  ['player-charliedk', 4],
  ['player-delta', 5],
  ['player-delta★', 2],
  ['player-echo', 4],
  ['player-foxtrot', 3],
  ['player-golf', 2],
  ['player-hotel', 8],
  ['player-india', 1],
];
function rows(): ImportRow[] {
  const r = rng(63);
  const out: ImportRow[] = [];
  for (const [username, n] of HANDLES)
    for (let k = 0; k < n; k++)
      out.push({
        game: 'Game A',
        season: '1',
        round: String(k + 1),
        type: 'guess',
        username,
        lat: r() * 120 - 60,
        lng: r() * 360 - 180,
        distance: '',
        rank: '',
        source_mid: 'mid-a',
        discord_server: 'SERVER-A',
      });
  return out;
}
export const INDEX = buildIndex(rows());
const h = (name: string) => INDEX.users.find((u) => u.d === name)!.h;
/** Two groups whose handles are in the index, and one whose canonical isn't (shown by its handle). */
export const GROUPS: AliasMap = {
  [h('player-echo')]: [h('player-foxtrot'), h('player-golf')],
  [h('player-hotel')]: [h('player-india')],
  'player-gone': [h('player-alpha77')],
};

const URL = '/tracker/aliases';
/** An alias group's card, by its name. */
const group = (name: string) => find('div.text-sm.font-medium', name).closest('div.rounded-lg') as HTMLElement;

export function cases(k: Kit): Case[] {
  const out: Case[] = [];
  const add = (id: string, setup: Setup, steps: (world: () => World) => Step[]) => out.push(pageCase(k, 'TrackerAliases', id, { url: URL, ...setup }, steps));

  add('no dataset yet, signed out: nothing to scan', { signedIn: 'out' }, (world) => [
    logTitle(),
    step('signed in: the same page', () => world().setSignIn('servers')),
  ]);

  add('alias groups, signed out, then signed in, then out again: the same page', { index: INDEX, aliases: GROUPS, signedIn: 'out' }, (world) => [
    step('signed in with your servers', () => world().setSignIn('servers')),
    step('signed in without the servers scope', () => world().setSignIn('noScope')),
    step('signed out', () => world().setSignIn('out')),
  ]);

  add('alias groups with no dataset: the handles as they are, no counts', { aliases: GROUPS }, () => []);

  add('scan: merge one, dismiss one, merge the rest, scan again', { index: INDEX, signedIn: 'servers' }, () => [
    step('scan', () => click(button('Scan for likely aliases'))),
    step('merge the first', () => click(document.querySelector('div.mt-3.space-y-2 button.text-accent-purple'))),
    step('dismiss the next', () => click(button('Dismiss', { within: document.querySelector('div.mt-3.space-y-2 > div') }))),
    step('merge the rest', () => click(button('Merge all', { prefix: true }))),
    step('scan again: nothing left', () => click(button('Scan for likely aliases'))),
  ]);

  add('remove an alias, then a whole group', { index: INDEX, aliases: GROUPS, signedIn: 'out' }, () => [
    step('remove player-golf from its group', () => click([...group('player-echo').querySelectorAll('button[title="Remove this alias"]')][1])),
    step('remove a whole group', () => click(titled('Remove the whole group', group('player-hotel')))),
    step('remove the last alias of the handle-only group', () => click(titled('Remove this alias', group('player-gone')))),
  ]);

  return out;
}
