// The golden cases: generated synthetic tracker indexes, everything the engine computes over them,
// and the tiler worker's script, with how what they produce is pinned. The digests in
// *.golden.test.ts are a recording of these same cases run through a reference engine and tiler,
// the reference worker body run as a module with its globals (addEventListener, postMessage)
// stubbed, a fresh instance per script. The indexes come from @tpg-kit/tracker's buildIndex.
// So a passing
// test says: the same index, aliases, query and settings give the same table, selections, lenses,
// views, searches, paints, URLs, CSVs, countries, tiles and replies, bit for bit.
//
// Every index is generated from a seed: players named player-<letters>, games "Game <LETTERS>",
// seasons and rounds of every label shape, rounds with one target, decoys or none, submissions near
// and far, repeats on one spot, exact ties, recorded placings of every shape, servers and hosts.
// The default locale is pinned (pinDefaultLocale): table.ts's collator and the index's
// localeCompare sort by it. A digest is SHA-256 over the canonical text below, written with the
// letters a-p for the hex digits 0-f.
//
// This file imports types only from the package (and node:crypto and @tpg-kit/tracker), so a
// harness can run it against a reference implementation.

import { createHash } from 'node:crypto';
import { buildIndex, type AliasMap, type ImportRow, type PlayerIndex } from '@tpg-kit/tracker';
import type * as Explorer from './index';
import type { Request as TileRequest, Response as TileResponse } from './tiles/messages';

type X = typeof Explorer;
type Table = Explorer.Table;
type Places = Explorer.Places;
type Query = Explorer.Query;
type Selection = Explorer.Selection;

// ─── Digests ─────────────────────────────────────────────────────────────────────────────────

const toLetters = (hex: string) => hex.replace(/[0-9a-f]/g, (c) => 'abcdefghijklmnop'[Number.parseInt(c, 16)]);
const sha = (data: string | Uint8Array) => createHash('sha256').update(data).digest('hex');
export const digest = (text: string): string => toLetters(sha(text));

const bits = (n: number) => {
  const view = new DataView(new ArrayBuffer(8));
  view.setFloat64(0, n);
  return Array.from(new Uint8Array(view.buffer), (b) => b.toString(16).padStart(2, '0')).join('');
};

/**
 * A bit-exact, order-keeping text for a value: every number as its IEEE-754 bits, a typed array by
 * its type, length and the SHA-256 of its bytes, a Map and a Set in their own order, an Error by
 * its class, name and message, an object in its own key order.
 */
export function canon(v: unknown): string {
  if (v === null) return 'null';
  if (v === undefined) return 'undef';
  if (typeof v === 'number') return `n:${bits(v)}`;
  if (typeof v === 'string') return `s:${JSON.stringify(v)}`;
  if (typeof v === 'boolean') return `b:${v}`;
  if (typeof v === 'function') return 'fn';
  if (ArrayBuffer.isView(v)) return `${v.constructor.name}#${v.byteLength}:${sha(new Uint8Array(v.buffer, v.byteOffset, v.byteLength))}`;
  if (v instanceof Map) return `Map{${[...v].map(([k, x]) => `${canon(k)}=>${canon(x)}`).join(',')}}`;
  if (v instanceof Set) return `Set{${[...v].map(canon).join(',')}}`;
  if (v instanceof Error) return `Error(${v.constructor.name},${JSON.stringify(v.name)},${JSON.stringify(v.message)})`;
  if (Array.isArray(v)) return `[${v.map(canon).join(',')}]`;
  if (typeof v === 'object') {
    const o = v as Record<string, unknown>;
    return `{${Object.keys(o)
      .map((k) => `${JSON.stringify(k)}:${canon(o[k])}`)
      .join(',')}}`;
  }
  return `?${typeof v}`;
}

/** Named cases, digested per section. */
class Sections {
  private parts = new Map<string, string[]>();
  add(section: string, label: string, value: unknown) {
    let list = this.parts.get(section);
    if (!list) {
      list = [];
      this.parts.set(section, list);
    }
    list.push(`${label}=${canon(value)}`);
  }
  /** Record fn's value, or what it threw. */
  run(section: string, label: string, fn: () => unknown) {
    let value: unknown;
    try {
      value = fn();
    } catch (e) {
      value = { threw: e };
    }
    this.add(section, label, value);
  }
  digests(): Record<string, string> {
    const out: Record<string, string> = {};
    for (const [k, v] of this.parts) out[k] = `${v.length} ${digest(v.join('\n'))}`;
    return out;
  }
}

