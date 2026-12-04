// The golden script for the target paste (target-paste.ts), and how it's pinned. The digests in
// target-paste.test.ts are a recording: this same script run through a reference TargetCard's
// `fmt`, its rows memo (its games off and no recent sets) and dropdownHint, in a scratch harness.
// There, the memo's props and signals were the script's getters, `fmt` logged its calls, and each
// row was run to see what it commits: the coordinates
// (commitCoord), or the bulk import and the mode it switches to. So a passing test says: the same
// coordinates, field text and page give the same rows, labels and sub-labels, which commit the
// same text, and the props, signals and `fmt` are read in the same order, under the same
// conditions; and the hint is the same, read the same way.
//
// A section's golden is its line count and the SHA-256 of its text, written with the letters a-p
// for the hex digits 0-f. This file imports types only, so the harness can run it as it is.

import { createHash } from 'node:crypto';
import type { Coordinate } from '@tpg-kit/geo';
import type { TargetPasteAction, TargetPasteContext } from './target-paste';

/** What the script calls: target-paste.ts and @tpg-kit/geo's formatCoordinate, or reference ones. */
export interface TargetPasteApi {
  targetPasteActions(coords: readonly Coordinate[], typed: () => string, ctx: TargetPasteContext): TargetPasteAction[];
  targetPasteHint(text: string, coordCount: () => number, recentCount: () => number): string | null;
  formatCoordinate(lat: number, lng: number, precision?: number): string;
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

/** A getter that logs its name to `reads` each time it's read. */
const logTo =
  (reads: string[]) =>
  <T>(name: string, value: () => T) =>
  (): T => {
    reads.push(name);
    return value();
  };

/** An action as text: kind, label, its sub-label (or `-` when it has none), what it commits. */
function actionText(a: TargetPasteAction): string {
  const sub = 'sub' in a ? canon(a.sub) : '-';
  const commit = a.kind === 'one' || a.kind === 'first' ? canon(a.input) : a.kind === 'add' ? canon(a.inputs()) : canon(a.entries());
  return `${a.kind} ${JSON.stringify(a.label)} ${sub} ${commit}`;
}

/** The coordinate lists: none, one, two, odd and even counts, repeats, poles, -0 and odd decimals. */
function coordLists(): Coordinate[][] {
  const r = rng(44_003);
  const one = (): Coordinate => ({ lat: Math.round((r() * 180 - 90) * 1e7) / 1e7, lng: Math.round((r() * 360 - 180) * 1e7) / 1e7 });
  const fixed: Coordinate[] = [
    { lat: 48.8584, lng: 2.2945 },
    { lat: -33.85681234567, lng: 151.21534 },
    { lat: 0, lng: -0 },
    { lat: 90, lng: 180 },
    { lat: -90, lng: -180 },
    { lat: 40.712778, lng: -74.006111 },
  ];
  const lists: Coordinate[][] = [[]];
  for (const c of fixed) lists.push([c]);
  for (let n = 2; n <= 7; n++) {
    lists.push(fixed.slice(0, Math.min(n, fixed.length)).concat(Array.from({ length: Math.max(0, n - fixed.length) }, one)));
    lists.push(Array.from({ length: n }, one));
  }
  lists.push([fixed[0], fixed[0]], [fixed[0], fixed[0], fixed[0]]);
  return lists;
}

/** What the field holds for a list: its first coordinate as typed, a message around it, other text. */
function typedFor(coords: Coordinate[]): string[] {
  const out = ['', '   ', 'somewhere', '48.8584, 2.2945', ' 48.8584,2.2945 ', '40°42\'46"N 74°0\'22"W'];
  if (coords.length) {
    const c = coords[0];
    out.push(`${c.lat}, ${c.lng}`, `${c.lat.toFixed(6)}, ${c.lng.toFixed(6)}`, `${c.lat.toFixed(3)}, ${c.lng.toFixed(3)}`);
    out.push(`Round 3 is here: ${c.lat}, ${c.lng} — good luck`, `https://maps.example.invalid/?q=${c.lat},${c.lng}`);
  }
  return out;
}

/** The script: every list through every page and field text, then the hint. One line per case. */
export function runTargetPasteScript(api: TargetPasteApi): Record<string, [number, string]> {
  const actions = createHash('sha256');
  let actionLines = 0;
  for (const coords of coordLists()) {
    for (const text of typedFor(coords)) {
      for (const legacy of [false, true]) {
        for (const validCount of [0, 1, 3]) {
          for (const bulkImport of [false, true]) {
            for (const modes of [false, true]) {
              for (const modeChange of [false, true]) {
                const reads: string[] = [];
                const read = logTo(reads);
                const ctx: TargetPasteContext = {
                  legacy: read('legacy', () => legacy),
                  validCount: read('validCount', () => validCount),
                  bulkImport: read('bulkImport', () => bulkImport),
                  modes: read('modes', () => modes),
                  modeChange: read('modeChange', () => modeChange),
                  format: (c) => read('format', () => api.formatCoordinate(c.lat, c.lng, 6))(),
                };
                const typed = read('typed', () => text);
                const list = api.targetPasteActions(coords, typed, ctx);
                const memo = reads.join(',');
                reads.length = 0;
                const shown = list.map(actionText).join(' | ');
                actions.update(`${canon(coords)} ${JSON.stringify(text)} ${legacy} ${validCount} ${bulkImport} ${modes} ${modeChange}: ${shown} <${memo}>\n`);
                actionLines++;
              }
            }
          }
        }
      }
    }
  }

  const hint = createHash('sha256');
  let hintLines = 0;
  const hintTexts = ['', ' ', '       ', '1234567', '12345678', ' 1234567 ', '1234567\n', 'abcdefgh', '48.85, 2.29', 'a b c d e f'];
  for (const text of hintTexts) {
    for (const coordCount of [0, 1, 4]) {
      for (const recentCount of [0, 2]) {
        const reads: string[] = [];
        const read = logTo(reads);
        const shown = api.targetPasteHint(
          text,
          read('coords', () => coordCount),
          read('recents', () => recentCount),
        );
        hint.update(`${JSON.stringify(text)} ${coordCount} ${recentCount}: ${canon(shown)} <${reads.join(',')}>\n`);
        hintLines++;
      }
    }
  }
  return {
    actions: [actionLines, letters(actions.digest('hex'))],
    hint: [hintLines, letters(hint.digest('hex'))],
  };
}
