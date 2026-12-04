// The lattice decoder's equivalence corpus. Seeded `t=pL…` links, and whole query strings around
// them, that lattice.test.ts runs through decodeURLState. The pinned digests there were produced
// by running these same cases through url-state.ts before its guard for both widths 0. So a
// passing test says: every input that returned before the fix decodes to the same state after it.
//
// Two corpora:
//   - `terminating`: inputs the decoder returned on before the fix. The class that never returned
//     (a `t=pL` body of 42 characters or more that starts `AA`) is generated too, but `hangs` sends
//     it to the other corpus, so the pre-fix side never sees it.
//   - `hanging`: that class. The pre-fix side gets each one with its body cut to 41 characters (it
//     returns on those: both widths 0, the 40 header characters, and no point); the fixed side gets
//     the input as it is. The same digest says: these links now decode as if no point decoded.
//
// Like golden.test-utils.ts, nothing here imports the package at run time: the code under test is
// handed in, so this file also runs against the code before the fix.

import { createHash } from 'node:crypto';
import { attempt, canon, rng } from './golden.test-utils';
import type * as Links from './index';

/** What the corpus calls: the package's index, or the code before the fix in the same shape. */
export interface LatticeApi {
  encodeURLState: typeof Links.encodeURLState;
  decodeURLState: typeof Links.decodeURLState;
}

type Rand = () => number;
const int = (r: Rand, lo: number, hi: number): number => lo + Math.floor(r() * (hi - lo + 1));
const pick = <T>(r: Rand, xs: readonly T[]): T => xs[Math.floor(r() * xs.length)] as T;
const times = <T>(n: number, f: (i: number) => T): T[] => Array.from({ length: n }, (_, i) => f(i));

/** The packed alphabet, as url-state.ts has it. */
const ENC = 'ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789-_.~!()*,:/@$;';
/** Characters outside it that can still reach the decoder (DEC gives undefined, so width 5). */
const OUTSIDE: readonly string[] = [' ', '+', '%', 'é', '"', '<', '#', '\u0000', '🌍'];

const text = (r: Rand, n: number) => times(n, () => ENC[int(r, 0, ENC.length - 1)]).join('');

/** One width character: 0 (A) often, the widths the encoder writes (1-5), any other, or none. */
const widthChar = (r: Rand): string => {
  const k = r();
  if (k < 0.4) return 'A';
  if (k < 0.65) return ENC[int(r, 1, 5)] as string;
  if (k < 0.88) return ENC[int(r, 6, ENC.length - 1)] as string;
  return pick(r, OUTSIDE);
};

/** How much follows the widths: anything up to 130, with extra weight around the 40-character header. */
const restLength = (r: Rand): number => (r() < 0.35 ? int(r, 36, 46) : int(r, 0, 130));

/** A t value as a query string writes it: alphabet characters raw, the rest percent-encoded. */
const serialise = (value: string, r: Rand): string =>
  [...value].map((c) => (ENC.includes(c) ? c : c === ' ' && r() < 0.5 ? '+' : encodeURIComponent(c))).join('');

/** Real lattice bodies (the encoder's), to mutate. */
function realBodies(api: LatticeApi, r: Rand): string[] {
  const cluster = (n: number, la: number, lo: number, spread: number) => times(n, () => [la + r() * spread, lo + r() * spread]);
  const sets = [
    ...times(16, () => cluster(int(r, 4, 40), 51 + r(), r(), 0.5)),
    ...times(6, () => cluster(int(r, 7, 20), -33 - r(), 151 + r(), 0.05)),
    times(20, (i) => [51.5 + i * 0.01, -0.1 + i * 0.02]),
    times(12, (i) => [51.5, i * 0.001]),
  ];
  return sets
    .map((entries) => api.encodeURLState({ targets: { type: 'p', entries } }))
    .filter((s) => s.startsWith('?t=pL'))
    .map((s) => s.slice(5));
}

/** A lattice body: random, or a real one with its widths or characters changed, or cut short. */
function latticeBody(r: Rand, real: readonly string[]): string {
  const k = r();
  if (k < 0.55) {
    const n = r() < 0.1 ? int(r, 0, 1) : 2;
    return times(n, () => widthChar(r)).join('') + text(r, restLength(r));
  }
  let s = pick(r, real);
  if (k < 0.75) s = widthChar(r) + widthChar(r) + s.slice(2);
  else if (k < 0.85) s = s.slice(0, int(r, 0, s.length));
  else {
    const i = int(r, 0, s.length - 1);
    s = s.slice(0, i) + (r() < 0.8 ? pick(r, [...ENC]) : pick(r, OUTSIDE)) + s.slice(i + 1);
  }
  return s;
}

