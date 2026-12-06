// The equivalence cases for the tracker's Connections page (/tracker/connections): two players
// are linked when they've each submitted within N metres of the same spot, and the page finds the
// shortest chains between two players, the islands, the furthest-apart pairs and the people who
// hold it together, on a map or a network. The cases: an empty page, everyone in the tracker at the
// default 100 m, the network view, a path between two players (the ripple, every shortest chain,
// pins, paging, swap, Surprise me) and no chain at all, a link that opens on a view, the islands,
// longest-chain and connectors tabs, "within" and the minimum points changed, My list (pasted names,
// a player from the picker), and a reload that restores what was stored, or doesn't (out of range);
// and the list My list stores, and reloads at the bounds' edges and one past each.
// connections.equivalence.test.tsx plays them on the page. The map and the picker are probes (map-probe.test-utils.tsx,
// picker-probe.test-utils.tsx); the network's canvas draws are digested into the log, each step's.
//
// The data is a synthetic tracker index (D24, D60): players Player-A … Player-X (handles player-a …),
// games "Game A" to "Game C", meeting spots laid out so that at 100 m there's a continent of 15 with
// a nine-hop diameter and two shortest chains end to end, an island of three (330 m from the
// continent, so 500 m joins it), an island of two (30 m apart, so 10 m splits it), two loners, two
// players with too few points for the default minimum, and an alias (player-k2 is Player-K). The
// countries are @tpg-kit/explorer's made-up lookup, the engine runs on the page's thread (jsdom has
// no Worker; connections.worker.test.ts has the Worker's round trip).
import { createHash } from 'node:crypto';
import { buildIndex, type ImportRow } from '@tpg-kit/tracker';
import { flush } from 'solid-js';
import { $, type Case, click, key, type Log, type Step, typeInto } from '../../../tooling/vitest/equiv.test-utils';
import { mouse } from '../../../ui/map/src/fake-maplibre.test-utils';
import { button, find, type Kit, logLocation, logTitle, now, pageCase, step, titled } from './cases.test-utils';
import { probe } from './map-probe.test-utils';
import { pickerLoads, resetPicker } from './picker-probe.test-utils';
import { newDraws, type Setup, type World } from './tracker.world.test-utils';

// ─── the synthetic tracker ───

const PER_M = 1 / 111_320;

/** Where players met: a spot, and each player's distance north of it in metres. */
const MEETINGS: [lat: number, lng: number, players: [name: string, north: number][]][] = [
  [
    48.8566,
    2.3522,
    [
      ['Player-A', 0],
      ['Player-B', 20],
      ['Player-C', 45],
      ['Player-W', 10],
    ],
  ],
  [
    51.5074,
    -0.1278,
    [
      ['Player-C', 0],
      ['Player-D', 60],
    ],
  ],
  [
    52.52,
    13.405,
    [
      ['Player-C', 0],
      ['Player-E', 5],
    ],
  ],
  [
    41.9028,
    12.4964,
    [
      ['Player-D', 0],
      ['Player-F', 70],
    ],
  ],
  [
    40.4168,
    -3.7038,
    [
      ['Player-E', 0],
      ['Player-F', 3],
    ],
  ],
  [
    59.3293,
    18.0686,
    [
      ['Player-F', 0],
      ['Player-G', 2],
    ],
  ],
  [
    35.6762,
    139.6503,
    [
      ['Player-G', 0],
      ['Player-H', 80],
    ],
  ],
  [
    -33.8688,
    151.2093,
    [
      ['Player-H', 0],
      ['Player-I', 4],
    ],
  ],
  [
    37.7749,
    -122.4194,
    [
      ['Player-G', 0],
      ['Player-J', 30],
    ],
  ],
  [
    40.7128,
    -74.006,
    [
      ['Player-B', 0],
      ['Player-K', 8],
    ],
  ],
  [
    43.6532,
    -79.3832,
    [
      ['Player-K2', 0],
      ['Player-L', 50],
    ],
  ],
  [
    19.4326,
    -99.1332,
    [
      ['Player-L', 0],
      ['Player-M', 90],
    ],
  ],
  [
    -23.5505,
    -46.6333,
    [
      ['Player-A', 0],
      ['Player-N', 40],
    ],
  ],
  [
    -34.6037,
    -58.3816,
    [
      ['Player-N', 0],
      ['Player-O', 15],
    ],
  ],
  [
    -33.9249,
    18.4241,
    [
      ['Player-P', 0],
      ['Player-Q', 20],
      ['Player-R', 35],
      ['Player-O', 330],
    ],
  ],
  [
    1.3521,
    103.8198,
    [
      ['Player-S', 0],
      ['Player-T', 30],
    ],
  ],
];

