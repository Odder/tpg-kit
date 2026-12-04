// The games' golden cases: generated official-API data (rounds, scored submissions, players) and
// generated leaderboard sheets, through every export of format.ts, corrections.ts, scoring.ts
// and the parse half of sheets.ts. The pinned digests in games.golden.test.ts are these same
// cases' recorded outputs. So a passing test says: the same data gives the same names, dates,
// scores, standings and parsed sheets as the recording, case for case.
//
// A digest is the board's (../golden.test-utils.ts): SHA-256 over the canonical JSON of what a
// batch of cases produced, in the letters a-p. Every name and id here is synthetic (D24).
//
// This file imports types only (and the seeded stream and the digest), so a harness can run it
// against a reference implementation.

import { digest, seeded } from '../golden.test-utils';
import type * as Board from '../index';
import type { RawPlayer, RawSubmission, Round } from './types';

/** The package's index, or a reference implementation in the same shape. */
export type GamesApi = Pick<
  typeof Board,
  | 'cleanDisplayName'
  | 'normalizeName'
  | 'initials'
  | 'formatRoundDate'
  | 'formatPoints'
  | 'flagCode'
  | 'FIELD_SIZE_OVERRIDES'
  | 'officialFieldSize'
  | 'DISTANCE_DIVISOR'
  | 'MAX_COMPONENT'
  | 'FIVE_K_BONUS'
  | 'FIVE_K_KM'
  | 'TIER_BONUS'
  | 'TIE_THRESHOLD_M'
  | 'distancePoints'
  | 'rankingPoints'
  | 'bonusPoints'
  | 'roundPoints'
  | 'scoreRoundSubmissions'
  | 'computeSeasonStandings'
  | 'parseLeaderboardCsv'
>;

type Rng = () => number;
const int = (rng: Rng, lo: number, hi: number): number => lo + Math.floor(rng() * (hi - lo + 1));
const pick = <T>(rng: Rng, list: readonly T[]): T => list[Math.floor(rng() * list.length)];
const round6 = (x: number): number => Math.round(x * 1e6) / 1e6;

/** A synthetic player id (letters only, so no digit run can echo a real handle). */
const idOf = (i: number): string => `id-${'abcdefghijklmnopqrstuvwxyz'[i % 26]}${i >= 26 ? 'abcdefghijklmnopqrstuvwxyz'[Math.floor(i / 26) % 26] : ''}`;
const nameOf = (i: number): string => `player-${'abcdefghijklmnopqrstuvwxyz'[i % 26]}${i >= 26 ? String.fromCharCode(97 + (Math.floor(i / 26) % 26)) : ''}`;

// ─── format ──────────────────────────────────────────────────────────────────────────────────

const DISPLAY_NAMES: (string | null)[] = [
  'player-a',
  '  player-b | clan ',
  'player-c｜flair',
  'player-d|',
  '| only flair',
  '',
  '   ',
  null,
  'Player E (flair)',
  'player f | a | b',
  'ÉLAN-G',
  'player-h 🌊',
];

export function formatOf(api: GamesApi): unknown {
  const players: Pick<RawPlayer, 'name' | 'username' | 'discord_id'>[] = [];
  DISPLAY_NAMES.forEach((name, i) => {
    for (const username of [null, '', `user-${idOf(i)}`]) players.push({ name: name as string, username, discord_id: idOf(i) });
  });
  const keys = [...DISPLAY_NAMES, 'PLAYER-A (old name)', 'player-a｜x', 'Player-A', 'a (b) | c', '(all flair)'];
  const initialsOf = ['player a', 'player-b', '  ', '', 'a b c', 'é è', 'x', 'single', '🌊 wave', ' two  words ', 'ÉLAN gauche'];
  const stamps = [
    null,
    0,
    1,
    Date.UTC(2024, 0, 1),
    Date.UTC(2024, 11, 31, 23, 59, 59),
    Date.UTC(2025, 5, 15, 12),
    Date.UTC(1999, 1, 28),
    -86_400_000,
    Number.NaN,
    8.64e15 + 1,
  ];
  const points = [0, 0.4, 0.5, 1.5, -0.5, 2.5, 999.5, 1234.5, 24_500, 1_000_000.49, -1234.5, 15_000, Number.NaN, Infinity];
  const countries = [null, undefined, '', 'US', 'us', 'US-OR', 'gb-sct', 'USA', 'X', '12', 'U1', '-US', 'ÅÄ', 'DE-', 'fr'];
  return {
    cleanDisplayName: players.map((p) => api.cleanDisplayName(p)),
    normalizeName: keys.map((k) => api.normalizeName(k as string)),
    initials: initialsOf.map((n) => api.initials(n)),
    formatRoundDate: stamps.map((t) => api.formatRoundDate(t)),
    formatPoints: points.map((n) => api.formatPoints(n)),
    flagCode: countries.map((c) => api.flagCode(c)),
  };
}

