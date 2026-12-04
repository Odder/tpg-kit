// The golden script for a link's sections (url-sections.ts), and how it's pinned. The digests in
// url-sections.test.ts are this same script's recorded outputs. So a passing test says: every
// state is described by the same sections, texts and details, in the same order, and the same
// ticks pick the same fields, in the same order.
//
// A section's golden is its line count and the SHA-256 of its text, written with the letters a-p
// for the hex digits 0-f. This file imports types only, so the harness can run it as it is. The
// names and map ids are made up.

import { createHash } from 'node:crypto';
import type { URLState } from './url-state';
import type { URLStateSection } from './url-sections';

/** What the script calls: url-sections.ts, or a reference implementation in the same shape. */
export interface URLSectionsApi {
  describeURLState(state: URLState, formatDistance: (km: number) => string): URLStateSection[];
  pickURLState(state: URLState, active: ReadonlySet<string>): URLState;
}

const letters = (hex: string) => hex.replace(/[0-9a-f]/g, (c) => 'abcdefghijklmnop'[Number.parseInt(c, 16)]);

/** JSON, with numbers exact (-0 included) and a missing key told from an undefined one. */
function canon(v: unknown): string {
  if (v === undefined) return 'undefined';
  if (v === null) return 'null';
  if (typeof v === 'number') return Object.is(v, -0) ? '-0' : String(v);
  if (typeof v === 'string') return JSON.stringify(v);
  if (typeof v === 'boolean') return String(v);
  if (Array.isArray(v)) return `[${v.map(canon).join(',')}]`;
  if (typeof v === 'object') {
    const o = v as Record<string, unknown>;
    return `{${Object.keys(o)
      .map((k) => `${JSON.stringify(k)}:${canon(o[k])}`)
      .join(',')}}`;
  }
  return `<${typeof v}>`;
}

/** What `f` returns, or `{ throws: <error name> }` (an entry too short for its type reaches toFixed). */
function attempt<T>(f: () => T): T | { throws: string } {
  try {
    return f();
  } catch (e) {
    return { throws: e instanceof Error ? e.name : typeof e };
  }
}