/** Each player's distinct points (meetings, then made-up spots far from everyone), and extra submissions at their first meeting spot. */
const PLAYERS: [name: string, points: number, repeats: number][] = [
  ['Player-A', 14, 4],
  ['Player-B', 12, 2],
  ['Player-C', 13, 3],
  ['Player-D', 11, 0],
  ['Player-E', 11, 1],
  ['Player-F', 12, 2],
  ['Player-G', 12, 3],
  ['Player-H', 11, 0],
  ['Player-I', 10, 0],
  ['Player-J', 10, 1],
  ['Player-K', 9, 0],
  ['Player-K2', 3, 0],
  ['Player-L', 11, 0],
  ['Player-M', 10, 0],
  ['Player-N', 11, 0],
  ['Player-O', 12, 1],
  ['Player-P', 11, 2],
  ['Player-Q', 10, 0],
  ['Player-R', 10, 0],
  ['Player-S', 11, 1],
  ['Player-T', 10, 0],
  ['Player-U', 10, 0],
  ['Player-V', 10, 0],
  ['Player-W', 6, 0],
  ['Player-X', 4, 0],
];

const ROUNDS: [game: string, season: string, round: string][] = [
  ...['1', '2', '3', '4', '5', '6', '7', '8'].map((r) => ['Game A', '1', r] as [string, string, string]),
  ...['1', '2', '3', '4'].map((r) => ['Game A', '2', r] as [string, string, string]),
  ...['1', '2', '3', '4', '5', '6'].map((r) => ['Game B', '1', r] as [string, string, string]),
  ...['1', '2', '3', '4', '5'].map((r) => ['Game C', '', r] as [string, string, string]),
];

/** mulberry32. */
function rng(seed: number): () => number {
  let s = seed >>> 0;
  return () => {
    s = (s + 0x6d2b79f5) >>> 0;
    let r = Math.imul(s ^ (s >>> 15), 1 | s);
    r = (r + Math.imul(r ^ (r >>> 7), 61 | r)) ^ r;
    return ((r ^ (r >>> 14)) >>> 0) / 4294967296;
  };
}

function trackerRows(): ImportRow[] {
  const r = rng(61);
  const rows: ImportRow[] = [];
  let turn = 0;
  const row = (username: string, lat: number, lng: number): ImportRow => {
    const [game, season, round] = ROUNDS[turn++ % ROUNDS.length];
    return { game, season, round, type: 'guess', username, lat, lng, distance: '', rank: '', source_mid: 'mid-a', discord_server: 'SERVER-A' };
  };
  for (const [name, total, repeats] of PLAYERS) {
    const met = MEETINGS.flatMap(([lat, lng, who]) => who.filter(([n]) => n === name).map(([, north]) => [lat + north * PER_M, lng] as const));
    for (const [lat, lng] of met) rows.push(row(name, lat, lng));
    for (let k = 0; k < repeats; k++) rows.push(row(name, met[0][0], met[0][1]));
    for (let k = met.length; k < total; k++) rows.push(row(name, Math.round((-55 + r() * 125) * 1e4) / 1e4, Math.round((-180 + r() * 360) * 1e4) / 1e4));
  }
  return rows;
}

/** The tracker index the cases read. */
export const INDEX = buildIndex(trackerRows());
/** Player-K2 is Player-K. */
export const ALIASES = { 'player-k': ['player-k2'] };

/** Two players from a local folder, for My list: Player-Y met Player-G and Player-J; Player-Z met nobody. */
export const LOCALS: NonNullable<Setup['locals']> = [
  {
    id: 'local:player-y',
    name: 'Player-Y',
    points: [
      { lat: 37.7749 + 50 * PER_M, lng: -122.4194 },
      { lat: 10.5, lng: 20.5 },
      { lat: -12.25, lng: 130.75 },
    ],
  },
  {
    id: 'local:player-z',
    name: 'Player-Z',
    points: [
      { lat: 64.1, lng: -21.9 },
      { lat: -45.9, lng: 170.5 },
    ],
  },
];

// ─── finding things ───