// ─── corrections ─────────────────────────────────────────────────────────────────────────────

export function correctionsOf(api: GamesApi): unknown {
  const out: unknown[] = [];
  for (const game of [0, 1, 2, 999])
    for (const n of [1, 291, 292, 293, 294, 299]) for (const count of [0, 1, 304, 313]) out.push(api.officialFieldSize(game, n, count));
  return { FIELD_SIZE_OVERRIDES: api.FIELD_SIZE_OVERRIDES, officialFieldSize: out };
}

// ─── scoring ─────────────────────────────────────────────────────────────────────────────────

export function scoringHelpersOf(api: GamesApi): unknown {
  const distances = [-5, 0, 1e-9, 0.05, 0.1, 1, 100, 4.003006, 10_000, 20_015.03, 20_015.12, 25_000, Number.NaN, Infinity, -Infinity];
  const ranking: number[][] = [];
  for (const field of [0, 1, 2, 3, 5, 9, 10]) {
    ranking.push([-1, 0, 1, 1.5, 2, 2.5, 3, field - 1, field, field + 1].map((rank) => api.rankingPoints(rank, field)));
  }
  const bonus: number[] = [];
  for (const tier of [0, 1, 2, 3, 4, 5])
    for (const is5k of [false, true]) for (const isAntipode5k of [false, true]) bonus.push(api.bonusPoints({ tier, is5k, isAntipode5k }));
  const totals = [
    { rankPlace: 1, tier: 1, fieldSize: 3, distanceKm: 0, is5k: false, isAntipode5k: false },
    { rankPlace: 2, tier: 1, fieldSize: 3, distanceKm: 0.05, is5k: true, isAntipode5k: false },
    { rankPlace: 2.5, tier: 2, fieldSize: 10, distanceKm: 1234.5, is5k: false, isAntipode5k: false },
    { rankPlace: 10, tier: 7, fieldSize: 10, distanceKm: 20_010, is5k: false, isAntipode5k: true },
    { rankPlace: 1, tier: 1, fieldSize: 1, distanceKm: 50, is5k: false, isAntipode5k: false },
  ].map((o) => api.roundPoints(o));
  return {
    constants: [api.DISTANCE_DIVISOR, api.MAX_COMPONENT, api.FIVE_K_BONUS, api.FIVE_K_KM, api.TIER_BONUS, api.TIE_THRESHOLD_M],
    distancePoints: distances.map((d) => api.distancePoints(d)),
    rankingPoints: ranking,
    bonusPoints: bonus,
    roundPoints: totals,
  };
}

/** Degrees per metre along a meridian, near enough for placing points a few metres apart. */
const DEG_PER_M = 1 / 111_195;

