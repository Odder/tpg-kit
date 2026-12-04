// The equivalence cases for the tracker's Explorer (/tracker/explore): one query over every tracked
// submission, by player, by game and by area; the card the panel shows when the query comes down to one
// round, one player, a pair or a spot; the lists; the map's dots, menu and highlights; the CSV of what
// you're looking at; the phone's sheet; and the states around the data (none, countries loading or
// unavailable, an index from before round details). explorer.equivalence.test.tsx plays them on the
// page. The map is the probe
// (map-probe.test-utils.tsx): its props go into the frames, the layers' calls into the log, and the
// tile client's calls are logged by the world.
//
// The data is a synthetic tracker index (@tpg-kit/explorer's golden generator: players
// player-<letters>, games "Game <LETTERS>"), the countries @tpg-kit/explorer's made-up lookup.
import { olderIndex, syntheticIndex } from '../../../packages/explorer/src/golden.test-utils';
import { $, type Case, click, type Step, typeInto } from '../../../tooling/vitest/equiv.test-utils';
import { button, find, type Kit, logLocation, logTitle, now, pageCase, step, titled } from './cases.test-utils';
import { clickMap, closeMenu, menuAction, moveMap, offDots, onDot, tilesIn } from './map-probe.test-utils';
import { readBlob, type Setup, type World } from './tracker.world.test-utils';

/** The tracker index: 10 players, 3 games of up to 2 seasons and 4 rounds, most submissions ranked. */
export const INDEX = syntheticIndex({ seed: 64, players: 10, games: 3, seasons: 2, rounds: 4, ranked: 0.6, turnout: 0.7 });
/** The two players who submitted most (by display name and handle). */
const [TOP, SECOND] = [...INDEX.users].sort((a, b) => b.n - a.n || a.h.localeCompare(b.h));

const at = (query = '') => `/tracker/explore${query}`;
const search = () => $('input[placeholder="Search players, games or places"]');
/** The search dropdown's row whose label is these words (or, `first`, the first row whose label holds them). */
function row(label: string, first = false): HTMLElement {
  if (!first) return find('div.group div.text-sm', label).closest('div.group') as HTMLElement;
  const all = [...document.querySelectorAll('div.group div.text-sm')].filter((e) => (e.textContent ?? '').includes(label));
  if (!all.length) throw new Error(`no row holds "${label}"`);
  return all[0].closest('div.group') as HTMLElement;
}
/** Type into the search, then pick the dropdown's row with this label. */
const pick = (typed: string, label: string, first = false): Step[] => [
  now(`type "${typed}"`, () => typeInto(search(), typed)),
  step(`pick "${label}"`, () => click(row(label, first))),
];
const tab = (label: string) => step(`the ${label} list`, () => click(find('button[role="tab"]', label)));
const panelButton = (title: string) => step(title, () => click(titled(title)));

