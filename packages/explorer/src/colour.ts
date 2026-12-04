// How the Explorer colours its dots, and in which order it draws them.
//
// "Auto" picks whatever tells the current selection apart: the players you
// picked, one round's podium, the rounds of one season, a handful of games —
// or one colour when nothing small enough is there to tell apart.
//
// The result is per row (a palette index and a draw order) rather than a style
// expression: the map's tiles carry them, so recolouring never restyles a layer
// of 100k+ points.

import { compareLabel, shortRound, type Table } from './table';
import type { Selection } from './query';

export type ColourMode = 'auto' | 'player' | 'round' | 'game' | 'placing' | 'distance' | 'plain';
export type ResolvedColour = Exclude<ColourMode, 'auto'>;

export const COLOUR_MODES: { id: ColourMode; label: string }[] = [
  { id: 'auto', label: 'Auto' },
  { id: 'player', label: 'Player' },
  { id: 'round', label: 'Round' },
  { id: 'game', label: 'Game' },
  { id: 'placing', label: 'Placing' },
  { id: 'distance', label: 'Distance' },
  { id: 'plain', label: 'One colour' },
];

// Categorical slots. Red is kept out: it's the target pin's colour.
const PALETTE = ['#a855f7', '#3b82f6', '#f59e0b', '#22c55e', '#ec4899', '#14b8a6', '#eab308', '#06b6d4', '#f97316', '#84cc16'];
export const paletteAt = (i: number) => (i < PALETTE.length ? PALETTE[i] : `hsl(${Math.round((i * 137.508) % 360)}, 70%, 62%)`);

export const PLAIN = '#a78bfa';
export const UNKNOWN = '#6b7280';
export const MEDALS = ['#facc15', '#e2e8f0', '#d97706'];
export const FIELD = '#3b82f6';
/** Distance ramp: km → colour, read on a log scale between the stops. */
export const DISTANCE_STOPS: [number, string][] = [
  [0, '#22c55e'],
  [100, '#eab308'],
  [1000, '#f97316'],
  [5000, '#ef4444'],
];

const MAX_PLAYERS = 8;
const MAX_ROUNDS = 24;
const MAX_GAMES = 10;

export function resolveColour(mode: ColourMode, t: Table, sel: Selection): ResolvedColour {
  if (mode !== 'auto') return mode;
  const picked = sel.query.players.filter((k) => t.personByKey.has(k)).length;
  if (picked >= 1 && picked <= MAX_PLAYERS) return 'player';
  // One round: its podium.
  if (sel.hitRounds.length === 1) return 'placing';
  const games = new Set<number>(),
    seasons = new Set<string>();
  for (const r of sel.hitRounds) {
    games.add(t.rounds[r].game);
    seasons.add(`${t.rounds[r].game}|${t.rounds[r].season}`);
  }
  if (seasons.size === 1 && sel.hitRounds.length > 1 && sel.hitRounds.length <= MAX_ROUNDS) return 'round';
  if (games.size > 1 && games.size <= MAX_GAMES) return 'game';
  return 'plain';
}

/** One categorical colouring: which ids get which colour. */
export interface Categories {
  by: 'player' | 'round' | 'game';
  entries: { id: number; colour: string; label: string }[];
}

export function categories(kind: 'player' | 'round' | 'game', t: Table, sel: Selection): Categories {
  if (kind === 'player') {
    const ids = sel.query.players.map((k) => t.personByKey.get(k)).filter((p): p is number => p !== undefined);
    return { by: kind, entries: ids.map((id, i) => ({ id, colour: paletteAt(i), label: t.persons[id].name })) };
  }
  if (kind === 'round') {
    const rounds = [...sel.hitRounds].sort((a, b) => compareLabel(t.rounds[a].round, t.rounds[b].round));
    return { by: kind, entries: rounds.map((id, i) => ({ id, colour: paletteAt(i), label: shortRound(t.rounds[id].round) })) };
  }
  const count = new Map<number, number>();
  for (const r of sel.hitRounds) count.set(t.rounds[r].game, (count.get(t.rounds[r].game) ?? 0) + 1);
  const games = [...count.entries()].sort((a, b) => b[1] - a[1] || compareLabel(t.games[a[0]], t.games[b[0]])).map(([g]) => g);
  return { by: kind, entries: games.map((id, i) => ({ id, colour: paletteAt(i), label: t.games[id] })) };
}

/** A row's palette index when it isn't drawn. */
export const HIDDEN = 255;

export type Legend =
  | { kind: 'none' }
  | { kind: 'list'; items: { colour: string; label: string }[]; more: number }
  | { kind: 'ramp'; stops: [number, string][] };