/** A generated official round: its target and its raw submissions (bullseyes, 5Ks, ties, the antipode, far guesses). */
export function generatedRound(index: number): { round: Round; subs: RawSubmission[] } {
  const rng = seeded(40_000 + index);
  // Game 1 rounds 292/293 have the official field-size override; game 999 none.
  const game = index % 7 === 0 ? 1 : 999;
  const number = game === 1 ? pick(rng, [292, 293, 299]) : int(rng, 1, 400);
  const target = { lat: round6(rng() * 150 - 75), lng: round6(rng() * 360 - 180) };
  const round: Round = {
    number,
    game,
    target,
    season: int(rng, 1, 6),
    ongoing: rng() < 0.1,
    country: rng() < 0.7 ? pick(rng, ['US', 'GB', 'US-OR', 'BR', null]) : null,
    startTs: rng() < 0.8 ? Date.UTC(2025, 0, 1) + int(rng, 0, 300) * 86_400_000 : null,
    endTs: null,
    water: rng() < 0.15,
  };
  const count = index % 11 === 5 ? 1 : int(rng, 2, 30);
  const subs: RawSubmission[] = [];
  let tieAnchor: { lat: number; lng: number } | null = null;
  for (let k = 0; k < count; k++) {
    const r = rng();
    let lat: number;
    let lng: number;
    if (r < 0.06) {
      lat = target.lat;
      lng = target.lng; // a bullseye
    } else if (r < 0.14) {
      lat = target.lat + (rng() - 0.5) * 160 * DEG_PER_M; // within ~100 m: a 5K, or just outside
      lng = target.lng + (rng() - 0.5) * 160 * DEG_PER_M;
    } else if (r < 0.18) {
      lat = -target.lat + (rng() - 0.5) * 100 * DEG_PER_M; // at the antipode
      lng = ((target.lng + 540) % 360) - 180;
    } else if (r < 0.4 && tieAnchor) {
      lat = tieAnchor.lat + int(rng, 0, 50) * DEG_PER_M; // 0-50 m from the last one: a tie group, or not
      lng = tieAnchor.lng;
    } else if (r < 0.5 && subs.length) {
      const prev = subs[int(rng, 0, subs.length - 1)];
      lat = prev.latitude; // an exact duplicate
      lng = prev.longitude;
    } else {
      const spread = pick(rng, [0.01, 0.5, 5, 40, 180]);
      lat = Math.max(-89.9, Math.min(89.9, target.lat + (rng() - 0.5) * spread));
      lng = target.lng + (rng() - 0.5) * spread * 2;
      if (lng > 180) lng -= 360;
      if (lng < -180) lng += 360;
    }
    lat = round6(lat);
    lng = round6(lng);
    tieAnchor = { lat, lng };
    subs.push({
      id: index * 100 + k,
      round: number,
      latitude: lat,
      longitude: lng,
      place: int(rng, 0, count),
      '5k': rng() < 0.05,
      antipode_5k: false,
      discord_id: idOf(int(rng, 0, 40)),
      is_tie: rng() < 0.1,
      game,
    });
  }
  return { round, subs };
}

export const ROUND_CASES = 120;

export function scoredRounds(api: GamesApi, from: number, to: number): unknown {
  const out: unknown[] = [];
  for (let i = from; i < to; i++) {
    const { round, subs } = generatedRound(i);
    out.push(api.scoreRoundSubmissions(round, subs));
  }
  return out;
}

/** A generated season: a run of rounds, the submissions of most of them, and names for most players. */
export function generatedSeason(index: number): { rounds: Round[]; subsByRound: Map<number, RawSubmission[]>; names: Map<string, string> } {
  const rng = seeded(50_000 + index);
  const rounds: Round[] = [];
  const subsByRound = new Map<number, RawSubmission[]>();
  const length = int(rng, 1, 12);
  for (let k = 0; k < length; k++) {
    const { round, subs } = generatedRound(1000 + index * 20 + k);
    const r = { ...round, number: k + 1 };
    rounds.push(r);
    if (rng() < 0.85)
      subsByRound.set(
        r.number,
        subs.map((s) => ({ ...s, round: r.number })),
      );
    else if (rng() < 0.5) subsByRound.set(r.number, []);
  }
  const names = new Map<string, string>();
  for (let i = 0; i < 40; i++) if (rng() < 0.8) names.set(idOf(i), rng() < 0.1 ? '' : nameOf(i));
  return { rounds, subsByRound, names };
}

export const SEASON_CASES = 40;

export function standingsOf(api: GamesApi): unknown {
  const out: unknown[] = [];
  for (let i = 0; i < SEASON_CASES; i++) {
    const { rounds, subsByRound, names } = generatedSeason(i);
    out.push(api.computeSeasonStandings(rounds, subsByRound, names));
  }
  return out;
}

