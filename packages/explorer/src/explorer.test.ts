import { describe, it, expect } from 'vitest';
import { buildIndex, type ImportRow } from '@tpg-kit/tracker';
import { parseImport, toCsv } from '@tpg-kit/import';
import {
  buildTable,
  haversineKm,
  parseRank,
  select,
  upQuery,
  EMPTY_QUERY,
  type Query,
  playersLens,
  gamesLens,
  placesLens,
  roundStandings,
  neighbourRounds,
  playerProfile,
  playerCountries,
  playerRounds,
  headToHead,
  spotSummary,
  usesOf,
  usesByGame,
  reusedSpots,
  searchGames,
  parseGameQuery,
  refLabel,
  resolveColour,
  categories,
  paintRows,
  HIDDEN,
  MEDALS,
  readState,
  writeState,
  encodeRef,
  decodeRef,
  DEFAULT_STATE,
  tagPlaces,
  selectionCsv,
  csvFileName,
  type Table,
} from './index';

const row = (r: Partial<ImportRow> & Pick<ImportRow, 'game' | 'type' | 'lat' | 'lng'>): ImportRow => ({
  season: '',
  round: '',
  username: '',
  distance: '',
  rank: '',
  source_mid: '',
  discord_server: 'US',
  ...r,
});
const submission = (game: string, season: string, round: string, username: string, lat: number, lng: number, rank = '', server = 'US') =>
  row({ game, season, round, username, lat, lng, rank, type: 'guess', discord_server: server });
const target = (game: string, season: string, round: string, lat: number, lng: number) => row({ game, season, round, lat, lng, type: 'answer' });

// TPG Gauntlet S3: R1 has recorded placings that disagree with the distances
// (a map listing order, as real maps often have); R2 has none. Both are placed
// by distance. Ambiguous TPG has a decoy, so no distances there and its
// recorded placings stand. Japan TPG is on CG.
const ROWS: ImportRow[] = [
  target('TPG Gauntlet', '3', '1', 60, 7),
  submission('TPG Gauntlet', '3', '1', 'Alice', 60.05, 7, '2'),
  submission('TPG Gauntlet', '3', '1', 'Bob', 60.2, 7, '1'),
  submission('TPG Gauntlet', '3', '1', 'Carol', 62, 7, '3'),
  target('TPG Gauntlet', '3', '2', -13, -72),
  submission('TPG Gauntlet', '3', '2', 'alice2', -13.1, -72), // Alice under another handle
  submission('TPG Gauntlet', '3', '2', 'Bob', -14, -72),
  submission('TPG Gauntlet', '3', '2', 'Carol', -13.05, -72),
  target('TPG Gauntlet', '3', '3', 31, -7),
  submission('TPG Gauntlet', '3', '3', 'Carol', 31.5, -7),
  target('Ambiguous TPG', '1', '1', 10, 10),
  target('Ambiguous TPG', '1', '1', 20, 20),
  submission('Ambiguous TPG', '1', '1', 'Alice', 10.1, 10, '1'),
  submission('Ambiguous TPG', '1', '1', 'Bob', 19, 20, '2'),
  target('Japan TPG', '1', '4', 35.7, 139.7),
  submission('Japan TPG', '1', '4', 'Bob', 35.6, 139.8, '', 'CG'),
  submission('Japan TPG', '1', '4', 'Dave', 34.7, 136.5, '', 'CG'),
];

function table(): Table {
  return buildTable(buildIndex(ROWS), { alice: ['alice2'] });
}
const q = (over: Partial<Query>): Query => ({ ...EMPTY_QUERY, ...over });
const roundIdx = (t: Table, game: string, season: string, round: string) =>
  t.rounds.findIndex((r) => t.games[r.game] === game && r.season === season && r.round === round);
const personIdx = (t: Table, key: string) => t.personByKey.get(key)!;