/** mulberry32: a small seeded stream in [0, 1). */
function rng(seed: number): () => number {
  let s = seed >>> 0;
  return () => {
    s = (s + 0x6d2b79f5) >>> 0;
    let t = s;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

/** The script's distance format: the radius in km to two decimals, so every value shows. */
const formatDistance = (km: number) => `${km.toFixed(2)} km`;

const IDS = ['targets', 'players', 'playerNames', 'view', 'style', 'projection', 'filter', 'overlay', 'layers'];

/** The states: each field alone at its edges (empty, one, 12 and 13 names…), then random mixes. */
function states(): URLState[] {
  const r = rng(44_004);
  const deg = (span: number) => Math.round((r() * 2 - 1) * span * 1e6) / 1e6;
  const entry = (len: number) => Array.from({ length: len }, (_, i) => (i === 2 && len === 3 ? Math.round(r() * 5000 * 1000) / 1000 : deg(i % 2 ? 180 : 90)));
  const names = (n: number) => Array.from({ length: n }, (_, i) => `player-${String.fromCharCode(97 + (i % 26))}${i >= 26 ? i : ''}`);
  const out: URLState[] = [{}];
  for (const type of ['p', 'l', 'c'] as const) {
    for (const lens of [[], [2], [3], [4], [5], [2, 3, 4], [1], [4, 4, 4]]) {
      out.push({ targets: { type, entries: lens.map(entry) } });
    }
  }
  out.push({
    targets: {
      type: 'c',
      entries: [
        [1, 2, 0],
        [1, 2, -3],
        [1, 2, 0.004],
      ],
    },
  });
  for (const n of [0, 1, 2, 11, 12, 13, 14, 30]) {
    out.push({ players: names(n).map((name, i) => ({ name, points: Array.from({ length: i % 3 }, () => ({ lat: deg(90), lng: deg(180) })) })) });
    out.push({ players: names(n).map((name) => ({ name, points: [{ lat: 1, lng: 2 }] })) });
    out.push({ playerNames: names(n) });
  }
  out.push(
    { players: [{ name: 'player-a', points: [] }] },
    {
      players: [
        {
          name: 'player-a',
          points: [
            { lat: 1, lng: 2 },
            { lat: 3, lng: 4 },
          ],
        },
      ],
    },
  );
  out.push({ view: { lat: 0, lng: 0, zoom: 0 } }, { view: { lat: -0.004, lng: 179.996, zoom: 2.25 } }, { view: { lat: -33.8568, lng: 151.2153, zoom: 11.95 } });
  out.push({ style: '' }, { style: 'dark' }, { projection: '' }, { projection: 'globe' });
  out.push({ filter: { mode: 'i', mid: 'map-id-1' } }, { filter: { mode: 'o', mid: 'map-id-2' } }, { overlay: { mid: 'map-id-3' } });
  out.push({ layers: {} }, { layers: { voronoi: true } }, { layers: { voronoi: false, arcs: true, heat: false } });
  out.push({ scoring: 'closest' }, { scoring: 'midpoint', style: 'light' });
  for (let k = 0; k < 160; k++) {
    const s: URLState = {};
    if (r() < 0.5)
      s.targets = {
        type: (['p', 'l', 'c'] as const)[Math.floor(r() * 3)],
        entries: Array.from({ length: Math.floor(r() * 4) }, () => entry(2 + Math.floor(r() * 3))),
      };
    if (r() < 0.4)
      s.players = names(Math.floor(r() * 16)).map((name) => ({
        name,
        points: Array.from({ length: Math.floor(r() * 3) }, () => ({ lat: deg(90), lng: deg(180) })),
      }));
    if (r() < 0.4) s.playerNames = names(Math.floor(r() * 16));
    if (r() < 0.4) s.view = { lat: deg(90), lng: deg(180), zoom: Math.round(r() * 2200) / 100 };
    if (r() < 0.3) s.style = r() < 0.2 ? '' : 'dark';
    if (r() < 0.3) s.projection = r() < 0.2 ? '' : 'mercator';
    if (r() < 0.3) s.filter = { mode: r() < 0.5 ? 'i' : 'o', mid: 'map-id-4' };
    if (r() < 0.3) s.overlay = { mid: 'map-id-5' };
    if (r() < 0.3) s.layers = Object.fromEntries(['a', 'b', 'c'].slice(0, Math.floor(r() * 4)).map((id) => [id, r() < 0.5]));
    if (r() < 0.2) s.scoring = r() < 0.5 ? 'closest' : 'midpoint';
    out.push(s);
  }
  return out;
}

/** The script: every state described, then picked with all, none, each one and random ids. */
export function runURLSectionsScript(api: URLSectionsApi): Record<string, [number, string]> {
  const describe = createHash('sha256');
  const pick = createHash('sha256');
  let pickLines = 0;
  const all = states();
  const r = rng(44_005);
  for (const state of all) {
    const sections = attempt(() => api.describeURLState(state, formatDistance));
    describe.update(`${canon(state)}: ${canon(sections)}\n`);
    const shown = Array.isArray(sections) ? sections.map((s) => s.id) : [];
    const ticks: string[][] = [IDS, [], ...IDS.map((id) => [id]), shown, ['scoring', 'nope', 'Targets']];
    for (let k = 0; k < 3; k++) ticks.push(IDS.filter(() => r() < 0.5));
    for (const ids of ticks) {
      pick.update(`${canon(state)} ${canon(ids)}: ${canon(api.pickURLState(state, new Set(ids)))}\n`);
      pickLines++;
    }
  }
  return {
    describe: [all.length, letters(describe.digest('hex'))],
    pick: [pickLines, letters(pick.digest('hex'))],
  };
}
