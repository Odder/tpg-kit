// The Explorer's state in the URL, so any view is a link:
//   p=handle,handle   players
//   g=…               one per game ref (repeated)
//   a=c:JP | o:lat,lng,km | v:west,south,east,north
//   l=games|places    the lens (players is the default)
//   c=round|…         colour (auto is the default)
//   sort=rounds|…     the players lens order (wins is the default)

import { EMPTY_QUERY, type Area, type GameRef, type Query } from './query';
import type { ColourMode } from './colour';
import type { PlayerSort } from './lenses';

export type Lens = 'players' | 'games' | 'places';

export interface ExplorerState {
  query: Query;
  lens: Lens;
  colour: ColourMode;
  sort: PlayerSort;
}

export const DEFAULT_STATE: ExplorerState = { query: EMPTY_QUERY, lens: 'players', colour: 'auto', sort: 'wins' };

const LENSES: Lens[] = ['players', 'games', 'places'];
const COLOURS: ColourMode[] = ['auto', 'player', 'round', 'game', 'placing', 'distance', 'plain'];
const SORTS: PlayerSort[] = ['wins', 'rounds', 'submissions', 'median'];

// A ref is four fields joined by "~". Absent fields are empty; present ones
// start with "." so an empty season ("") still survives the trip.
const FIELDS = ['server', 'game', 'season', 'round'] as const;
const esc = (s: string) => s.replace(/%/g, '%25').replace(/~/g, '%7E');
const unesc = (s: string) => s.replace(/%7E/gi, '~').replace(/%25/g, '%');

export function encodeRef(ref: GameRef): string {
  return FIELDS.map((f) => (ref[f] === undefined ? '' : `.${esc(ref[f]!)}`)).join('~');
}
export function decodeRef(raw: string): GameRef | null {
  const parts = raw.split('~');
  if (parts.length !== FIELDS.length) return null;
  const ref: GameRef = {};
  FIELDS.forEach((f, i) => {
    if (parts[i].startsWith('.')) ref[f] = unesc(parts[i].slice(1));
  });
  return Object.keys(ref).length ? ref : null;
}

const num = (s: string) => (s.trim() === '' ? NaN : Number(s));
const r5 = (n: number) => Math.round(n * 1e5) / 1e5;

export function encodeArea(a: Area): string {
  switch (a.kind) {
    case 'country':
      return `c:${a.code}`;
    case 'circle':
      return `o:${r5(a.lat)},${r5(a.lng)},${a.km}`;
    case 'view':
      return `v:${[a.west, a.south, a.east, a.north].map(r5).join(',')}`;
  }
}
export function decodeArea(raw: string): Area | null {
  const [kind, rest = ''] = [raw.slice(0, 1), raw.slice(2)];
  if (raw[1] !== ':') return null;
  if (kind === 'c') return /^[A-Za-z]{2}$/.test(rest) ? { kind: 'country', code: rest.toUpperCase() } : null;
  const n = rest.split(',').map(num);
  if (n.some(Number.isNaN)) return null;
  if (kind === 'o' && n.length === 3 && Math.abs(n[0]) <= 90 && n[2] > 0) return { kind: 'circle', lat: n[0], lng: n[1], km: n[2] };
  if (kind === 'v' && n.length === 4) return { kind: 'view', west: n[0], south: n[1], east: n[2], north: n[3] };
  return null;
}

export function readState(search: string): ExplorerState {
  const sp = new URLSearchParams(search);
  const players = (sp.get('p') ?? '')
    .split(',')
    .map((s) => s.trim())
    .filter(Boolean);
  const games = sp
    .getAll('g')
    .map(decodeRef)
    .filter((r): r is GameRef => !!r);
  const area = sp.get('a') ? decodeArea(sp.get('a')!) : null;
  const pick = <T extends string>(v: string | null, all: T[], fallback: T): T => (all.includes(v as T) ? (v as T) : fallback);
  return {
    query: { players, games, area },
    lens: pick(sp.get('l'), LENSES, 'players'),
    colour: pick(sp.get('c'), COLOURS, 'auto'),
    sort: pick(sp.get('sort'), SORTS, 'wins'),
  };
}

export function writeState(s: ExplorerState): string {
  const sp = new URLSearchParams();
  if (s.query.players.length) sp.set('p', s.query.players.join(','));
  for (const ref of s.query.games) sp.append('g', encodeRef(ref));
  if (s.query.area) sp.set('a', encodeArea(s.query.area));
  if (s.lens !== 'players') sp.set('l', s.lens);
  if (s.colour !== 'auto') sp.set('c', s.colour);
  if (s.sort !== 'wins') sp.set('sort', s.sort);
  const str = sp.toString();
  return str ? `?${str}` : '';
}