/** mulberry32: a small seeded generator. */
export function rng(seed: number): () => number {
  let t = seed >>> 0;
  return () => {
    t = (t + 0x6d2b79f5) >>> 0;
    let r = Math.imul(t ^ (t >>> 15), 1 | t);
    r = (r + Math.imul(r ^ (r >>> 7), 61 | r)) ^ r;
    return ((r ^ (r >>> 14)) >>> 0) / 4294967296;
  };
}

/** a, b, …, z, aa, ab, …: letters only, so synthetic names carry no digit runs. */
export function letters(i: number): string {
  let s = '';
  let k = i + 1;
  while (k > 0) {
    k -= 1;
    s = String.fromCharCode(97 + (k % 26)) + s;
    k = Math.floor(k / 26);
  }
  return s;
}

// ─── The locale ──────────────────────────────────────────────────────────────────────────────

/** The locale the default falls back to while the goldens run. */
export const PINNED_LOCALE = 'en-US';

/**
 * Pin the default locale of Intl.Collator (table.ts builds its collator when it's imported, so pin
 * before importing the engine) and of String#localeCompare (buildIndex orders a spot's uses by
 * it). A locale the caller names passes through. Returns the undo; a collator made meanwhile
 * keeps the pinned locale.
 */
export function pinDefaultLocale(): () => void {
  const Collator = Intl.Collator;
  const localeCompare = String.prototype.localeCompare;
  function Pinned(locales?: string | string[], options?: Intl.CollatorOptions) {
    return new Collator(locales ?? PINNED_LOCALE, options);
  }
  Pinned.prototype = Collator.prototype;
  Pinned.supportedLocalesOf = Collator.supportedLocalesOf;
  (Intl as { Collator: unknown }).Collator = Pinned;
  String.prototype.localeCompare = function (this: string, that: string, locales?: Intl.LocalesArgument, options?: Intl.CollatorOptions) {
    return localeCompare.call(this, that, locales ?? PINNED_LOCALE, options);
  };
  return () => {
    (Intl as { Collator: unknown }).Collator = Collator;
    String.prototype.localeCompare = localeCompare;
  };
}

// ─── Synthetic tracker data ──────────────────────────────────────────────────────────────────

export interface IndexShape {
  seed: number;
  players: number;
  games: number;
  /** Up to this many seasons per game, and rounds per season. */
  seasons: number;
  rounds: number;
  /** Shares: rounds with a decoy, rounds with no target, ranked submissions, players per round. */
  decoys?: number;
  noTarget?: number;
  ranked?: number;
  turnout?: number;
}

const SERVERS = ['US', 'CG', 'AU', ''];
const RANKS = ['1', '2', '3', '20-22', ' 4', 'x', '7th', '0'];
const SEASONS = ['1', '2', '3', '2.5', '', 'Spring', '10'];
const ROUNDS = ['1', '2', '3', '4', '5', '6', '7', '8', '9', '10', '11', '12', '', 'Final', 'Bonus'];