describe('buildTable', () => {
  it('folds aliases into one person and keeps every submission as a row', () => {
    const t = table();
    expect(t.persons.map((p) => p.key).sort()).toEqual(['alice', 'bob', 'carol', 'dave']);
    expect(t.persons[personIdx(t, 'alice')].handles.sort()).toEqual(['alice', 'alice2']);
    expect(t.n).toBe(ROWS.filter((r) => r.type === 'guess').length);
  });

  it('measures distance only where a round has exactly one target', () => {
    const t = table();
    const amb = roundIdx(t, 'Ambiguous TPG', '1', '1');
    expect(t.rounds[amb].targetCount).toBe(2);
    expect(t.rounds[amb].scored).toBe(false);
    for (let i = 0; i < t.n; i++) {
      if (t.round[i] === amb) expect(Number.isNaN(t.dist[i])).toBe(true);
    }
    const r1 = roundIdx(t, 'TPG Gauntlet', '3', '1');
    const alice = [...Array(t.n).keys()].find((i) => t.round[i] === r1 && t.person[i] === personIdx(t, 'alice'))!;
    expect(t.dist[alice]).toBeCloseTo(haversineKm(60.05, 7, 60, 7), 3);
  });

  it('places a one-target round by distance, recorded placings or not', () => {
    const t = table();
    const r1 = t.rounds[roundIdx(t, 'TPG Gauntlet', '3', '1')];
    expect(r1.ranked).toBe(true);
    expect(t.persons[r1.winner].key).toBe('alice'); // closest, though listed 2nd
    const r2 = t.rounds[roundIdx(t, 'TPG Gauntlet', '3', '2')];
    expect(r2.ranked).toBe(false);
    expect(t.persons[r2.winner].key).toBe('carol');
    expect(r2.winDist).toBeCloseTo(haversineKm(-13.05, -72, -13, -72), 3);
    expect(r2.players).toBe(3);
  });

  it("keeps recorded placings where distance can't say", () => {
    const t = table();
    const amb = t.rounds[roundIdx(t, 'Ambiguous TPG', '1', '1')];
    expect(t.persons[amb.winner].key).toBe('alice');
    expect(Number.isNaN(amb.winDist)).toBe(true);
  });

  it('reads tie ranges by their first place', () => {
    expect(parseRank('20-22')).toBe(20);
    expect(parseRank('3')).toBe(3);
    expect(Number.isNaN(parseRank(''))).toBe(true);
  });

  it('gives each round the server most of its submissions came from', () => {
    const t = table();
    expect(t.servers[t.rounds[roundIdx(t, 'Japan TPG', '1', '4')].server]).toBe('CG');
  });
});

describe('select', () => {
  it('an empty query is everything', () => {
    const t = table();
    const s = select(t, EMPTY_QUERY, null);
    expect(s.rows.length).toBe(t.n);
    expect(s.persons).toBe(4);
  });

  it('narrows by player, game ref and server', () => {
    const t = table();
    expect(select(t, q({ players: ['alice'] }), null).rows.length).toBe(3);
    const s3 = select(t, q({ games: [{ game: 'TPG Gauntlet', season: '3' }] }), null);
    expect(s3.rounds).toBe(3);
    expect(select(t, q({ games: [{ server: 'CG' }] }), null).persons).toBe(2);
    // refs are OR-ed
    expect(select(t, q({ games: [{ game: 'Japan TPG' }, { game: 'Ambiguous TPG' }] }), null).rounds).toBe(2);
  });

  it('an area picks the submissions made in it', () => {
    const t = table();
    const peru = { kind: 'circle' as const, lat: -13, lng: -72, km: 50 };
    expect(select(t, q({ area: peru }), null).rows.length).toBe(2); // alice + carol; bob is ~111 km off
  });

  it('knows when the query names exactly one round', () => {
    const t = table();
    expect(select(t, q({ games: [{ game: 'TPG Gauntlet', season: '3', round: '2' }] }), null).round).toBe(roundIdx(t, 'TPG Gauntlet', '3', '2'));
    expect(select(t, q({ games: [{ game: 'TPG Gauntlet', season: '3' }] }), null).round).toBe(-1);
  });

  it('goes up a level: round, season, area, players, then games', () => {
    const area = { kind: 'circle' as const, lat: 0, lng: 0, km: 5 };
    let cur: Query | null = q({ players: ['alice', 'bob'], games: [{ game: 'G', season: '3', round: '7' }], area });
    const steps: string[] = [];
    while (cur) {
      steps.push(JSON.stringify([cur.players, cur.games, !!cur.area]));
      cur = upQuery(cur);
    }
    expect(steps).toEqual([
      '[["alice","bob"],[{"game":"G","season":"3","round":"7"}],true]',
      '[["alice","bob"],[{"game":"G","season":"3"}],true]',
      '[["alice","bob"],[{"game":"G"}],true]',
      '[["alice","bob"],[{"game":"G"}],false]',
      '[["alice"],[{"game":"G"}],false]',
      '[[],[{"game":"G"}],false]',
      '[[],[],false]',
    ]);
  });

  it('a view across the antimeridian wraps', () => {
    const t = table();
    const s = select(t, q({ area: { kind: 'view', west: 100, south: 30, east: -170, north: 40 } }), null);
    expect(s.persons).toBe(2); // bob + dave in Japan
  });

  it('a country area waits for countries', () => {
    const t = table();
    const s = select(t, q({ area: { kind: 'country', code: 'JP' } }), null);
    expect(s.waiting).toBe(true);
    expect(s.rows.length).toBe(0);
  });
});

