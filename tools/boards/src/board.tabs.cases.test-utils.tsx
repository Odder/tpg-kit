// The tabs' cases: the board's Scoring tab (its rules, the fine print and the sandbox), the Map tab and
// its map, the 5K tracker and Head to head, played on the page (board.tabs.equivalence.test.tsx), over
// the board cases' world (boards.world.test-utils.ts), with the map as a probe (map-probe.test-utils.tsx).
// The boards: the board cases' scored-cup (the default formula with a hand-given bonus, one row the
// host changed by hand, a Fair
// Draw round), gauntlet-cup (a gauntlet in play) and land-cup (a formula that reads isLand), and
// atlas-cup, added here: rules changed after round 1, a typed bonus and dense ties, a point, a line
// and a ring round and one at sea, a "score as" ruling, and 5Ks in three countries and at sea.
import type { SnapshotScoring } from '@tpg-kit/board';
import { getDestination } from '@tpg-kit/geo';
import { DEFAULT_FORMULA } from '@tpg-kit/scoring';
import type { Case, Log } from '../../../tooling/vitest/equiv.test-utils';
import { GAUNTLET, LAND, SCORED } from './board.cases.test-utils';
import { AT_SEA, type BoardSpec, LONDON, PARIS, patchBoard, POOL_SEEDS, ROME, rules, withBoards } from './boards.world.test-utils';
import { button, find, go, hover, keyOn, type Kit, logLocation, now, one, pageCase, press, step } from './cases.test-utils';
import { callMap, clickBare, clickFeature, dragMarker } from './map-probe.test-utils';

const round4 = (c: { lat: number; lng: number }) => ({ lat: Math.round(c.lat * 1e4) / 1e4, lng: Math.round(c.lng * 1e4) / 1e4 });
const near = (c: { lat: number; lng: number }, dLat: number, dLng: number) => round4({ lat: c.lat + dLat, lng: c.lng + dLng });

/** Round 1's rules on atlas-cup, before the host changed them: distance alone. */
const DISTANCE_ONLY = rules([{ id: 'dist', kind: 'distance', enabled: true, maxPoints: 10000, zeroKm: 20000 }]);
/** The rules from round 2: the default formula with a typed style bonus, and ties within half a kilometre, dense. */
const ATLAS_RULES: SnapshotScoring = {
  ...rules([
    ...DEFAULT_FORMULA.terms,
    { id: 'style', kind: 'review', enabled: true, control: 'amount', op: 'add', label: 'Style points', note: 'Up to 300 for a well-framed photo.' },
  ]),
  ties: { mode: 'dense', tolerance: 0.5, unit: 'km' },
};
/** A line south-east out of Rome, and a ring round London. */
const APPIA_END = { lat: 41.75, lng: 12.65 };
const RING_KM = 25;

/** A finished board across the target modes, with 5Ks in France, Italy, the United Kingdom and at sea. */
export const ATLAS: BoardSpec = {
  slug: 'atlas-cup',
  title: 'Atlas Cup',
  status: 'final',
  rules: ATLAS_RULES,
  earlier: [{ rules: DISTANCE_ONLY, rounds: [1] }],
  rounds: [
    {
      name: 'Left bank',
      target: PARIS,
      location: 'Paris',
      entries: [
        { name: 'player-a', at: near(PARIS, 0.0003, 0.0002) },
        { name: 'player-b', at: near(PARIS, 0.0005, -0.0004) },
        { name: 'player-c', at: near(PARIS, 0.4, 0.3) },
        // The host scored player-d from the tower the photo was taken from, not where it was posted.
        { name: 'player-d', at: near(PARIS, 1.2, 0.8), scoredAt: near(PARIS, 0.05, 0.05), scoreAs: { note: 'Taken from the tower' } },
      ],
    },
    {
      name: 'Via Appia',
      target: ROME,
      lineEnd: APPIA_END,
      entries: [
        { name: 'player-c', at: near(ROME, 0.0004, 0) },
        { name: 'player-a', at: near(ROME, -0.2, 0.3), marks: { style: 150 } },
        { name: 'player-b', at: near(ROME, 0.6, -0.5) },
        { name: 'player-d', at: near(ROME, 1.5, 1.0) },
      ],
    },
    {
      name: 'Ring road',
      target: LONDON,
      radius: RING_KM,
      location: 'London',
      entries: [
        { name: 'player-b', at: round4(getDestination(LONDON, RING_KM + 0.04, 0)) },
        { name: 'player-d', at: round4(getDestination(LONDON, RING_KM + 0.07, 90)) },
        { name: 'player-a', at: near(LONDON, 0.5, 0.5), marks: { style: 300 } },
        { name: 'player-c', at: near(LONDON, -1.0, 1.5) },
      ],
    },
    {
      name: 'Mid-Atlantic',
      target: AT_SEA,
      entries: [
        { name: 'player-d', at: near(AT_SEA, 0.0004, 0.0003) },
        { name: 'player-a', at: near(AT_SEA, 0.5, -0.5) },
        { name: 'player-b', at: near(AT_SEA, -1.0, 1.0) },
      ],
    },
  ],
  extra: { poolSeeds: POOL_SEEDS },
};