/** The import rows of a synthetic tracker: what buildIndex reads. */
export function syntheticRows(o: IndexShape): ImportRow[] {
  const r = rng(o.seed);
  const pick = <T>(a: T[]): T => a[Math.floor(r() * a.length)];
  const rows: ImportRow[] = [];
  const players = Array.from({ length: o.players }, (_, i) => `player-${letters(i)}`);
  // Some submissions come under another spelling: the case, or a trailing digit.
  const spell = (p: string) => (r() < 0.1 ? p.toUpperCase() : r() < 0.05 ? `${p}2` : p);
  const home = new Map<string, [number, number][]>();
  for (const p of players)
    home.set(
      p,
      Array.from({ length: 1 + Math.floor(r() * 3) }, () => [r() * 130 - 60, r() * 360 - 180]),
    );
  const row = (
    game: string,
    season: string,
    round: string,
    type: 'guess' | 'answer',
    username: string,
    lat: number,
    lng: number,
    rank: string,
    server: string,
    mid: string,
    host?: string,
  ): ImportRow => ({ game, season, round, type, username, lat, lng, distance: '', rank, source_mid: mid, discord_server: server, host });
  for (let g = 0; g < o.games; g++) {
    const game = `Game ${letters(g).toUpperCase()}`;
    const server = pick(SERVERS);
    const host = r() < 0.7 ? `host-${letters(g % 5)}` : undefined;
    const seasons = SEASONS.slice(0, 1 + Math.floor(r() * o.seasons));
    for (const season of seasons) {
      const nRounds = 1 + Math.floor(r() * o.rounds);
      for (let k = 0; k < nRounds; k++) {
        const round = r() < 0.95 ? ROUNDS[k % ROUNDS.length] : pick(ROUNDS);
        const tLat = r() * 140 - 70;
        const tLng = r() * 360 - 180;
        const kind = r();
        const noTarget = o.noTarget ?? 0.08;
        if (kind >= noTarget) {
          rows.push(row(game, season, round, 'answer', '', tLat, tLng, '', server, 'mid-a', host));
          if (kind < noTarget + (o.decoys ?? 0.1)) {
            rows.push(row(game, season, round, 'answer', '', tLat + 5 + r() * 10, tLng, '', server, 'mid-a', host));
          } else if (r() < 0.2) {
            // The same spot from a second source, under 1 km away: still one target.
            rows.push(row(game, season, round, 'answer', '', tLat + 1e-3, tLng, '', server, 'mid-b'));
          }
        }
        let rank = 0;
        const tie: [number, number] = [tLat + (r() - 0.5) * 2, tLng + (r() - 0.5) * 2];
        for (const p of players) {
          if (r() > (o.turnout ?? 0.5)) continue;
          const subs = r() < 0.15 ? 2 : 1;
          for (let s = 0; s < subs; s++) {
            const m = r();
            let lat: number;
            let lng: number;
            if (m < 0.25) [lat, lng] = pick(home.get(p)!);
            else if (m < 0.3)
              [lat, lng] = tie; // exact ties between players
            else if (m < 0.35)
              [lat, lng] = [pick(home.get(p)!)[0] + 3e-5, pick(home.get(p)!)[1]]; // inside the index's 10 m merge
            else {
              const km = 10 ** (r() * 4);
              lat = tLat + ((r() - 0.5) * km) / 55;
              lng = tLng + ((r() - 0.5) * km) / 55;
            }
            lat = Math.max(-89.99, Math.min(89.99, lat));
            lng = ((lng + 540) % 360) - 180;
            const rk = r() < (o.ranked ?? 0.4) ? (r() < 0.8 ? String(++rank) : pick(RANKS)) : '';
            rows.push(row(game, season, round, 'guess', spell(p), lat, lng, rk, r() < 0.9 ? server : pick(SERVERS), 'mid-a', host));
          }
        }
      }
    }
  }
  return rows;
}

export const syntheticIndex = (o: IndexShape): PlayerIndex => buildIndex(syntheticRows(o));

/** Fold some handles into others: canonicals in the index or not, aliases in the index or not. */
export function syntheticAliases(index: PlayerIndex, seed: number): AliasMap {
  const r = rng(seed);
  const hs = index.users.map((u) => u.h);
  const out: AliasMap = {};
  for (let i = 0; i + 1 < hs.length; i += 4) if (r() < 0.5) out[hs[i]] = [hs[i + 1]];
  out['player-nobody'] = ['player-ghost'];
  if (hs.length > 6) out['player-absent'] = [hs[hs.length - 1], hs[hs.length - 2]];
  return out;
}

/** An older index: no rounds, hosts or targets; 4-tuple uses; a spot with no uses array. */
export function olderIndex(answers = false): PlayerIndex {
  return {
    games: ['Game A', 'Game B'],
    servers: ['US', 'CG'],
    users: [
      {
        h: 'player-a',
        d: 'Player-A',
        stem: 'player-a',
        n: 3,
        p: [
          [
            10,
            20,
            [
              [0, '1', '1', 0],
              [0, '1', '2', 0, '1'],
            ],
          ],
          [11, 21, [[1, '', '', 1]]],
        ],
      },
      {
        h: 'player-b',
        d: 'player-b',
        stem: 'player-b',
        n: 2,
        p: [
          [10.5, 20.5, [[0, '1', '1', 1, '2']]],
          [40, -95, null as never],
        ],
      },
      { h: 'player-c', d: 'Player C', stem: 'player-c', n: 1, p: [[-30, 15, [[1, '', '', 0]]]] },
    ],
    ...(answers
      ? {
          answers: [
            [0, '1', '1', 10.2, 20.2],
            [1, '', '', -30.5, 15.5],
          ],
        }
      : {}),
  } as unknown as PlayerIndex;
}