describe('lenses', () => {
  it('players: wins come from the round result, medians from best distances', () => {
    const t = table();
    const rows = playersLens(t, select(t, q({ games: [{ game: 'TPG Gauntlet' }] }), null));
    const by = Object.fromEntries(rows.map((r) => [t.persons[r.person].key, r]));
    expect(by.alice.wins).toBe(1);
    expect(by.bob.wins).toBe(0);
    expect(by.carol.wins).toBe(2);
    expect(by.alice.rounds).toBe(2);
    expect(by.carol.rounds).toBe(3);
    expect(t.persons[rows[0].person].key).toBe('carol'); // most wins first
    expect(by.alice.median).toBeCloseTo((haversineKm(60.05, 7, 60, 7) + haversineKm(-13.1, -72, -13, -72)) / 2, 3);
  });

  it('games: a tree with distinct players at every level', () => {
    const t = table();
    const tree = gamesLens(t, select(t, EMPTY_QUERY, null));
    const gauntlet = tree.find((g) => t.games[g.game] === 'TPG Gauntlet')!;
    expect(gauntlet.rounds).toBe(3);
    expect(gauntlet.players).toBe(3);
    expect(gauntlet.seasons[0].rounds.map((r) => t.rounds[r.round].round)).toEqual(['1', '2', '3']);
    expect(gauntlet.seasons[0].rounds[0].players).toBe(3);
    expect(tree[0].game).toBe(gauntlet.game); // most rounds first
  });

  it('places: submissions per country they were made from', async () => {
    const t = table();
    const places = await tagPlaces(
      t,
      (coords) => coords.map((c) => (c.lng > 100 ? { code: 'JP', name: 'Japan' } : c.lat > 50 ? { code: 'NO', name: 'Norway' } : null)),
      { pause: async () => {} },
    );
    expect(places.names[places.codes.indexOf('JP')]).toBe('Japan');
    const rows = placesLens(t, select(t, EMPTY_QUERY, places), places);
    const jp = rows.find((r) => r.country >= 0 && places.codes[r.country] === 'JP')!;
    expect(jp).toMatchObject({ submissions: 2, players: 2 });
    const no = rows.find((r) => r.country >= 0 && places.codes[r.country] === 'NO')!;
    expect(no).toMatchObject({ submissions: 3, players: 3 });
    // and a country area works once countries are in
    expect(select(t, q({ area: { kind: 'country', code: 'JP' } }), places).persons).toBe(2);
  });

  it('a spot just off the simplified coast takes the nearest country; the open sea stays nowhere', async () => {
    const t = table();
    // "Norway" starts at 60.1°N: Alice (60.05) is 5.5 km short, the R1 target (60.0) 11 km.
    const lookup = (coords: { lat: number; lng: number }[]) => coords.map((c) => (c.lat >= 60.1 ? { code: 'NO', name: 'Norway' } : null));
    const near = await tagPlaces(t, lookup, { pause: async () => {} });
    const off = await tagPlaces(t, lookup, { pause: async () => {}, nearKm: [] });
    const r1 = roundIdx(t, 'TPG Gauntlet', '3', '1');
    const alice = [...Array(t.n).keys()].find((i) => t.round[i] === r1 && t.person[i] === personIdx(t, 'alice'))!;
    expect(off.loc[t.loc[alice]]).toBe(-1);
    expect(near.codes[near.loc[t.loc[alice]]]).toBe('NO');
    expect(near.codes[near.target[r1]]).toBe('NO');
    expect(near.target[roundIdx(t, 'TPG Gauntlet', '3', '2')]).toBe(-1); // Peru, nowhere near
  });
});