const boardsUp = withBoards(SCORED, GAUNTLET, LAND, ATLAS);
/** Every point the land board's submissions sit at: what the land check needs to answer. */
const LAND_POINTS = LAND.rounds.flatMap((r) => r.entries.map((e) => e.at));

// ─── what a person does with the sandbox's fields ───

/** A value typed into a field and committed (the change the sandbox listens for). */
function change(e: HTMLElement, value: string): void {
  (e as HTMLInputElement | HTMLSelectElement).value = value;
  e.dispatchEvent(new Event('change', { bubbles: true }));
}
/** Typing into a field (an input event). */
function typeIn(e: HTMLElement, value: string): void {
  (e as HTMLInputElement).value = value;
  e.dispatchEvent(new Event('input', { bubbles: true }));
}
/** A checkbox ticked or cleared. */
function tick(e: HTMLElement, on: boolean): void {
  (e as HTMLInputElement).checked = on;
  e.dispatchEvent(new Event('change', { bubbles: true }));
}
/** The mouse over an element, or off it (mouseenter / mouseleave). */
function mouse(e: Element, type: 'mouseenter' | 'mouseleave'): void {
  e.dispatchEvent(new MouseEvent(type));
}
/** The sandbox's name field holding this name (a field's value isn't an attribute: found by its value). */
function nameField(name: string): HTMLElement {
  const all = [...document.querySelectorAll<HTMLInputElement>('input[aria-label="Player name"]')].filter((i) => i.value === name);
  if (all.length !== 1) throw new Error(`${all.length} name fields hold ${JSON.stringify(name)}`);
  return all[0];
}
/** What the sandbox's fields hold (values and ticks aren't attributes, so the frame doesn't show them): one line each. */
function logFields(log: Log): void {
  const select = document.querySelector<HTMLSelectElement>('.lb-sc-select');
  if (select) log(`field start-from = ${select.value}`);
  for (const i of document.querySelectorAll<HTMLInputElement>('.lb-sc-table input')) {
    const label = i.getAttribute('aria-label') ?? i.closest('td')?.querySelector('.lb-sc-mlabel')?.textContent ?? '?';
    log(`field ${label} = ${i.type === 'checkbox' ? (i.checked ? 'ticked' : 'clear') : JSON.stringify(i.value)}`);
  }
}
const fields = (name = 'what the fields hold'): ReturnType<typeof step> => step(name, logFields);

/** The Map tab's field row for a player (its words start with the place, then the name). */
function fieldRow(name: string): HTMLElement {
  const row = [...document.querySelectorAll<HTMLElement>('.lb-fieldrow')].find((e) => (e.textContent ?? '').replace(/^\s*\d+\s*/, '').startsWith(name));
  if (!row) throw new Error(`no field row for ${name}`);
  return row;
}

/** A country chip under the 5K tracker, by its name (its words start with the flag). */
function countryChip(label: string): HTMLElement {
  const chip = [...document.querySelectorAll<HTMLElement>('.lb-5k-geo')].find((e) => e.querySelector('.lb-5k-geo-name')?.textContent === label);
  if (!chip) throw new Error(`no country chip ${label}`);
  return chip;
}

/** The sandbox starts from this round (or the examples). */
const startFrom = (value: string) => () => change(one('.lb-sc-select'), value);
/** A tab of the board, by its words in the tab bar. */
const tab = (label: string) => button(label, { within: one('.lb-tabs') });