/** The corpus: [tag, index, aliases]. */
export function goldenIndexes(): [string, PlayerIndex, AliasMap][] {
  const shapes: IndexShape[] = [
    { seed: 1, players: 6, games: 2, seasons: 2, rounds: 3 },
    { seed: 2, players: 22, games: 4, seasons: 3, rounds: 5, decoys: 0.2, noTarget: 0.1 },
    { seed: 3, players: 30, games: 4, seasons: 3, rounds: 6, ranked: 0.8, turnout: 0.3 },
    { seed: 4, players: 10, games: 8, seasons: 1, rounds: 2, ranked: 0, turnout: 0.9 },
  ];
  const out: [string, PlayerIndex, AliasMap][] = [];
  for (const sh of shapes) {
    const index = syntheticIndex(sh);
    out.push([`s${sh.seed}`, index, syntheticAliases(index, sh.seed)]);
  }
  out.push(['s1.noalias', out[0][1], {}]);
  out.push(['older', olderIndex(), { 'player-a': ['player-c'] }]);
  out.push(['olderAnswers', olderIndex(true), undefined as unknown as AliasMap]);
  out.push(['empty', { games: [], servers: [], users: [] }, {}]);
  return out;
}

// ─── The engine ──────────────────────────────────────────────────────────────────────────────

/** A deterministic country lookup: made-up two-letter codes on a grid, with sea in between. */
export const lookup: Explorer.CountryLookup = (coords) =>
  coords.map(({ lat, lng }) => {
    const a = Math.floor((lat + 90) / 9);
    const b = Math.floor((lng + 180) / 12);
    if ((a * 7 + b * 3) % 5 === 0) return null; // the sea
    if ((a + b) % 11 === 0) return { code: '', name: 'Nowhere' }; // no single code
    const code = String.fromCharCode(65 + (a % 26)) + String.fromCharCode(65 + (b % 26));
    return { code, name: (a + b) % 4 === 0 ? '' : `Country ${code}` };
  });

const GAME_TEXTS = [
  '',
  'game',
  'game a',
  'game b 2',
  'game c s3 r4',
  'season 2 game',
  'round 3',
  'us',
  'cg game',
  'au',
  'g 1 2',
  'game a 2.5',
  'r7',
  's1',
  'GAME A 1 1',
  'zz',
  'game spring',
  'game final',
  '  game   b  ',
];
const URLS = [
  '',
  '?p=player-a,player-b',
  '?g=~.Game%20A~.1~.2&g=.US~~~',
  '?a=c:jp',
  '?a=c:JPN',
  '?a=o:10,20,5',
  '?a=o:91,0,5',
  '?a=o:10,20,-1',
  '?a=v:95,30,-170,40',
  '?a=v:1,2,3',
  '?a=x:1',
  '?a=c',
  '?l=games&c=round&sort=median',
  '?l=bad&c=bad&sort=bad',
  '?g=junk',
  '?g=~~~',
  '?g=.a%7Eb~.%25~.~',
  '?p=%20,%20',
  '?a=o:,1,2',
  '?a=v:1,2,3,4,5',
];
const NAMES = [
  '',
  'Everything',
  'Player A · Game A › S3',
  'Café · Around 48.86, 2.29',
  'ÀÉÎÕÜ ñ',
  '---',
  'a'.repeat(120),
  'Game  B  ›  Season 2 › Round 7',
  'x-y-z-',
];
const MODES = ['auto', 'player', 'round', 'game', 'placing', 'distance', 'plain'] as const;

function queriesFor(t: Table, places: Places | null): Query[] {
  const persons = t.persons.map((p) => p.key);
  const games = t.games;
  return [
    { players: [], games: [], area: null },
    { players: persons.slice(0, 1), games: [], area: null },
    { players: persons.slice(0, 2), games: [], area: null },
    { players: persons.slice(0, 9), games: [], area: null },
    { players: ['player-missing', ...persons.slice(3, 4)], games: [], area: null },
    { players: [], games: [{ server: 'US' }], area: null },
    { players: [], games: [{ server: '' }], area: null },
    { players: [], games: [{ game: games[0] }], area: null },
    { players: [], games: games.slice(0, 3).map((game) => ({ game })), area: null },
    ...t.rounds.slice(0, 3).map((R) => ({ players: [], games: [{ game: t.games[R.game], season: R.season, round: R.round }], area: null })),
    ...t.rounds.slice(0, 2).map((R) => ({ players: [], games: [{ game: t.games[R.game], season: R.season }], area: null })),
    { players: [], games: [{ game: 'Nope' }], area: null },
    { players: [], games: [], area: { kind: 'circle', lat: 10, lng: 20, km: 3000 } },
    { players: [], games: [], area: { kind: 'view', west: 95, south: -30, east: -170, north: 40 } },
    { players: [], games: [], area: { kind: 'view', west: -20, south: -60, east: 60, north: 60 } },
    { players: [], games: [], area: { kind: 'country', code: places?.codes[0] ?? 'AA' } },
    { players: persons.slice(0, 3), games: [{ game: games[0] }], area: { kind: 'circle', lat: 0, lng: 0, km: 8000 } },
  ];
}