describe('focus', () => {
  it('round standings: best submission per person, in finishing order', () => {
    const t = table();
    const st = roundStandings(t, roundIdx(t, 'TPG Gauntlet', '3', '1'));
    expect(st.map((s) => t.persons[s.person].key)).toEqual(['alice', 'bob', 'carol']);
    expect(st.map((s) => s.placing)).toEqual([1, 2, 3]);
  });

  it('neighbour rounds step through the season', () => {
    const t = table();
    const r2 = roundIdx(t, 'TPG Gauntlet', '3', '2');
    const { prev, next } = neighbourRounds(t, r2);
    expect(t.rounds[prev].round).toBe('1');
    expect(t.rounds[next].round).toBe('3');
    expect(neighbourRounds(t, prev).prev).toBe(-1);
  });

  it('a player profile lists their games', () => {
    const t = table();
    const prof = playerProfile(t, select(t, q({ players: ['bob'] }), null), personIdx(t, 'bob'));
    expect(prof).toMatchObject({ submissions: 4, rounds: 4, wins: 1 });
    // Most rounds first; Japan beats Ambiguous on wins (bob was closest there).
    expect(prof.games.map((g) => t.games[g.game])).toEqual(['TPG Gauntlet', 'Japan TPG', 'Ambiguous TPG']);
    expect(prof.games.map((g) => g.wins)).toEqual([0, 1, 0]);
  });

  it("a player's countries: submissions, rounds, spots and wins from each", async () => {
    const t = table();
    const places = await tagPlaces(
      t,
      (coords) => coords.map((c) => (c.lng > 100 ? { code: 'JP', name: 'Japan' } : c.lat > 50 ? { code: 'NO', name: 'Norway' } : null)),
      { pause: async () => {} },
    );
    const cs = playerCountries(t, select(t, q({ players: ['bob'] }), null), personIdx(t, 'bob'), places);
    // Peru and the decoy round are nowhere: left out. One each, and the win puts Japan first.
    expect(cs.map((c) => places.codes[c.country])).toEqual(['JP', 'NO']);
    expect(cs.map((c) => [c.submissions, c.rounds, c.spots, c.wins])).toEqual([
      [1, 1, 1, 1],
      [1, 1, 1, 0],
    ]);
    expect(cs[0].rows.every((id) => t.person[id] === personIdx(t, 'bob'))).toBe(true);
  });

  it("a player's rounds, newest first, with their best submission", () => {
    const t = table();
    const rs = playerRounds(t, select(t, q({ players: ['carol'], games: [{ game: 'TPG Gauntlet' }] }), null), personIdx(t, 'carol'));
    expect(rs.map((r) => t.rounds[r.round].round)).toEqual(['3', '2', '1']);
    expect(rs.map((r) => r.placing)).toEqual([1, 1, 3]);
  });

  it('head to head compares placings first, then distance', () => {
    const t = table();
    const sel = select(t, q({ players: ['alice', 'bob'] }), null);
    const h = headToHead(t, sel, personIdx(t, 'alice'), personIdx(t, 'bob'));
    expect(h.together).toBe(3);
    // R1 and R2: alice closer. Ambiguous: no distances, alice placed 1st.
    expect(h.aAhead).toBe(3);
    expect(h.bAhead).toBe(0);
    const amb = h.duels.find((d) => t.games[t.rounds[d.round].game] === 'Ambiguous TPG')!;
    expect(amb.winner).toBe('a');
  });

  it('a spot lists rounds with their target nearby and who submitted there', () => {
    const t = table();
    const area = { kind: 'circle' as const, lat: 35.7, lng: 139.7, km: 30 };
    const s = spotSummary(t, select(t, q({ area }), null), area, area.km);
    expect(s.rounds.map((a) => t.games[t.rounds[a.round].game])).toEqual(['Japan TPG']);
    expect(s.players).toBe(1);
    expect(t.persons[s.top[0].person].key).toBe('bob');
  });
});

