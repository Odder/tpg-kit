// The golden script for the roster paste (roster-paste.ts), and how it's pinned. The digest in
// roster-paste.test.ts is a recording: this same script run through a reference DatasetsPlayers
// (its threadSubmissions and nameLines memos, isSearchQuery and the rows function, which picks the
// branch) in a scratch harness. There, the memos were computed once per text, the name matcher
// found a player for any name list, and the kind was read off the first row's section. So a
// passing test says: every text is the same kind of paste, with the same submissions, names or
// query, and the thread parser runs on the same texts (its console lines are part of the record).
//
// The golden is the line count and the SHA-256 of the text, written with the letters a-p for the
// hex digits 0-f. This file imports types only, so the harness can run it as it is. The names
// are made up.

import { createHash } from 'node:crypto';
import type { RosterPaste } from './roster-paste';

/** What the script calls: roster-paste.ts, or a reference implementation in the same shape. */
export interface RosterPasteApi {
  classifyRosterPaste(text: string): RosterPaste;
}

const letters = (hex: string) => hex.replace(/[0-9a-f]/g, (c) => 'abcdefghijklmnop'[Number.parseInt(c, 16)]);

/** JSON, with numbers exact (-0 included). */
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

const NAMES = ['player-a', 'player-b', 'player-c', 'Player-A', 'host-one', 'rover :star:', 'atlas [MOD]', 'zed Role icon'];
const COORDS = ['48.8584, 2.2945', '-33.8568, 151.2153', '40°42\'46"N 74°0\'22"W', '0, 0', '91, 200', 'no place'];

/** The texts: blanks, one line, line breaks of every kind, name lists, threads and near-threads. */
function texts(): string[] {
  const out = [
    '',
    ' ',
    '   ',
    '\t',
    '\n',
    '\n\n',
    ' \n ',
    '\r\n',
    ' \r\n \r\n ',
    'x',
    ' x ',
    'x\n',
    '\nx',
    'x\n\n',
    ' x \n  ',
    'x\r\n',
    'x\ry',
    'a\nb',
    'a\r\nb',
    'a\r\nb\r\n',
    ' a \n b ',
    'a\n\nb',
    'a\n \nb',
    'player-a',
    'player-a\nplayer-b',
    'player-a\nplayer-b\nplayer-c',
    '48.8584, 2.2945',
    '48.8584, 2.2945\n',
    'player-a — Today at 2:47 PM',
    'player-a — Today at 2:47 PM\n48.8584, 2.2945\nImage',
    'player-a — Today at 2:47 PM\n48.8584, 2.2945',
    'player-a — Today at 2:47 PM\nImage',
    'player-a — Today at 2:47 PM\n48.8584, 2.2945\nImage\nplayer-a — Today at 2:48 PM\n-33.8568, 151.2153\nImage',
    'player-a — Today at 2:47 PM\n48.8584, 2.2945\nImage\nPlayer-A — Today at 2:48 PM\n0, 0\nimage',
    'player-a\n\n — Today at 2:47 PM\n48.8584, 2.2945 Image',
  ];
  const r = rng(44_002);
  const pick = <T>(xs: readonly T[]) => xs[Math.floor(r() * xs.length)];
  for (let k = 0; k < 160; k++) {
    const n = 1 + Math.floor(r() * 5);
    const nl = pick(['\n', '\r\n', '\n\n']);
    const parts: string[] = [];
    for (let i = 0; i < n; i++) {
      const kind = r();
      if (kind < 0.5) {
        const lines = [`${pick(NAMES)} — ${pick(['Today at 2:47 PM', 'Yesterday at 11:02 AM', '12/03/2026 9:15 PM'])}`];
        if (r() < 0.8) lines.push(pick(COORDS));
        if (r() < 0.7) lines.push(pick(['Image', 'image', 'IMAGE', 'Images', 'an image']));
        if (r() < 0.3) lines.push('a comment');
        parts.push(lines.join(nl));
      } else if (kind < 0.8) {
        parts.push(pick(NAMES));
      } else {
        parts.push(pick(['', ' ', '\t', pick(COORDS)]));
      }
    }
    out.push(parts.join(nl) + (r() < 0.2 ? nl : ''));
  }
  return out;
}

/** The script: every text classified, with the thread parser's console lines. One line per text. */
export function runRosterPasteScript(api: RosterPasteApi): Record<string, [number, string]> {
  const hash = createHash('sha256');
  const all = texts();
  const log = console.log;
  for (const text of all) {
    const lines: string[] = [];
    console.log = (...args: unknown[]) => lines.push(args.map(String).join(' '));
    let paste: RosterPaste;
    try {
      paste = api.classifyRosterPaste(text);
    } finally {
      console.log = log;
    }
    hash.update(`${JSON.stringify(text)}: ${canon(paste)} ${canon(lines)}\n`);
  }
  return { classify: [all.length, letters(hash.digest('hex'))] };
}