function battery(X: X, out: Sections, tag: string, t: Table, places: Places | null) {
  const r = rng(99);
  const sels: Selection[] = queriesFor(t, places).map((q, i) => {
    const s = X.select(t, q, places);
    out.add('select', `${tag}.${i}`, s);
    const up: Query[] = [];
    let cur: Query | null = q;
    while (cur && up.length < 12) {
      up.push(cur);
      cur = X.upQuery(cur);
    }
    out.add('upQuery', `${tag}.${i}`, up);
    return s;
  });
  sels.forEach((s, i) => {
    for (const sort of ['wins', 'rounds', 'submissions', 'median'] as const) out.run('lenses', `${tag}.${i}.players.${sort}`, () => X.playersLens(t, s, sort));
    out.run('lenses', `${tag}.${i}.players.default`, () => X.playersLens(t, s));
    out.run('lenses', `${tag}.${i}.games`, () => X.gamesLens(t, s));
    if (places) out.run('lenses', `${tag}.${i}.places`, () => X.placesLens(t, s, places));
    for (const mode of MODES) {
      const resolved = X.resolveColour(mode, t, s);
      out.add('colour', `${tag}.${i}.${mode}`, resolved);
      out.run('paint', `${tag}.${i}.${mode}`, () => X.paintRows(t, s, resolved));
    }
    for (const kind of ['player', 'round', 'game'] as const) out.run('colour', `${tag}.${i}.cats.${kind}`, () => X.categories(kind, t, s));
    out.run('csv', `${tag}.${i}`, () => X.selectionCsv(t, s, places));
    const ps = [...new Set(Array.from(s.rows, (row) => t.person[row]))].slice(0, 3);
    for (const p of ps) {
      out.run('focus', `${tag}.${i}.profile.${p}`, () => X.playerProfile(t, s, p));
      out.run('focus', `${tag}.${i}.rounds.${p}`, () => X.playerRounds(t, s, p));
      out.run('focus', `${tag}.${i}.reused.${p}`, () => [X.reusedSpots(t, s, p), X.reusedSpots(t, s, p, 1), X.reusedSpots(t, s, p, 50)]);
      if (places) out.run('focus', `${tag}.${i}.countries.${p}`, () => X.playerCountries(t, s, p, places));
    }
    for (let a = 0; a + 1 < ps.length; a++)
      out.run('focus', `${tag}.${i}.h2h.${ps[a]}`, () => [X.headToHead(t, s, ps[a], ps[a + 1]), X.headToHead(t, s, ps[a + 1], ps[a])]);
    out.run('focus', `${tag}.${i}.spot`, () => [X.spotSummary(t, s, { lat: 10, lng: 20 }, 2500), X.spotSummary(t, s, { lat: -40, lng: 70 }, 0)]);
  });
  for (let rr = 0; rr < t.rounds.length; rr++) {
    out.run('focus', `${tag}.standings.${rr}`, () => X.roundStandings(t, rr));
    out.run('focus', `${tag}.neighbours.${rr}`, () => X.neighbourRounds(t, rr));
  }
  for (let k = 0; k < Math.min(t.n, 25); k++) {
    const row = Math.floor(r() * t.n);
    out.run('focus', `${tag}.uses.${row}`, () => {
      const u = X.usesOf(t, row);
      return [u, X.usesByGame(t, u)];
    });
  }
  return sels;
}