describe('one submission', () => {
  // Zed uses one spot in two rounds of A, and again under another name in B.
  const t = buildTable(
    buildIndex([
      target('A', '1', '1', 0, 0),
      submission('A', '1', '1', 'Zed', 10, 10),
      target('A', '1', '2', 0, 0),
      submission('A', '1', '2', 'Zed', 10 + 1e-5, 10),
      target('B', '1', '1', 0, 0),
      submission('B', '1', '1', 'zed2', 10, 10, '', 'CG'),
      target('B', '1', '2', 0, 0),
      submission('B', '1', '2', 'Zed', 20, 20),
    ]),
    { zed: ['zed2'] },
  );
  const rowIn = (game: string, round: string) =>
    [...Array(t.n).keys()].find((i) => t.games[t.rounds[t.round[i]].game] === game && t.rounds[t.round[i]].round === round)!;
  const label = (i: number) => `${t.games[t.rounds[t.round[i]].game]} ${t.rounds[t.round[i]].round}`;

  it('lists every round the spot was used in, across names', () => {
    expect(usesOf(t, rowIn('A', '1')).map(label)).toEqual(['A 1', 'A 2', 'B 1']);
    expect(usesOf(t, rowIn('B', '2')).map(label)).toEqual(['B 2']);
  });

  it('groups uses per game, most used first', () => {
    const g = usesByGame(t, usesOf(t, rowIn('A', '1')));
    expect(g.map((x) => [t.games[x.game], x.rows.length])).toEqual([
      ['A', 2],
      ['B', 1],
    ]);
  });

  it('counts one spot under two names as one spot', async () => {
    const places = await tagPlaces(t, (coords) => coords.map(() => ({ code: 'NO', name: 'Norway' })), { pause: async () => {} });
    const [no] = playerCountries(t, select(t, q({ players: ['zed'] }), null), t.personByKey.get('zed')!, places);
    expect(no).toMatchObject({ submissions: 4, rounds: 4, spots: 2 });
  });

  it('finds the spots a player used more than once', () => {
    const sel = select(t, q({ players: ['zed'] }), null);
    const spots = reusedSpots(t, sel, t.personByKey.get('zed')!);
    expect(spots).toHaveLength(1);
    expect(spots[0]).toMatchObject({ rounds: 2, games: 1 });
  });
});

describe('games search', () => {
  it('reads season and round from trailing numbers or s/r shorthand', () => {
    expect(parseGameQuery('gauntlet 3 7', [])).toMatchObject({ words: ['gauntlet'], season: '3', round: '7' });
    expect(parseGameQuery('japan s1 r4', [])).toMatchObject({ words: ['japan'], season: '1', round: '4' });
    expect(parseGameQuery('season 2 world', [])).toMatchObject({ words: ['world'], season: '2' });
    expect(parseGameQuery('us gauntlet', ['US', 'CG'])).toMatchObject({ words: ['gauntlet'], server: 'US' });
  });

  it('offers the round, then its season, then the game', () => {
    const t = table();
    const s = searchGames(t, 'gauntlet 3 2');
    expect(s.map((x) => refLabel(x.ref))).toEqual(['TPG Gauntlet › Season 3 › Round 2', 'TPG Gauntlet › Season 3', 'TPG Gauntlet']);
  });

  it('a server on its own offers every game on it', () => {
    const t = table();
    expect(searchGames(t, 'cg')[0].ref).toEqual({ server: 'CG' });
  });
});