/** Other parameters, valid-looking or not, none of them a t. */
const OTHER: readonly ((r: Rand) => string)[] = [
  (r) => `v=${int(r, -90, 90)}.5,${int(r, -180, 180)},${int(r, 0, 22)}`,
  (r) => `v=${pick(r, ['', 'x', '1,2', '1,,3'])}`,
  (r) => `m=${pick(r, ['dark', 'satellite', ''])}`,
  (r) => `pr=${pick(r, ['globe', 'mercator', ''])}`,
  (r) => `f=${pick(r, ['i', 'o', 'x'])}:${pick(r, ['mid-a', 'Mid-A1b2C3', ''])}`,
  (r) => `o=${pick(r, ['overlay-d', ''])}`,
  (r) => `l=${pick(r, ['points:1', 'points:0;paths:1', 'a', ''])}`,
  (r) => `sc=${pick(r, ['c', 'm', 'x'])}`,
  () => 'pl=W1sicGxheWVyLWIiLFtbMS41LDIuMjVdXV1d',
  () => 'pn=WyJwbGF5ZXItYSJd',
  () => 'zz=1',
];
const others = (r: Rand, max: number) => times(int(r, 0, max), () => pick(r, OTHER)(r));

/** The search string around a t value: alone, or among other parameters, before or after it. */
function around(r: Rand, t: string): string {
  const parts = [...others(r, 2), `t=${t}`, ...others(r, 3)];
  return `${pick(r, ['?', '?', ''])}${parts.join('&')}`;
}

/** The class the decoder never returned on before the fix: a `t=pL` body of 42+ characters starting `AA`. */
export const hangs = (search: string): boolean => {
  const t = new URLSearchParams(search).get('t') ?? '';
  return t.startsWith('pLAA') && t.length - 2 >= 42;
};

export interface Corpus {
  /** What the fixed side decodes. */
  inputs: string[];
  /** What the pre-fix side decodes: the same inputs, or (hanging) each body cut to 41 characters. */
  oldInputs: string[];
}

/** Both corpora, from fixed seeds. */
export function corpora(api: LatticeApi): { terminating: Corpus; hanging: Corpus } {
  const r = rng(28);
  const real = realBodies(api, rng(82));
  const all: string[] = [
    // Bodies alone, and every AA body short enough to return (2-41 characters), 40 of each.
    ...times(30_000, () => `?t=pL${serialise(latticeBody(r, real), r)}`),
    ...times(40 * 40, (i) => `?t=pLAA${text(r, Math.floor(i / 40))}`),
    // Whole query strings around them; now and then another head (packed or simple, not lattice).
    ...times(8_000, () => around(r, `${r() < 0.9 ? 'pL' : pick(r, ['lL', 'cL', 'p:', 'PL'])}${serialise(latticeBody(r, real), r)}`)),
    // The never-returning class, from 42 characters to 10,000, alone and among other parameters.
    ...times(2_000, () => around(r, `pLAA${text(r, r() < 0.02 ? 9_998 : int(r, 40, 300))}`)),
  ];
  const terminating = all.filter((q) => !hangs(q));
  const hanging = all.filter(hangs);
  // The pre-fix side's copy: t cut to `pL` and 41 body characters. Rewriting the query through
  // URLSearchParams changes how it's spelled, never what decodeURLState reads from it.
  const cut = (q: string) => {
    const p = new URLSearchParams(q);
    p.set('t', (p.get('t') ?? '').slice(0, 2 + 41));
    return `?${p.toString()}`;
  };
  return {
    terminating: { inputs: terminating, oldInputs: terminating },
    hanging: { inputs: hanging, oldInputs: hanging.map(cut) },
  };
}

export interface CorpusResult {
  digest: string;
  counts: { inputs: number; withTargets: number; empty: number; bothWidthsZero: number; widthOutside: number };
}

/** Decode every input; the digest is SHA-256 over each result's canonical text, in a-p hex. */
export function runCorpus(decode: LatticeApi['decodeURLState'], inputs: readonly string[]): CorpusResult {
  const h = createHash('sha256');
  const counts = { inputs: 0, withTargets: 0, empty: 0, bothWidthsZero: 0, widthOutside: 0 };
  for (const q of inputs) {
    const out = attempt(() => decode(q));
    h.update(`${canon(out)}\n`);
    counts.inputs++;
    if (out === null) counts.empty++;
    else if ((out as Links.URLState).targets) counts.withTargets++;
    const t = new URLSearchParams(q).get('t') ?? '';
    if (t.startsWith('pLAA')) counts.bothWidthsZero++;
    if (t.startsWith('pL') && [...t.slice(2, 4)].some((c) => !ENC.includes(c))) counts.widthOutside++;
  }
  const digest = h.digest('hex').replace(/[0-9a-f]/g, (c) => 'abcdefghijklmnop'[Number.parseInt(c, 16)] as string);
  return { digest, counts };
}