function tiles(X: X, out: Sections, tag: string, t: Table, sels: Selection[]) {
  const r = rng(5);
  const tiler = new X.PointTiler();
  tiler.setPoints(t.lat, t.lng);
  let v = 0;
  for (const s of sels.slice(0, 4)) {
    for (const mode of ['placing', 'distance', 'player', 'game', 'round', 'plain'] as const) {
      tiler.setPaint(++v, X.paintRows(t, s, mode));
      const cut: unknown[] = [v, tiler.hasVersion(v), tiler.hasVersion(v - 4), tiler.hasVersion(v - 3)];
      const zMax = mode === 'plain' ? 3 : 1;
      for (let z = 0; z <= zMax; z++) for (let x = 0; x < 2 ** z; x++) for (let y = 0; y < 2 ** z; y++) cut.push(tiler.tile(v, z, x, y));
      for (let k = 0; k < 3 && t.n; k++) {
        // A deep tile under a submission, its neighbour, and an evicted version.
        const row = Math.floor(r() * t.n);
        const z = 4 + Math.floor(r() * 9);
        const sin = Math.sin((t.lat[row] * Math.PI) / 180);
        const x = Math.floor(((t.lng[row] + 180) / 360) * 2 ** z);
        const y = Math.floor((0.5 - Math.log((1 + sin) / (1 - sin)) / (4 * Math.PI)) * 2 ** z);
        cut.push([z, x, y, tiler.tile(v, z, x, y), tiler.tile(v, z, x + 1, y), tiler.tile(v - 5, z, x, y)]);
      }
      out.add('tiles', `${tag}.${v}`, cut);
    }
  }
}

function fixed(X: X, out: Sections) {
  for (const s of ['', '1', '20-22', ' 3', 'x', '7th', '0', '-1', '1e3', '  12  ']) out.add('fixed', `parseRank.${s}`, X.parseRank(s));
  out.add('fixed', 'parseRank.undef', X.parseRank(undefined));
  for (const s of ['', '1', '2.5', 'Spring', '10', '3a', '.5'])
    out.add('fixed', `labels.${s}`, [X.seasonLabel(s), X.roundLabel(s), X.shortSeason(s), X.shortRound(s)]);
  const labels = ['10', '9', 'Round 2', 'round 10', 'b', 'B', 'a', 'Á', '', '2.5', '2.10', 'Season 3'];
  out.add(
    'fixed',
    'compareLabel',
    labels.flatMap((a) => labels.map((b) => Math.sign(X.compareLabel(a, b)))),
  );
  const r = rng(7);
  out.add(
    'fixed',
    'haversine',
    Array.from({ length: 200 }, () => X.haversineKm(r() * 180 - 90, r() * 360 - 180, r() * 180 - 90, r() * 360 - 180)),
  );
  out.add('fixed', 'haversine.edge', [X.haversineKm(0, 0, 0, 0), X.haversineKm(90, 0, -90, 0), X.haversineKm(0, 0, 0, 180), X.haversineKm(0, -180, 0, 180)]);
  out.add('fixed', 'roundKey', X.roundKey(3, 'S', 'R'));
  out.add(
    'fixed',
    'distanceColour',
    [-1, 0, 0.5, 1, 50, 100, 101, 999, 1000, 4000, 5000, 9999, Number.NaN, Number.POSITIVE_INFINITY].map((k) => X.distanceColour(k)),
  );
  out.add(
    'fixed',
    'paletteAt',
    Array.from({ length: 300 }, (_, i) => X.paletteAt(i)),
  );
  out.add('fixed', 'consts', [
    X.COLOUR_MODES,
    X.PLAIN,
    X.UNKNOWN,
    X.MEDALS,
    X.FIELD,
    X.DISTANCE_STOPS,
    X.HIDDEN,
    X.NEAR_KM,
    X.EMPTY_QUERY,
    X.DEFAULT_STATE,
    X.CSV_HEADERS,
    X.TILE_LAYER,
    X.TILE_EXTENT,
  ]);
  for (const u of URLS)
    out.run('url', `read.${u}`, () => {
      const s = X.readState(u);
      return [s, X.writeState(s)];
    });
  const refs: Explorer.GameRef[] = [
    {},
    { server: '' },
    { game: 'A~B', season: '' },
    { server: 'US', game: 'G%7E', season: '3', round: '7' },
    { round: '1' },
    { season: '%~%25' },
  ];
  for (const [i, ref] of refs.entries())
    out.run('url', `ref.${i}`, () => [X.encodeRef(ref), X.decodeRef(X.encodeRef(ref)), X.refLabel(ref), X.refLabel(ref, true)]);
  for (const a of refs) for (const b of refs) out.add('url', 'refCovers', X.refCovers(a, b));
  const areas: Explorer.Area[] = [
    { kind: 'country', code: 'JP' },
    { kind: 'circle', lat: 64.7550748, lng: -21.5428503, km: 0.5 },
    { kind: 'view', west: 179.999999, south: -1e-7, east: -179.864208, north: 4e-6 },
  ];
  for (const [i, a] of areas.entries())
    out.run('url', `area.${i}`, () => {
      const e = X.encodeArea(a);
      return [e, X.decodeArea(e)];
    });
  for (const raw of ['c:JP', 'c:jp', 'c:J', 'o:1,2,3', 'o:95,2,3', 'o:1,2,0', 'v:1,2,3,4', 'v:1,2,3', 'x:1', 'c', '', 'o:a,b,c', 'o: , 2, 3'])
    out.run('url', `decodeArea.${raw}`, () => X.decodeArea(raw));
  for (const raw of ['', '~~~', '.a~~~', '.a~.b~.c~.d', 'a~b~c~d', '.%7e~~~', '.%257E~~~', '~~~.']) out.run('url', `decodeRef.${raw}`, () => X.decodeRef(raw));
  const r2 = rng(11);
  for (let i = 0; i < 24; i++) {
    const st: Explorer.ExplorerState = {
      query: {
        players: ['player-a', 'player-b'].slice(0, i % 3),
        games: [{ game: `Game ${letters(i)}`, season: i % 2 ? '' : letters(i) }].slice(0, i % 2),
        area: i % 4 === 0 ? null : { kind: 'circle', lat: r2() * 180 - 90, lng: r2() * 360 - 180, km: 1 + Math.floor(r2() * 99) },
      },
      lens: (['players', 'games', 'places'] as const)[i % 3],
      colour: MODES[i % 7],
      sort: (['wins', 'rounds', 'submissions', 'median'] as const)[i % 4],
    };
    out.run('url', `state.${i}`, () => {
      const w = X.writeState(st);
      return [w, X.readState(w)];
    });
  }
  for (const n of NAMES) out.add('csv', `name.${n}`, X.csvFileName(n));
}