describe('colour', () => {
  it("auto picks players, then a round's podium, then a season's rounds, then games", () => {
    const t = table();
    expect(resolveColour('auto', t, select(t, q({ players: ['alice', 'bob'] }), null))).toBe('player');
    expect(resolveColour('auto', t, select(t, q({ games: [{ game: 'TPG Gauntlet', season: '3', round: '1' }] }), null))).toBe('placing');
    expect(resolveColour('auto', t, select(t, q({ games: [{ game: 'TPG Gauntlet', season: '3' }] }), null))).toBe('round');
    expect(resolveColour('auto', t, select(t, EMPTY_QUERY, null))).toBe('game');
    expect(resolveColour('distance', t, select(t, EMPTY_QUERY, null))).toBe('distance');
  });

  it('players keep the order they were picked in', () => {
    const t = table();
    const c = categories('player', t, select(t, q({ players: ['carol', 'alice'] }), null));
    expect(c.entries.map((e) => e.label)).toEqual(['Carol', 'Alice']);
  });
});

describe('paint', () => {
  it('hides rows outside the selection and draws the podium on top', () => {
    const t = table();
    const sel = select(t, q({ games: [{ game: 'TPG Gauntlet', season: '3', round: '1' }] }), null);
    const p = paintRows(t, sel, 'placing');
    const inRound = new Set(sel.rows);
    for (let i = 0; i < t.n; i++) if (!inRound.has(i)) expect(p.colour[i]).toBe(HIDDEN);
    const byName = (k: string) => [...sel.rows].find((i) => t.person[i] === personIdx(t, k))!;
    expect(p.palette[p.colour[byName('alice')]]).toBe(MEDALS[0]);
    expect(p.order[byName('alice')]).toBeGreaterThan(p.order[byName('bob')]);
    expect(p.order[byName('bob')]).toBeGreaterThan(p.order[byName('carol')]);
  });

  it('draws closer submissions on top when colouring by distance', () => {
    const t = table();
    const sel = select(t, q({ games: [{ game: 'TPG Gauntlet', season: '3', round: '2' }] }), null);
    const p = paintRows(t, sel, 'distance');
    const rows = [...sel.rows].sort((a, b) => t.dist[a] - t.dist[b]);
    expect(p.order[rows[0]]).toBeGreaterThanOrEqual(p.order[rows[rows.length - 1]]);
  });

  it('puts picked players above everyone else', () => {
    const t = table();
    const sel = select(t, q({ players: ['bob'] }), null);
    const p = paintRows(t, sel, 'player');
    expect(p.palette.length).toBe(2); // bob + the grey fallback
    for (const id of sel.rows) expect(p.order[id]).toBe(200);
  });
});

describe('url', () => {
  it('round-trips the whole state', () => {
    const state = {
      query: {
        players: ['alice', 'bob'],
        games: [
          { server: 'US', game: 'TPG Gauntlet', season: '3' },
          { game: 'Odd~Name', season: '' },
        ],
        area: { kind: 'circle' as const, lat: 64.14612, lng: -21.93846, km: 25 },
      },
      lens: 'games' as const,
      colour: 'round' as const,
      sort: 'median' as const,
    };
    const back = readState(writeState(state));
    expect(back.query.players).toEqual(state.query.players);
    expect(back.query.games).toEqual(state.query.games);
    expect(back.query.area).toEqual({ kind: 'circle', lat: 64.14612, lng: -21.93846, km: 25 });
    expect(back).toMatchObject({ lens: 'games', colour: 'round', sort: 'median' });
  });

  it('the default state is an empty query string', () => {
    expect(writeState(DEFAULT_STATE)).toBe('');
    expect(readState('')).toEqual(DEFAULT_STATE);
  });

  it('keeps an empty season apart from no season', () => {
    expect(decodeRef(encodeRef({ game: 'X', season: '' }))).toEqual({ game: 'X', season: '' });
    expect(decodeRef(encodeRef({ game: 'X' }))).toEqual({ game: 'X' });
    expect(decodeRef('junk')).toBeNull();
  });
});