// ─── sheets ──────────────────────────────────────────────────────────────────────────────────

const quote = (s: string): string => `"${s.replace(/"/g, '""')}"`;
const num = (rng: Rng, x: number): string => {
  const fixed = x.toFixed(2);
  const [whole, frac] = fixed.split('.');
  const grouped = whole.replace(/\B(?=(\d{3})+(?!\d))/g, ',');
  return rng() < 0.5 ? quote(`${grouped}.${frac}`) : fixed;
};

/** A generated "Points Leaderboard" tab, as CSV. */
export function generatedSheet(index: number): string {
  const rng = seeded(60_000 + index);
  const rounds = Array.from({ length: int(rng, 0, 6) }, (_, k) => 200 + index + k * int(rng, 1, 3));
  const roundHeaders = rounds.map((n) => (rng() < 0.2 ? `${n}🌊` : rng() < 0.1 ? ` ${n} ` : String(n)));
  const extra = rng() < 0.5 ? ['Rank', 'Streak'] : [];
  const placeHeader = pick(rng, ['Place', 'place', ' PLACE ', 'Place']);
  const playerHeader = pick(rng, ['Player', ' Player ', 'Players', 'player name']);
  const totalHeader = pick(rng, ['Total Points', 'TOTAL POINTS', 'Total points (all)']);
  const header = [placeHeader, playerHeader, '', ...extra, totalHeader, ...roundHeaders];
  const lines: string[] = [];
  if (rng() < 0.6) lines.push(['SEASON POINTS LEADERBOARD', ...header.slice(1).map(() => '')].join(','));
  if (index % 13 !== 7) lines.push(header.map((h) => (h.includes(',') ? quote(h) : h)).join(','));
  const rows = int(rng, 0, 12);
  for (let r = 0; r < rows; r++) {
    const name = rng() < 0.1 ? '' : rng() < 0.15 ? quote(`player-${'abcdefghijklmnop'[r]}, the "${r}"`) : `player-${'abcdefghijklmnop'[r]}`;
    const per = rounds.map(() => (rng() < 0.25 ? '' : rng() < 0.05 ? 'n/a' : num(rng, rng() * 15_000)));
    const total = rng() < 0.08 ? '' : num(rng, rng() * 60_000);
    lines.push([rng() < 0.1 ? '' : String(r + 1), name, '', ...extra.map(() => 'x'), total, ...per].join(','));
  }
  if (rng() < 0.5) lines.push(header.map(() => '').join(','));
  if (rng() < 0.4) lines.push('footer junk,,,');
  const eol = rng() < 0.3 ? '\r\n' : '\n';
  return lines.join(eol) + (rng() < 0.5 ? eol : '');
}

export const SHEET_CASES = 60;

/** A few hand-made sheets for the edges: no header, an empty text, a lone quote, a header only. */
export const SHEET_EDGES = ['', 'just,some,text\n1,2,3', 'Place,Player,Total Points', '"', 'Place,Player,Total Points,1\n1,"unterminated,5,5', 'Place\n1'];

export function sheetsOf(api: GamesApi): unknown {
  const out: unknown[] = [];
  for (let i = 0; i < SHEET_CASES; i++) out.push(api.parseLeaderboardCsv(generatedSheet(i)));
  for (const text of SHEET_EDGES) out.push(api.parseLeaderboardCsv(text));
  return out;
}

// ─── Digests ─────────────────────────────────────────────────────────────────────────────────

export function gamesDigests(api: GamesApi): Record<string, string> {
  return {
    format: digest(formatOf(api)),
    corrections: digest(correctionsOf(api)),
    'scoring helpers': digest(scoringHelpersOf(api)),
    'scored rounds 0-59': digest(scoredRounds(api, 0, 60)),
    'scored rounds 60-119': digest(scoredRounds(api, 60, ROUND_CASES)),
    standings: digest(standingsOf(api)),
    sheets: digest(sheetsOf(api)),
  };
}