async function placesFor(X: X, out: Sections, tag: string, t: Table): Promise<Places> {
  const now = async () => {};
  const p = await X.tagPlaces(t, lookup, { pause: now });
  out.add('tagPlaces', `${tag}.default`, p);
  out.add('tagPlaces', `${tag}.chunk3`, await X.tagPlaces(t, lookup, { chunk: 3, pause: now }));
  out.add('tagPlaces', `${tag}.off`, await X.tagPlaces(t, lookup, { nearKm: [], pause: now }));
  out.add('tagPlaces', `${tag}.far`, await X.tagPlaces(t, lookup, { nearKm: [50, 400, 1500], pause: now }));
  out.add('tagPlaces', `${tag}.timer`, await X.tagPlaces(t, lookup, { chunk: 50 }));
  try {
    await X.tagPlaces(t, lookup, { signal: { aborted: true } as never, pause: now });
    out.add('tagPlaces', `${tag}.abort`, 'no throw');
  } catch (e) {
    out.add('tagPlaces', `${tag}.abort`, e);
  }
  let calls = 0;
  const later = {
    get aborted() {
      calls += 1;
      return calls > 3;
    },
  };
  try {
    await X.tagPlaces(t, lookup, { chunk: 7, signal: later as never, pause: now });
    out.add('tagPlaces', `${tag}.abortLater`, 'no throw');
  } catch (e) {
    out.add('tagPlaces', `${tag}.abortLater`, [e, calls]);
  }
  return p;
}

/** Every section's case count and digest, for the engine given (this package's or a reference). */
export async function explorerSections(X: X): Promise<Record<string, string>> {
  const out = new Sections();
  fixed(X, out);
  for (const [tag, index, aliases] of goldenIndexes()) {
    const t = X.buildTable(index, aliases);
    out.add('table', tag, t);
    const places = await placesFor(X, out, tag, t);
    for (const [kind, p] of [
      ['null', null],
      ['places', places],
    ] as const) {
      const sels = battery(X, out, `${tag}.${kind}`, t, p);
      for (const text of GAME_TEXTS) {
        out.run('search', `${tag}.${kind}.parse.${text}`, () => X.parseGameQuery(text, t.servers));
        out.run('search', `${tag}.${kind}.search.${text}`, () => [X.searchGames(t, text), X.searchGames(t, text, 2), X.searchGames(t, text, 30)]);
      }
      out.run('search', `${tag}.${kind}.top`, () => [X.topGames(t), X.topGames(t, 1), X.topGames(t, 40)]);
      for (const g of [...t.games, 'Nope']) out.run('search', `${tag}.${kind}.seasonsOf.${g}`, () => X.seasonsOf(t, g));
      if (kind === 'places') tiles(X, out, tag, t, sels);
    }
  }
  return out.digests();
}