export function cases(k: Kit): Case[] {
  const out: Case[] = [];
  const add = (id: string, setup: Setup & { url: string }, steps: (world: () => World) => Step[], extra: Partial<Case> = {}) =>
    out.push(pageCase(k, 'TrackerExplorer', id, setup, steps, extra));

  // ─── around the data ───

  add('no tracker data yet: where to import it', { url: at() }, () => [logTitle()]);

  add('an index from before round details: the note to re-import', { url: at(), index: olderIndex(), places: 'unavailable' }, () => [tab('Places')]);

  add('the countries take a while, then come in', { url: at('?l=places'), index: INDEX, places: 'held' }, (world) => [
    tab('Players'),
    step('the countries are in', () => world().letPlacesIn()),
    tab('Places'),
  ]);

  // ─── everything, listed three ways ───

  add('everything: the players, sorted; the games, opened; the places; the panel folded and shared', { url: at(), index: INDEX }, () => [
    logTitle(),
    step('sort by median', () => click(titled('Sort by median distance to the target'))),
    step('sort by rounds', () => click(titled('Sort by rounds played'))),
    tab('Games'),
    step('open the first game', () => click(document.querySelectorAll('button[aria-label="Expand"]')[0]!)),
    step('open its first season', () => click(document.querySelectorAll('button[aria-label="Expand"]')[0]!)),
    step('close the game', () => click(document.querySelectorAll('button[aria-label="Collapse"]')[0]!)),
    tab('Places'),
    panelButton('Hide the results'),
    panelButton('Show the results'),
    now('copy a link to this view', () => click(titled('Copy a link to this view'))),
    step('the toast goes', () => {}),
    logLocation(),
  ]);

  add('coloured by placing, and the submissions hidden from the layer menu', { url: at('?c=placing'), index: INDEX }, () => [
    step('open the display options', () => click(titled('Display options'))),
    step('the submissions layer settings', () => click(titled('Layer settings'))),
    step('the colour: by round', () => {
      const select = document.querySelector('select') as HTMLSelectElement;
      select.value = 'round';
      select.dispatchEvent(new Event('change', { bubbles: true }));
    }),
    step('hide the submissions', () => click(document.querySelector('input.sr-only[type="checkbox"]'))),
    step('show them again', () => click(document.querySelector('input.sr-only[type="checkbox"]'))),
    logLocation(),
  ]);

  // ─── by player ───

  add('a query by player: the search, their card, a country, a re-used spot, the proximity link', { url: at(), index: INDEX }, () => [
    ...pick(TOP.d.slice(0, 8), TOP.d),
    logLocation(),
    step('hover their first country', () => {
      const row = document.querySelector('button[title*=" Show only "]');
      row?.dispatchEvent(new MouseEvent('mouseover', { bubbles: true }));
      row?.dispatchEvent(new MouseEvent('mouseenter'));
    }),
    step('leave it', () => document.querySelector('button[title*=" Show only "]')?.dispatchEvent(new MouseEvent('mouseleave'))),
    step('their most re-used spot', () => click(find('span', 'Most re-used spots').closest('div.pt-2')!.querySelector('button'))),
    step('copy its coordinates', () => click(titled('Copy the coordinates'))),
    step('back to all their games', () => click(titled('Back to all their games'))),
    step('their first game', () => click(find('span', 'Games').closest('div.pt-2')!.querySelector('button'))),
    step('their first round there', () => click(find('span', 'Rounds').closest('div.pt-2')!.querySelector('button'))),
    logLocation(),
  ]);

  add('a pair: two players head to head, from the compare button and the search', { url: at(), index: INDEX }, () => [
    step(`look at ${TOP.d}`, () => click(titled(`Look at ${TOP.d}`))),
    step('back up', () => click(document.querySelector('button[title^="Back to "]'))),
    step(`compare: add ${TOP.d}`, () => click(titled(`Compare: add ${TOP.d}`))),
    ...pick(SECOND.d, SECOND.d),
    logLocation(),
    step('their first round together', () => click(find('span', 'Rounds together').closest('div.pt-2')!.querySelector('button'))),
    step(`remove ${SECOND.d}`, () => click(titled(`Remove ${SECOND.d}`))),
    step('clear the query', () => click(button('Clear'))),
    logLocation(),
  ]);

  // ─── by game ───

  add('a query by game: a game, a season, a round; the round card; the next round; the standings copied', { url: at('?l=games'), index: INDEX }, () => [
    step('only the first game', () => click(document.querySelector('button[title^="Only Game "]'))),
    logLocation(),
    step('only its first season', () => click(document.querySelectorAll('button[title^="Only "]')[1]!)),
    step('its first round', () => click(document.querySelector('button.pl-12'))),
    logLocation(),
    step('the next round', () => click(titled('Next round'))),
    step('the previous round', () => click(titled('Previous round'))),
    now('copy the standings', () => click(titled('Copy the standings'))),
    step('pick the winner', () => click(find('span', 'Standings').closest('div.pt-2')!.querySelector('button'))),
    step('the strip: every round its spot was used in', () => {
      const more = document.querySelector('button[title="Every round this spot was used in"]');
      if (more) click(more);
    }),
    step('back up a level', () => click(document.querySelector('button[title^="Back to "]'))),
    step('back up again', () => click(document.querySelector('button[title^="Back to "]'))),
    logLocation(),
  ]);

  add('the search finds games: "game a", then a season of it', { url: at(), index: INDEX }, () => [
    now('the empty search: the most played', () => click(search())),
    ...pick('game a', 'Game A'),
    ...pick('game a 2', 'Game A › Season 2'),
    now('nothing matches', () => typeInto(search(), 'zz qq')),
    logLocation(),
  ]);

  // ─── by area ───

  add('a query by area: a country, a circle from the menu, its radius, the map view', { url: at(), index: INDEX }, () => [
    ...pick('country', 'Country', true),
    logLocation(),
    step('remove the country', () => click(document.querySelector('button[title^="Remove "]'))),
    step('explore around a spot from the map menu', () => menuAction('Explore around here', { lat: INDEX.users[0].p[0][0], lng: INDEX.users[0].p[0][1] })),
    logLocation(),
    step('a wider radius', () => {
      const select = titled('Radius') as HTMLSelectElement;
      select.value = '500';
      select.dispatchEvent(new Event('change', { bubbles: true }));
    }),
    step('a player most often here', () => click(find('span', 'Most submissions here').closest('div.pt-2')!.querySelector('button'))),
    logLocation(),
    step('clear', () => click(button('Clear'))),
    step('the map moves', () => moveMap({ centre: { lat: 30, lng: 20 }, zoom: 4, west: -10, south: 5, east: 50, north: 55 })),
    ...pick('', 'This map view'),
    logLocation(),
    step('the map moves again', () => moveMap({ centre: { lat: 0, lng: 0 }, zoom: 2, west: -170, south: -60, east: 170, north: 70 })),
    step('update the view', () => click(titled('Use the map as it is now'))),
    logLocation(),
    ...pick('12.5 -40.25', 'Around', true),
    logLocation(),
  ]);

  // ─── the map ───

  add("the map's dots: hover one, click one, right-click one and look at its player", { url: at(), index: INDEX }, () => [
    step("the new paint's tiles are in", () => tilesIn('explorer-submissions-b')),
    step('hover a dot', () => onDot('mousemove', 3)),
    step('off the dots', () => offDots()),
    step('click a dot', () => onDot('click', 5)),
    step('open its round from the strip', () => click(titled('Open this round'))),
    step('right-click a dot', () => onDot('contextmenu', 7)),
    step('look at its player from the menu', () => menuAction('Look at ', { lat: 0, lng: 0 })),
    step('close the menu', () => closeMenu()),
    step('click a dot again', () => onDot('click', 2)),
    step('click the map off the dots: the pick goes', () => clickMap({ lat: 1, lng: 2 })),
    logLocation(),
  ]);

  // ─── the CSV ───

  add("a CSV of what you're looking at", { url: at(), index: INDEX }, () => [
    ...pick(TOP.d.slice(0, 8), TOP.d),
    now('download', () => click(document.querySelector('button[title^="Download these "]'))),
    {
      name: 'the CSV, read back',
      act: async (log) => {
        log(`blob:case/1: ${await readBlob('blob:case/1')}`);
      },
    },
    step('the toast goes', () => {}),
  ]);

  add('a CSV of everything, asked for while the countries are still coming in: it waits for them', { url: at(), index: INDEX, places: 'held' }, (world) => [
    now('download', () => click(document.querySelector('button[title^="Download these "]'))),
    step('the countries are in', () => world().letPlacesIn()),
  ]);

  // ─── phone ───

  add(
    'on a phone: the search on top, the results in a sheet',
    { url: at(`?p=${TOP.h}`), index: INDEX },
    () => [
      step('open the sheet', () => click(document.querySelector('button[aria-label="Show the results"]'))),
      step('close the sheet', () => click(document.querySelector('button[aria-label="Hide the results"]'))),
    ],
    { viewport: 'phone' },
  );

  return out;
}