export interface RowPaint {
  mode: ResolvedColour;
  /** The colours in use; a row's colour is palette[colour[row]]. */
  palette: string[];
  /** Per row: its palette index, HIDDEN when it isn't in the selection. */
  colour: Uint8Array;
  /** Per row: draw order, higher on top. */
  order: Uint8Array;
  legend: Legend;
  /** Categories, when the colouring is categorical. */
  cats: Categories | null;
}

// Distance bins (km): a row takes the colour of its bin's upper edge.
const DIST_BINS = [5, 15, 40, 100, 250, 600, 1000, 2500, 5000];

function mix(a: string, b: string, f: number): string {
  const p = (h: string) => [1, 3, 5].map((i) => parseInt(h.slice(i, i + 2), 16));
  const x = p(a),
    y = p(b);
  return `#${x
    .map((v, i) =>
      Math.round(v + (y[i] - v) * f)
        .toString(16)
        .padStart(2, '0'),
    )
    .join('')}`;
}

/** The ramp's colour at a distance, on a log scale between the stops. */
export function distanceColour(km: number): string {
  const s = DISTANCE_STOPS;
  if (km <= s[0][0]) return s[0][1];
  for (let i = 1; i < s.length; i++) {
    if (km <= s[i][0]) {
      const lo = Math.log1p(s[i - 1][0]),
        hi = Math.log1p(s[i][0]);
      return mix(s[i - 1][1], s[i][1], (Math.log1p(km) - lo) / (hi - lo));
    }
  }
  return s[s.length - 1][1];
}

export function paintRows(t: Table, sel: Selection, mode: ResolvedColour): RowPaint {
  const colour = new Uint8Array(t.n).fill(HIDDEN);
  const order = new Uint8Array(t.n);
  const rows = sel.rows;

  if (mode === 'plain') {
    for (const id of rows) {
      colour[id] = 0;
      order[id] = 100;
    }
    return { mode, palette: [PLAIN], colour, order, legend: { kind: 'none' }, cats: null };
  }

  if (mode === 'placing') {
    // 1st, 2nd, 3rd, the rest, unknown. The podium draws on top, then the
    // rest by placing.
    const palette = [...MEDALS, FIELD, UNKNOWN];
    const used = new Uint8Array(palette.length);
    for (const id of rows) {
      const pl = t.placing[id];
      if (Number.isNaN(pl)) {
        colour[id] = 4;
        order[id] = 0;
      } else if (pl <= 3) {
        colour[id] = pl - 1;
        order[id] = 254 - pl;
      } else {
        colour[id] = 3;
        order[id] = Math.max(1, 200 - Math.min(199, pl));
      }
      used[colour[id]] = 1;
    }
    const labels = ['1st', '2nd', '3rd', 'The rest', 'Not placed'];
    const legend: Legend = { kind: 'list', items: palette.map((c, i) => ({ colour: c, label: labels[i] })).filter((_, i) => used[i]), more: 0 };
    return { mode, palette, colour, order, legend, cats: null };
  }

  if (mode === 'distance') {
    // Closer draws on top.
    const palette = [...DIST_BINS.map(distanceColour), DISTANCE_STOPS[DISTANCE_STOPS.length - 1][1], UNKNOWN];
    const far = DIST_BINS.length,
      unknown = DIST_BINS.length + 1;
    for (const id of rows) {
      const d = t.dist[id];
      if (Number.isNaN(d)) {
        colour[id] = unknown;
        order[id] = 0;
        continue;
      }
      let b = DIST_BINS.findIndex((edge) => d <= edge);
      if (b < 0) b = far;
      colour[id] = b;
      order[id] = 250 - b * 20;
    }
    return { mode, palette, colour, order, legend: { kind: 'ramp', stops: DISTANCE_STOPS }, cats: null };
  }

  // Categories: listed ids in their colour, on top; the rest grey, below.
  const cats = categories(mode, t, sel);
  // A palette index is one byte; past 250 categories the rest go grey.
  const coloured = cats.entries.slice(0, 250);
  const palette = [...coloured.map((e) => e.colour), UNKNOWN];
  const fallback = palette.length - 1;
  const size = mode === 'player' ? t.persons.length : mode === 'round' ? t.rounds.length : t.games.length;
  const slot = new Int16Array(size).fill(-1);
  coloured.forEach((e, i) => {
    slot[e.id] = i;
  });
  for (const id of rows) {
    const key = mode === 'player' ? t.person[id] : mode === 'round' ? t.round[id] : t.rounds[t.round[id]].game;
    const i = slot[key];
    colour[id] = i >= 0 ? i : fallback;
    order[id] = i >= 0 ? 200 : 50;
  }
  const shown = cats.entries.slice(0, 10);
  return {
    mode,
    palette,
    colour,
    order,
    cats,
    legend: { kind: 'list', items: shown.map((e) => ({ colour: e.colour, label: e.label })), more: cats.entries.length - shown.length },
  };
}