// ─── The tiler worker ────────────────────────────────────────────────────────────────────────

/** What a handler posts: a reply, and its transfer list when there is one. */
export type TilePostLike = (msg: TileResponse, transfer?: ArrayBufferLike[]) => void;

/** The requests of the worker script: before any points, many paints and tiles, evictions, errors. */
export function tileScript(X: X): TileRequest[] {
  const index = syntheticIndex({ seed: 3, players: 30, games: 4, seasons: 3, rounds: 6, ranked: 0.8, turnout: 0.3 });
  const t = X.buildTable(index, syntheticAliases(index, 3));
  const all = X.select(t, X.EMPTY_QUERY, null);
  const one = X.select(t, { players: [], games: [{ game: t.games[0] }], area: null }, null);
  const reqs: unknown[] = [];
  let id = 1;
  reqs.push({ id: id++, op: 'tile', version: 1, z: 0, x: 0, y: 0 }); // before any points
  reqs.push({ id: id++, op: 'points', lat: t.lat.slice(), lng: t.lng.slice() });
  (['placing', 'distance', 'game', 'plain', 'round', 'player', 'placing'] as const).forEach((mode, v) => {
    const p = X.paintRows(t, v % 2 ? one : all, mode);
    reqs.push({ id: id++, op: 'paint', version: v + 1, colour: p.colour, order: p.order, palette: p.palette });
    for (let z = 0; z <= 2; z++) for (let x = 0; x < 2 ** z; x++) for (let y = 0; y < 2 ** z; y++) reqs.push({ id: id++, op: 'tile', version: v + 1, z, x, y });
    reqs.push({ id: id++, op: 'tile', version: 1, z: 0, x: 0, y: 0 }); // gone once four newer are in
  });
  reqs.push({ id: id++, op: 'paint', version: 99, colour: null, order: null, palette: [] }); // throws
  reqs.push({ id: id++, op: 'points', lat: undefined, lng: undefined }); // throws
  reqs.push({ id: id++, op: 'nope' }); // no reply
  reqs.push({ id: id++, op: 'tile', version: 7, z: 9, x: 300, y: 200 });
  reqs.push({ id: id++, op: 'points', lat: new Float64Array([0, 85.06, -85.06, 89.9]), lng: new Float64Array([0, 180, -180, 179.999]) });
  reqs.push({ id: id++, op: 'tile', version: 7, z: 0, x: 0, y: 0 }); // new points drop every version
  reqs.push({ id: id++, op: 'paint', version: 8, colour: new Uint8Array([0, 0, 1, 255]), order: new Uint8Array([1, 2, 3, 4]), palette: ['#fff'] });
  for (let z = 0; z <= 3; z++)
    for (let x = 0; x < 2 ** z; x++) reqs.push({ id: id++, op: 'tile', version: 8, z, x, y: 0 }, { id: id++, op: 'tile', version: 8, z, x, y: 2 ** z - 1 });
  return reqs as TileRequest[];
}

/**
 * Run the script through a handler (`make` gets the post it must reply through) and give back the
 * replies' count and the digest of every reply in order, with its transfer list (none, empty, or
 * the tile's own buffer).
 */
export async function runTileScript(
  X: X,
  make: (post: TilePostLike) => ((req: TileRequest) => unknown) | Promise<(req: TileRequest) => unknown>,
): Promise<string> {
  const log: string[] = [];
  const post: TilePostLike = (msg, transfer) => {
    const tile = (msg as { tile?: Uint8Array | null }).tile;
    const list = transfer === undefined ? 'none' : `${transfer.length}${transfer.length ? (transfer[0] === tile?.buffer ? ' own' : ' other') : ''}`;
    log.push(`${canon(msg)} transfer ${list}`);
  };
  const handle = await make(post);
  for (const req of tileScript(X)) await handle(req);
  return `${log.length} ${digest(log.join('\n'))}`;
}