const at = (query = '') => `/tracker/connections${query}`;
const pickers = () => [...document.querySelectorAll<HTMLInputElement>('input[placeholder="Search a player…"]')];
/** The dropdown's row with this label (a div.group with a div.text-sm holding it). */
const row = (label: string) => find('div.group div.text-sm', label).closest('div.group') as HTMLElement;
/**
 * Two things a person does one after the other are two events, and Solid shows the first's writes
 * at its flush between them: a step that sends two flushes there too, or the second would find the
 * page as it was before the first.
 */
const then = flush;
/** Type into the (first or only) empty end's search, then take the row with this label. */
const choose = (end: 'from' | 'to', typed: string, label: string): Step[] => [
  now(`${end}: type "${typed}"`, () => {
    const all = pickers();
    const input = end === 'to' && all.length === 2 ? all[1] : all[0];
    click(input);
    then();
    typeInto(input, typed);
  }),
  step(`${end}: take ${label}`, () => click(row(label))),
];
const tab = (label: 'Path' | 'Islands' | 'Longest' | 'Connectors') => step(`the ${label} tab`, () => click(button(label)));
const workspace = (label: 'Map' | 'Network') => step(`the ${label.toLowerCase()} view`, () => click(button(label)));
const hover = (el: Element) => el.dispatchEvent(new MouseEvent('mouseenter'));
const unhover = (el: Element) => el.dispatchEvent(new MouseEvent('mouseleave'));
/** The card whose heading is these words. */
const card = (title: string) => find('h3', title).closest('div.-mx-4') as HTMLElement;
const choice = (select: HTMLSelectElement, value: string) => {
  select.value = value;
  select.dispatchEvent(new Event('change', { bubbles: true }));
};

// ─── the network's canvas ───

const sha = (s: string) => createHash('sha256').update(s).digest('hex').slice(0, 16);
/** The last network draw's operations (where the labels are). */
let lastDraw: string[] = [];

/** The draws since the last step: how many, their digest, and the last one's labels. */
function logDraws(log: Log): void {
  const draws = newDraws();
  if (!draws.length) return;
  lastDraw = draws[draws.length - 1].ops;
  const labels = lastDraw.filter((o) => o.startsWith('fillText ')).map((o) => o.split(' ')[1]);
  log(
    `network: ${draws.length} draws, sha ${sha(draws.map((d) => d.ops.join('\n')).join('\n--\n'))}; the last ${lastDraw.length} ops, sha ${sha(lastDraw.join('\n'))}, labels ${labels.join(', ') || 'none'}`,
  );
}
/** A step that also logs the network's draws. */
const net = (name: string, act: (log: Log) => unknown): Step => {
  const s = step(name, act);
  return {
    name,
    act: async (log) => {
      await s.act(log);
      logDraws(log);
    },
  };
};
/** Where the last draw put a person's label: the node is 8 px to its left. */
function labelled(name: string): { x: number; y: number } {
  const op = [...lastDraw].reverse().find((o) => o.startsWith(`fillText ${name} `));
  if (!op) throw new Error(`no label for ${name}`);
  const [, , x, y] = op.split(' ');
  return { x: Number(x) - 8, y: Number(y) };
}
const canvas = () => $('canvas') as HTMLCanvasElement;
const pointer = (type: string, x: number, y: number) => canvas().dispatchEvent(new MouseEvent(type, { bubbles: true, clientX: x, clientY: y }));

// ─── the map ───

/** A click on the map's people layer, over these people (the layer's features carry their index). */
function clickPeople(...people: number[]): void {
  const m = probe.map;
  if (!m) throw new Error('no map mounted');
  const features = people.map((p) => ({ properties: { p }, layer: { id: 'connections-people-layer' } }));
  m.emit('click', mouse(300, 200, { features }), [{ layer: 'connections-people-layer', features }]);
}