describe('selectionCsv', () => {
  const csvOf = (query: Partial<Query>) => {
    const t = table();
    return selectionCsv(t, select(t, q(query), null), null);
  };
  const col = (out: { headers: string[]; cols: string[][] }, name: string) => out.cols[out.headers.indexOf(name)];

  it('a round: one line per submission, by placing, with distance and target', () => {
    const out = csvOf({ games: [{ game: 'TPG Gauntlet', season: '3', round: '1' }] });
    expect(col(out, 'Player')).toEqual(['Alice', 'Bob', 'Carol']);
    expect(col(out, 'Placing')).toEqual(['1', '2', '3']); // by distance, not the map's listing order
    expect(col(out, 'Latitude')).toEqual(['60.05', '60.2', '62']);
    expect(col(out, 'Target latitude')).toEqual(['60', '60', '60']);
    expect(Number(col(out, 'Distance (km)')[0])).toBeCloseTo(haversineKm(60.05, 7, 60, 7), 2);
    expect(col(out, 'Server')).toEqual(['US', 'US', 'US']);
  });

  it('a player: every round they played, in game, season and round order, aliases folded in', () => {
    const out = csvOf({ players: ['alice'] });
    expect(col(out, 'Game')).toEqual(['Ambiguous TPG', 'TPG Gauntlet', 'TPG Gauntlet']);
    expect(col(out, 'Round')).toEqual(['1', '1', '2']);
    expect(col(out, 'Player')).toEqual(['Alice', 'Alice', 'Alice']);
  });

  it('a round with decoys has no distance or target, and keeps its recorded placing', () => {
    const out = csvOf({ games: [{ game: 'Ambiguous TPG' }] });
    expect(col(out, 'Distance (km)')).toEqual(['', '']);
    expect(col(out, 'Target latitude')).toEqual(['', '']);
    expect(col(out, 'Placing')).toEqual(['1', '2']);
  });

  it('a combination: two players across one season', () => {
    const out = csvOf({ players: ['bob', 'carol'], games: [{ game: 'TPG Gauntlet', season: '3' }] });
    expect(out.cols[0].length).toBe(5); // Bob R1 R2, Carol R1 R2 R3
    expect(col(out, 'Round')).toEqual(['1', '1', '2', '2', '3']);
  });

  it('names the file after the query', () => {
    expect(csvFileName('Player A · TPG Gauntlet › S3')).toBe('tpg-player-a-tpg-gauntlet-s3.csv');
    expect(csvFileName('Everything')).toBe('tpg-everything.csv');
    expect(csvFileName('Café · Around 48.86, 2.29')).toBe('tpg-cafe-around-48-86-2-29.csv');
    expect(csvFileName('')).toBe('tpg-submissions.csv');
  });
});

describe('selectionCsv → the CSV editor', () => {
  it('imports back with the submission as the position and the player as the name', () => {
    const t = table();
    const { headers, cols } = selectionCsv(t, select(t, q({ games: [{ game: 'TPG Gauntlet', season: '3', round: '1' }] }), null), null);
    const parsed = parseImport(toCsv(headers, cols), 'tpg-tpg-gauntlet-s3-r1.csv');
    expect(parsed.roles.lat).toBe(headers.indexOf('Latitude'));
    expect(parsed.roles.lng).toBe(headers.indexOf('Longitude'));
    expect(parsed.roles.name).toBe(headers.indexOf('Player'));
  });
});