export function tabCases(k: Kit): Case[] {
  return [
    // ─── the Scoring tab: the rules ───
    pageCase(
      k,
      'scored-cup: the Scoring tab: the equation, each rule with its picture, the fine print',
      { url: '/leaderboard/scored-cup/scoring', edit: boardsUp },
      () => [
        step('Try it ↓', () => press(button('Try it ↓'))),
        step('the equation’s second rule', () => press(one('.lb-sc-eq-term', null, 1))),
        step('the distance curve: a step further out', () => keyOn(one('svg[role="slider"]', null, 0), 'ArrowRight')),
        step('to its end', () => keyOn(one('svg[role="slider"]', null, 0), 'End')),
        step('back to the target', () => keyOn(one('svg[role="slider"]', null, 0), 'Home')),
        step('the place ladder: 2nd place', () => press(one('.lb-sc-rung', null, 1))),
        step('the mouse over 4th', () => hover(one('.lb-sc-rung', null, 3))),
        step('a round of one more', () => press(one('button[aria-label="More submissions"]'))),
        step('and two fewer', () => {
          press(one('button[aria-label="Fewer submissions"]'));
          press(one('button[aria-label="Fewer submissions"]'));
        }),
        step('the fine print’s first line', () => press(one('.lb-sc-fine-row', null, 0))),
        step('and its second', () => press(one('.lb-sc-fine-row', null, 1))),
        step('the first closed again', () => press(one('.lb-sc-fine-row', null, 0))),
      ],
    ),
    pageCase(
      k,
      'gauntlet-cup: the Scoring tab of a gauntlet in play: its rules and its fine print',
      { url: '/leaderboard/gauntlet-cup/scoring', edit: boardsUp },
      () => [
        step('every line of the fine print', () => {
          for (const row of [...document.querySelectorAll('.lb-sc-fine-row')]) press(row);
        }),
      ],
    ),
    pageCase(
      k,
      'atlas-cup: rules changed after round 1: the versions, the typed bonus, dense ties, every target mode',
      { url: '/leaderboard/atlas-cup/scoring', edit: boardsUp },
      () => [
        step('round 1’s rules', () => press(button('Round 1', { within: one('.lb-sc-versions') }))),
        step('every line of the fine print', () => {
          for (const row of [...document.querySelectorAll('.lb-sc-fine-row')]) press(row);
        }),
        step('the current rules again', () => press(button('Current rules'))),
        step('the sandbox from round 1: scored with its own rules', startFrom('1')),
        fields(),
        step('from round 2: a typed bonus', startFrom('2')),
        step('player-b’s style points', () => change(one('input[aria-label="Style points for player-b"]'), '120')),
        fields(),
        step('round 1 of the earlier rules, from the examples', () => {
          press(button('Round 1', { within: one('.lb-sc-versions') }));
          startFrom('example')();
        }),
      ],
    ),
    // The sandbox's map draws a ring round's target as its ring.
    pageCase(
      k,
      'atlas-cup: the sandbox from round 3, the ring: its target drawn as the ring',
      { url: '/leaderboard/atlas-cup/scoring', edit: boardsUp },
      () => [step('the sandbox from round 3', startFrom('3')), fields()],
    ),

    // ─── the Scoring tab: the sandbox ───
    pageCase(
      k,
      'scored-cup: the sandbox: example submissions explained, placed, moved, changed and removed',
      { url: '/leaderboard/scored-cup/scoring', edit: boardsUp },
      () => [
        fields('the examples’ fields'),
        step('why the leader got their points', () => press(one('.lb-sc-why', null, 0))),
        step('Sam’s photo shows a landmark', () => tick(one('input[type="checkbox"]', one('.lb-sc-table'), 1), true)),
        step('Robin is 3 km out', () => change(one('input[aria-label="Distance for Robin"]'), '3 km')),
        step('Kai is 250 m out', () => change(one('input[aria-label="Distance for Kai"]'), '250 m')),
        step('Jo is 2 mi out', () => change(one('input[aria-label="Distance for Jo"]'), '2 mi')),
        step('a distance that isn’t one', () => change(one('input[aria-label="Distance for Max"]'), 'far away')),
        step('Max is renamed', () => change(nameField('Max'), 'Quinn')),
        fields(),
        step('a click on the map adds a submission there', () => callMap('onMapClick', { lat: 49.5, lng: 3.1 })),
        step('+ Add a submission', () => press(button('+ Add a submission'))),
        step('Alex’s pin dragged onto the target', () => dragMarker(0, { lat: 51.5007, lng: -0.1246 })),
        step('Robin removed', () => press(one('button[aria-label="Remove Robin"]'))),
        fields(),
        step('Hide map', () => press(button('Hide map'))),
        step('Show map', () => press(button('Show map'))),
        step('Reset', () => press(button('Reset'))),
        fields('the examples again'),
      ],
    ),
    pageCase(
      k,
      'scored-cup: the sandbox replays each real round: its points are the board’s, but for the row the host changed by hand',
      { url: '/leaderboard/scored-cup/scoring', edit: boardsUp },
      () => [
        step('round 1’s submissions', startFrom('1')),
        fields(),
        step('round 2’s', startFrom('2')),
        step('round 3’s', startFrom('3')),
        fields(),
        step('player-a’s photo shows a landmark too', () => tick(one('input[type="checkbox"]', one('.lb-sc-table'), 2), true)),
        step('back to the examples', startFrom('example')),
      ],
    ),
    pageCase(
      k,
      'gauntlet-cup: the sandbox of a gauntlet: who’d be out, immunity, and the round in play replayed',
      { url: '/leaderboard/gauntlet-cup/scoring', edit: boardsUp },
      () => [
        step('the furthest example is immune', () => tick(one('input[aria-label="Max is immune"]'), true)),
        step('round 2’s submissions', startFrom('2')),
        step('round 3’s, in play', startFrom('3')),
        fields(),
      ],
    ),
    // The formula reads isLand: the tab asks for the geocoder, and the sandbox's land check for the coastline
    // (its index, at once, for the example submissions). Round 1 replayed scores the row at sea as the board
    // did, without the land bonus. (The window before the coastline is known is the board cases' land-cup case.)
    pageCase(
      k,
      'land-cup: the Scoring tab asks for the geocoder and the coastline; round 1 replayed scores the row at sea as the board did',
      { url: '/leaderboard/land-cup/scoring', edit: boardsUp },
      () => [step('round 1’s submissions', startFrom('1')), step('the coastline loads', () => k.loadLand(LAND_POINTS)), fields()],
    ),

    // ─── the Map tab ───
    pageCase(
      k,
      'atlas-cup: the Map tab: the current round at sea, the ring, the line, the score-as hop, a point’s menu with its breakdown',
      { url: '/leaderboard/atlas-cup/map', edit: boardsUp },
      () => [
        step('R3, the ring', () => press(button('R3'))),
        step('R2, the line', () => press(button('R2'))),
        step('a point on the map: its menu, with the typed bonus by hand', () => clickFeature('click', 'lb-points-batched-marker-layer', { index: 1 })),
        step('the menu closes', () => callMap('onContextMenuClose')),
        step('R1: the score-as ruling', () => press(button('R1'))),
        step('a right-click on the ruled point', () => clickFeature('contextmenu', 'lb-points-batched-marker-layer', { index: 2 })),
        step('a click on the bare map', () => clickBare()),
        step('player-c from the list: the map flies there', () => press(fieldRow('player-c'))),
        step('the mouse over player-a in the list', () => mouse(fieldRow('player-a'), 'mouseenter')),
        step('and off', () => mouse(fieldRow('player-a'), 'mouseleave')),
        step('player-c again: unpicked', () => press(fieldRow('player-c'))),
        now('Copy the targets', () => press(button('Copy'))),
        step('a beat later', () => {}),
        step('Current', () => press(button('Current'))),
      ],
    ),
    pageCase(
      k,
      'scored-cup: the Map tab: a point’s menu carries its breakdown, and the row the host changed by hand carries none',
      { url: '/leaderboard/scored-cup/map', edit: boardsUp },
      () => [
        step('R2', () => press(button('R2'))),
        step('player-c’s point (changed by hand): its points, no breakdown', () => clickFeature('click', 'lb-points-batched-marker-layer', { index: 0 })),
        step('player-a’s point: its breakdown', () => clickFeature('click', 'lb-points-batched-marker-layer', { index: 1 })),
        step('expand', () => press(button('expand'))),
        logLocation(),
        step('Collapse the standings', () => press(one('button[title="Collapse"]'))),
        step('Standings', () => press(button('Standings'))),
        step('Escape', () => keyOn(window, 'Escape')),
        logLocation(),
      ],
    ),
    pageCase(
      k,
      'scored-cup: a round’s map from the Rounds tab opens the Map tab at that round',
      { url: '/leaderboard/scored-cup/rounds', edit: boardsUp },
      () => [step('round 2’s map →', () => press(button('map →', { nth: 1 }))), logLocation()],
    ),
    pageCase(
      k,
      'gauntlet-cup: the Map tab of a gauntlet in play: who’s at risk, who’s out, no points',
      { url: '/leaderboard/gauntlet-cup/map', edit: boardsUp },
      () => [
        step('a point', () => clickFeature('click', 'lb-points-batched-marker-layer', { index: 0 })),
        step('R1', () => press(button('R1'))),
        step('the out player’s point', () => clickFeature('click', 'lb-points-batched-marker-layer', { index: 4 })),
      ],
    ),
    pageCase(
      k,
      'land-cup with the coastline in: the Map tab’s menu for the row at sea has no land bonus',
      { url: '/leaderboard/land-cup/map', edit: boardsUp },
      () => [
        step('R1', () => press(button('R1'))),
        step('player-b’s point at sea', () => clickFeature('click', 'lb-points-batched-marker-layer', { index: 2 })),
      ],
    ),

    // ─── the 5K tracker ───
    pageCase(k, 'atlas-cup: the 5K tracker: the hits, where they land, who has the most', { url: '/leaderboard/atlas-cup/fivek', edit: boardsUp }, () => [
      step('the mouse over the closest', () => mouse(one('.lb-fk-card', null, 0), 'mouseenter')),
      step('and off', () => mouse(one('.lb-fk-card', null, 0), 'mouseleave')),
      step('the third: picked', () => press(one('.lb-fk-card', null, 2))),
      step('a hit on the map', () => clickFeature('click', 'fk-hits-batched-circle-layer', { groupId: '4', pointIndex: 0 })),
      step('the United Kingdom’s 5Ks', () => press(countryChip('United Kingdom'))),
      step('the filter cleared', () => press(one('.lb-5k-filter-clear'))),
      step('Open water', () => press(countryChip('Open water'))),
      step('Open water again: every 5K', () => press(countryChip('Open water'))),
      step('expand', () => press(button('expand'))),
      logLocation(),
      step('Escape', () => keyOn(window, 'Escape')),
      step('the leader of the most 5Ks', () => press(one('.lb-5k-champ', null, 0))),
      logLocation(),
    ]),
    pageCase(k, 'atlas-cup: a name in the 5K list opens their profile', { url: '/leaderboard/atlas-cup/fivek', edit: boardsUp }, () => [
      step('a name', () => press(one('.lb-fk-card .lb-name-link', null, 1))),
      logLocation(),
      go('/leaderboard/atlas-cup/fivek', 'back to the 5Ks'),
      step('the chasing pack’s first', () => press(one('.lb-5k-row', null, 0))),
      logLocation(),
    ]),
    pageCase(k, 'scored-cup: the 5K tracker with no 5Ks yet', { url: '/leaderboard/scored-cup/fivek', edit: boardsUp }, () => []),

    // ─── Head to head ───
    pageCase(
      k,
      'scored-cup: head to head: the top two, their record, the coverage odds and who wins where',
      { url: '/leaderboard/scored-cup/h2h', edit: boardsUp },
      () => [
        step('the first picker', () => press(one('.lb-combo-trigger', null, 0))),
        step('player-c typed', () => typeIn(one('.lb-combo-search'), 'player-c')),
        step('player-c picked', () => press(one('.lb-combo-opt', null, 0))),
        step('the second picker', () => press(one('.lb-combo-trigger', null, 1))),
        step('player-d picked from the list', () => press(find('.lb-combo-opt', 'player-d'))),
        step('player-d’s name', () => press(find('.lb-name-link', 'player-d', { nth: 0 }))),
        logLocation(),
      ],
    ),
    pageCase(k, 'atlas-cup: head to head between two who missed a round each', { url: '/leaderboard/atlas-cup/h2h', edit: boardsUp }, () => [
      step('the second picker', () => press(one('.lb-combo-trigger', null, 1))),
      step('player-c picked', () => press(find('.lb-combo-opt', 'player-c'))),
    ]),
    pageCase(
      k,
      'spring-cup in play: head to head when the site has no player source',
      { url: '/leaderboard/spring-cup/h2h', who: 'member', players: 'none', edit: patchBoard('spring-cup', { poolSeeds: POOL_SEEDS }) },
      () => [],
    ),

    // ─── the tabs from the tab bar ───
    pageCase(k, 'atlas-cup: the tab bar: Map, 5K tracker, Head to head and Scoring in turn', { url: '/leaderboard/atlas-cup', edit: boardsUp }, () => [
      step('Map', () => press(tab('Map'))),
      step('5K tracker', () => press(tab('5K tracker'))),
      step('Head to head', () => press(tab('Head to head'))),
      step('Scoring', () => press(tab('Scoring'))),
      logLocation(),
    ]),
  ];
}