export function cases(k: Kit): Case[] {
  const out: Case[] = [];
  const add = (id: string, setup: Setup, steps: (world: () => World) => Step[], extra: Partial<Case> = {}) =>
    out.push(
      pageCase(k, 'TrackerConnections', id, { url: at(), connections: true, aliases: ALIASES, locals: LOCALS, ...setup }, steps, {
        ...extra,
        before: () => {
          resetPicker();
          lastDraw = [];
          extra.before?.();
        },
      }),
    );

  // ─── around the data ───

  add('no tracker data: where to import it, or a list of your own; the network has nothing to draw', {}, () => [
    logTitle(),
    net('the network view', () => click(button('Network'))),
    workspace('Map'),
    logLocation(),
  ]);

  add('everyone at 100 m: the continent, the islands and the loners, and the path tab', { index: INDEX }, () => [
    logTitle(),
    logLocation(),
    now('the From search, empty: the most connected', () => click(pickers()[0])),
    step('close it', () => key(pickers()[0], 'Escape')),
  ]);

  add('the network: a ripple, a chain, a click on a player, the wheel, a drag and Fit', { index: INDEX }, () => [
    net('the network view', () => click(button('Network'))),
    ...choose('from', 'player-g', 'Player-G'),
    net('the network after From', () => {}),
    net('hover Player-G', () => {
      const p = labelled('Player-G');
      pointer('pointermove', p.x, p.y);
    }),
    net('the mouse leaves', () => canvas().dispatchEvent(new MouseEvent('pointerleave'))),
    ...choose('to', 'player-l', 'Player-L'),
    net('the network after To', () => {}),
    net('click Player-B on the chain', () => {
      const p = labelled('Player-B');
      pointer('pointerdown', p.x, p.y);
      pointer('pointerup', p.x, p.y);
    }),
    net('zoom in with the wheel', () =>
      canvas().dispatchEvent(new WheelEvent('wheel', { deltaY: -300, clientX: 400, clientY: 300, bubbles: true, cancelable: true })),
    ),
    net('drag it', () => {
      pointer('pointerdown', 100, 100);
      pointer('pointermove', 160, 140);
      pointer('pointerup', 160, 140);
    }),
    net('Fit', () => click(button('Fit'))),
    tab('Islands'),
    net('the islands in the network', () => {}),
    workspace('Map'),
    logLocation(),
  ]);

  // ─── a path ───

  add('a path: from one player, their ripple, then a chain to the furthest; every chain, pins, paging, swap, Surprise me', { index: INDEX }, () => [
    ...choose('from', 'player-m', 'Player-M'),
    logLocation(),
    step('the furthest away: Player-I', () => click(find('button', 'Player-I', { within: card("Player-M's ripple") }))),
    logLocation(),
    step('pin Player-E at hop 5', () => click(titled('1 chains go through Player-E here'))),
    step('clear the pin', () => click(button('clear'))),
    step('the next chain', () => click(titled('Next chain'))),
    step('the previous chain', () => click(titled('Previous chain'))),
    step('pin from the chain itself', () => click(document.querySelector('button[title^="Only show chains through "]'))),
    step('unpin it there', () => click(button('pinned ×'))),
    step('the second chain in the list', () => click(find('button', '2', { prefix: true, within: card('All 2 chains') }))),
    step('the first meeting on the map', () => click(document.querySelectorAll('button[title="Show on the map"]')[0]!)),
    step('a random one', () => click(titled('Show a random one'))),
    step('swap the two ends', () => click(titled('Swap the two ends'))),
    logLocation(),
    step('clear the far end', () => click(document.querySelectorAll('button[title="Clear"]')[1]!)),
    step('a contact of theirs', () => click(document.querySelector('button[title^="Chain to "]'))),
    step('Surprise me', () => click(button('Surprise me'))),
    step('Surprise me again', () => click(button('Surprise me'))),
    step('clear both ends', () => {
      click(document.querySelectorAll('button[title="Clear"]')[1]!);
      then();
      click(document.querySelectorAll('button[title="Clear"]')[0]!);
    }),
    logLocation(),
  ]);

  add('no chain: an island and the continent, a loner, and a typo found by the tracker search', { index: INDEX }, () => [
    ...choose('from', 'player-p', 'Player-P'),
    ...choose('to', 'player-a', 'Player-A'),
    step('the far end cleared', () => click(document.querySelectorAll('button[title="Clear"]')[1]!)),
    ...choose('to', 'player-u', 'Player-U'),
    now('a typo: "plaeyr-q"', () => {
      click(document.querySelectorAll('button[title="Clear"]')[1]!);
    }),
    now('type it', () => {
      const input = pickers()[0];
      click(input);
      then();
      typeInto(input, 'plaeyr-q');
    }),
    now('nobody at all', () => typeInto(pickers()[0], 'zzqq')),
  ]);

  add(
    'a link with the radius, the minimum, both ends and a view: the page opens on it',
    { index: INDEX, url: at('?within=500&min=5&from=player-o&to=player-j&view=islands') },
    () => [logLocation(), tab('Path'), logLocation()],
  );

  add(
    'a link out of range: the default radius and minimum; a view and a player that are not there are dropped',
    { index: INDEX, url: at('?within=99999&min=0&view=nope&from=nobody&to=player-c') },
    () => [logLocation()],
  );

  // ─── the tabs ───

  add('islands: the continent, an island, the loners and one of them', { index: INDEX }, () => [
    tab('Islands'),
    step('the continent', () => click(find('button', 'The continent', { prefix: true }))),
    step('the continent again: all of them', () => click(find('button', 'The continent', { prefix: true }))),
    step('the island of three', () => click(find('button', 'Player-P, Player-Q, Player-R3'))),
    step('the island of two', () => click(find('button', 'Player-S, Player-T2'))),
    step('open the loners', () => click(find('h3', 'Loners (2)'))),
    step('Player-U', () => click(find('button', 'Player-U'))),
    logLocation(),
  ]);

  add('longest: the diameter, its chain, centre and edges, another island', { index: INDEX }, () => [
    tab('Longest'),
    step('the chain between the two furthest apart', () => click(titled('Show the chain'))),
    tab('Longest'),
    step('the most central player', () => click(card('Centre and edges').querySelectorAll('button')[0]!)),
    tab('Longest'),
    step('hover the most remote', () => hover(card('Centre and edges').querySelectorAll('button')[5]!)),
    step('and away', () => unhover(card('Centre and edges').querySelectorAll('button')[5]!)),
    step('fold the centre and edges', () => click(find('h3', 'Centre and edges'))),
    step('the island of three', () => choice(card('Furthest apart').querySelector('select')!, '1')),
    step('the continent again', () => choice(card('Furthest apart').querySelector('select')!, '0')),
  ]);

  add('connectors: the ranking, one taken out, another island', { index: INDEX }, () => [
    tab('Connectors'),
    step('the top connector', () => click(card('Key connectors').querySelectorAll('button')[0]!)),
    step('the third', () => click(card('Key connectors').querySelectorAll('button')[2]!)),
    step('the third again: none', () => click(card('Key connectors').querySelectorAll('button')[2]!)),
    step('the island of three', () => choice(card('Who holds it together').querySelector('select')!, '1')),
    tab('Path'),
    tab('Connectors'),
  ]);

  // ─── the knobs ───

  add('within: 10 m splits the continent, 500 m joins the island, the slider; the minimum points', { index: INDEX }, () => [
    now('10 m: linking…', () => click(button('10 m'))),
    step('linked at 10 m', () => {}),
    step('500 m', () => click(button('500 m'))),
    logLocation(),
    step('the slider, near the top', () => typeInto($('input[type="range"]'), '900')),
    step('back to 100 m', () => click(button('100 m'))),
    step('one more point', () => click(document.querySelector('button[aria-label="More points"]'))),
    step('two fewer', () => {
      click(document.querySelector('button[aria-label="Fewer points"]'));
      then();
      click(document.querySelector('button[aria-label="Fewer points"]'));
    }),
    now('type 5: not yet', () => typeInto($('input[type="number"]'), '5')),
    step('a pause, and 5 it is', () => {}),
    step('1000, with Enter', () => {
      const input = $('input[type="number"]') as HTMLInputElement;
      typeInto(input, '1000');
      then();
      key(input, 'Enter');
    }),
    step('10 again, then away', () => {
      const input = $('input[type="number"]') as HTMLInputElement;
      typeInto(input, '10');
      then();
      input.dispatchEvent(new FocusEvent('blur'));
    }),
    logLocation(),
  ]);

  // ─── My list ───

  add('my list: names pasted, one that matches nobody, players from the picker, one removed, then cleared', { index: INDEX }, () => [
    step('My list', () => click(button('My list'))),
    now('paste three names', () => typeInto($('textarea'), 'Player-C\nplayer-g\nzzzz qqqq')),
    step('add them', () => click(button('Add to my list'))),
    step('Player-Y from the picker', () => pickerLoads(LOCALS[0].points, 'user', 'Player-Y', 'local:player-y')),
    step('a CSV from the picker', () =>
      pickerLoads(
        [
          { lat: 59.3293 + 30 * PER_M, lng: 18.0686 },
          { lat: 5, lng: 5 },
        ],
        'csv',
        'My Spots',
      ),
    ),
    step('the picker clearing itself', () => pickerLoads([], 'user', '')),
    ...choose('from', 'player-y', 'Player-Y'),
    ...choose('to', 'my spots', 'My Spots'),
    step('remove Player-Y', () => click(document.querySelector('button[aria-label="Remove Player-Y"]'))),
    step('Clear list', () => click(button('Clear list'))),
    step('everyone again', () => click(button('All tracker players'))),
  ]);

  // ─── a reload ───

  const STORED = {
    tpg_connections_workspace: 'network',
    tpg_connections_scope: 'custom',
    tpg_connections_roster: JSON.stringify([
      { id: 'tracker:player-c', name: 'Player-C' },
      { id: 'tracker:player-g', name: 'Player-G' },
      { id: 'tracker:player-k', name: 'Player-K' },
      { id: LOCALS[0].id, name: LOCALS[0].name, pts: LOCALS[0].points.flatMap((p) => [p.lat, p.lng]) },
      { id: 'local:gone', name: 'Player-Gone', pts: [] },
    ]),
    tpg_connections_within: '500',
    tpg_connections_min_points: '5',
  };

  add(
    'a reload: the network, my list, 500 m and 5 points come back from storage',
    { index: INDEX },
    () => [
      net('the network as it opens', () => {}),
      step('everyone, with 5 points or more', () => click(button('All tracker players'))),
      net('the network of everyone', () => {}),
      workspace('Map'),
      logLocation(),
    ],
    { seed: STORED },
  );

  add(
    'a reload with my list and no tracker data: its tracker players have no points, the local one has',
    {},
    () => [net('the network as it opens', () => {}), workspace('Map')],
    { seed: STORED },
  );

  add('a reload with what was stored out of range: the defaults', { index: INDEX }, () => [step('My list', () => click(button('My list')))], {
    seed: {
      tpg_connections_workspace: 'satellite',
      tpg_connections_scope: 'everyone',
      tpg_connections_roster: '{not json',
      tpg_connections_within: '3',
      tpg_connections_min_points: '5000',
    },
  });

  // ─── the map ───

  add('the map: a click on a player, a contact hovered, a click on another', { index: INDEX }, () => [
    step('click the busiest player', () => clickPeople(0)),
    step('hover their first contact', () => hover(document.querySelector('button[title^="Chain to "]')!)),
    step('and away', () => unhover(document.querySelector('button[title^="Chain to "]')!)),
    step('click two players at once: the top one ends the chain', () => clickPeople(5, 3)),
    step('click a third: they start a new chain', () => clickPeople(9)),
    logLocation(),
  ]);

  // ─── what the page stores, and the bounds it reads back ───

  // The list is kept, not cleared, so the roster the page wrote is in the golden: tracker players by
  // handle alone (an alias resolved), anyone else with their points rounded to 6 decimals.
  add('my list kept: a tracker player, an alias and a local player pasted, a CSV picked; 500 m, one more point, the network', { index: INDEX }, () => [
    step('500 m', () => click(button('500 m'))),
    step('one more point', () => click(document.querySelector('button[aria-label="More points"]'))),
    step('My list', () => click(button('My list'))),
    now('paste four names', () => typeInto($('textarea'), ['Player-C', 'player-k2', 'Player-Y', 'zzzz qqqq'].join('\n'))),
    step('add them', () => click(button('Add to my list'))),
    step('a CSV from the picker', () =>
      pickerLoads(
        [
          { lat: 59.3293 + 30 * PER_M, lng: 18.0686 },
          { lat: 5.123456789, lng: 5.987654321 },
        ],
        'csv',
        'My Spots',
      ),
    ),
    step('the network', () => click(button('Network'))),
    logLocation(),
  ]);

  // The bounds read back from storage, at each edge (within 5 to 10,000 m, a minimum of 1 to 1,000
  // points) and one past it.
  const reload = (id: string, within: string, min: string) =>
    add(id, { index: INDEX }, () => [logLocation()], { seed: { tpg_connections_within: within, tpg_connections_min_points: min } });
  reload('a reload at the edges: within 5 m, at least 1000 points', '5', '1000');
  reload('a reload at the other edges: within 10000 m, at least 1 point, as 1e4 and 1.0', '1e4', '1.0');
  reload('a reload one past the edges: within 4 m, at least 1001 points (the defaults)', '4', '1001');
  reload('a reload one past the other edges: within 10001 m, at least 0 points (the defaults)', '10001', '0');

  return out;
}
