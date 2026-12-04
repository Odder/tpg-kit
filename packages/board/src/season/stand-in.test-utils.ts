// The synthetic stand-in season the season tests and golden cases read. The real Mystery Gauntlet
// season carries real players' names, so it lives in R2 and never in git (D24); this one has
// 16 players, player-a to player-p, over 13 rounds, and the same shape (types.ts).
//
// SCRIPT fixes who finishes where in each round, who finds the photo and whose photo it is. It was
// worked out so the gauntlet's cut holds in every round: after round n, the player with the worst
// average rank over rounds n-2..n goes out, unless a 5K makes them safe. The seed draws the rest:
// targets, distances, coordinates, times, extra posts and closest photos. Every feature the tests
// touch is in it:
//
// - round 1 ran before the submissions thread: ranks and finders, but no coordinates or post times;
// - round 4: player-a leaves the game (no rank that round) and player-o is cut;
// - round 5: player-i and player-k tie for the worst average and both go out;
// - round 8: player-f and player-g tie for the worst average; a tiebreak photo puts player-g out;
// - 5Ks, claimed without coordinates, in rounds 6, 9, 12 and 13;
// - round 12: player-m 5Ks with the worst average of all, so player-f, whose average is better,
//   is cut instead;
// - round 13, the final: player-m 5Ks and wins the season; player-j goes out in 2nd;
// - the best share of the field is a player who went out (player-e), while the best plain mean
//   rank is a finalist's (player-j), who played the small late rounds;
// - the host's finder order, with 6 finds for player-j and 5 for player-m; nobody finds rounds 5
//   and 7;
// - the host's photos, and players' own (player-g's and player-n's, twice each);
// - ties in the official ranks (rounds 2 and 6);
// - posts and resubmissions, with player-h's worse, later post the one that counts in round 9;
// - display names (`aka`) for player-b and player-n;
// - hot seats, poles and a stats block worked out from the rounds.
//
// It imports types only (and the seeded stream), so a harness can build the same season.

import { seeded } from '../golden.test-utils';
import type { LatLng, SeasonFile, SeasonPlayer, SeasonPost, SeasonResult, SeasonRound, SeasonStats } from './types';

export const STAND_IN_ID = 'synthetic-gauntlet-season-1';
export const STAND_IN_HOST = 'host-a';

interface RoundScript {
  /** The ranked players, best first, by letter (player-a … player-p). */
  order: string;
  /** Two positions in `order` that share a rank. */
  tie?: [number, number];
  /** Who goes out after the round. */
  out: string;
  /** The finders, in the host's order. They're always the top of `order` (finders score ×0.1). */
  finders: string;
  /** Whose photo it was; the host's when left out. */
  owner?: string;
  /** A player who leaves the game this round (no rank). */
  left?: string;
  /** The round's winner claimed a 5K. */
  fiveK?: true;
  /** A tiebreak photo between the two players tied for the worst average. */
  tiebreak?: { finders: string; out: string };
  /** False for the round played before the submissions thread existed. */
  thread?: false;
}

/** The season, round by round. */
export const SCRIPT: readonly RoundScript[] = [
  { order: 'ojebhmkifnpgacdl', out: 'l', finders: 'jeo', thread: false },
  { order: 'gknejihadmobpcf', tie: [5, 6], out: 'c', finders: 'ngek', owner: 'g' },
  { order: 'bhngmjaeofdipk', out: 'p', finders: 'hb', owner: 'n' },
  { order: 'fdnmgehkjbio', left: 'a', out: 'o', finders: 'dfn', owner: 'g' },
  { order: 'efgnjhbikdm', out: 'ik', finders: '' },
  { order: 'jhenmbfgd', tie: [3, 4], out: 'b', finders: 'jeh', fiveK: true },
  { order: 'hmengjfd', out: 'd', finders: '', owner: 'n' },
  { order: 'hmjfgne', out: 'g', finders: 'mh', tiebreak: { finders: 'fg', out: 'g' } },
  { order: 'efmjhn', out: 'n', finders: 'fem', fiveK: true },
  { order: 'fjmeh', out: 'e', finders: 'jmf' },
  { order: 'jhfm', out: 'h', finders: 'hj' },
  { order: 'mjf', out: 'f', finders: 'jm', fiveK: true },
  { order: 'mj', out: 'j', finders: 'mj', fiveK: true },
];

export const LETTERS = 'abcdefghijklmnop';
export const playerName = (letter: string): string => `player-${letter}`;
const names = (letters: string): string[] => [...letters].map(playerName);

/** Display names for two players, as some players' Discord names differ from the board's. */
const AKA: Record<string, string> = { b: 'display-b', n: 'display-n' };

// ─── Geometry ────────────────────────────────────────────────────────────────────────────────

const R_KM = 6371.0088;
const rad = (d: number): number => (d * Math.PI) / 180;
const deg = (r: number): number => (r * 180) / Math.PI;
const round5 = (x: number): number => Math.round(x * 1e5) / 1e5;
const round1 = (x: number): number => Math.round(x * 10) / 10;
const round3 = (x: number): number => Math.round(x * 1000) / 1000;

function haversineKm(a: LatLng, b: LatLng): number {
  const dLat = rad(b[0] - a[0]);
  const dLng = rad(b[1] - a[1]);
  const s = Math.sin(dLat / 2) ** 2 + Math.cos(rad(a[0])) * Math.cos(rad(b[0])) * Math.sin(dLng / 2) ** 2;
  return 2 * R_KM * Math.asin(Math.min(1, Math.sqrt(s)));
}

/** The point `km` from `from` on a bearing, to 5 decimals. */
function destination(from: LatLng, bearingDeg: number, km: number): LatLng {
  const d = km / R_KM;
  const b = rad(bearingDeg);
  const lat1 = rad(from[0]);
  const lng1 = rad(from[1]);
  const lat2 = Math.asin(Math.sin(lat1) * Math.cos(d) + Math.cos(lat1) * Math.sin(d) * Math.cos(b));
  const lng2 = lng1 + Math.atan2(Math.sin(b) * Math.sin(d) * Math.cos(lat1), Math.cos(d) - Math.sin(lat1) * Math.sin(lat2));
  const lng = ((deg(lng2) + 540) % 360) - 180;
  return [round5(deg(lat2)), round5(lng)];
}

const CONTINENT_CYCLE = [
  'Asia',
  'Europe',
  'North America',
  'Europe',
  'South America',
  'Asia',
  'Oceania',
  'Africa',
  'Europe',
  'Asia',
  'Antarctica',
  'North America',
  'Europe',
];

// ─── The season ──────────────────────────────────────────────────────────────────────────────

/** The race average after round `n` for everyone ranked in it (the gauntlet's cut). */
function raceAverages(ranks: Map<string, number>[], n: number): Map<string, number> {
  const out = new Map<string, number>();
  for (const [p] of ranks[n - 1]) {
    const rs: number[] = [];
    for (let k = Math.max(1, n - 2); k <= n; k++) {
      const r = ranks[k - 1].get(p);
      if (r != null) rs.push(r);
    }
    out.set(p, rs.reduce((a, b) => a + b, 0) / rs.length);
  }
  return out;
}

const median = (xs: number[]): number | null => {
  if (!xs.length) return null;
  const s = [...xs].sort((a, b) => a - b);
  const m = s.length >> 1;
  return s.length % 2 ? s[m] : (s[m - 1] + s[m]) / 2;
};

/** The stand-in season. Seed 1 is the one the tests pin; other seeds redraw the seeded parts. */
export function standInSeason(seed = 1): SeasonFile {
  const rng = seeded(seed * 7919 + 17);
  const between = (lo: number, hi: number): number => lo + rng() * (hi - lo);
  const start = Date.UTC(2025, 2, 1, 18, 0, 0);
  const HOUR = 3_600_000;

  // Who's still in when each round is played (before its cut), and the official ranks.
  const rankMaps: Map<string, number>[] = SCRIPT.map((s) => {
    const m = new Map<string, number>();
    [...s.order].forEach((letter, i) => {
      m.set(playerName(letter), i + 1);
    });
    if (s.tie) m.set(playerName(s.order[s.tie[1]]), s.tie[0] + 1);
    return m;
  });

  const rounds: SeasonRound[] = [];
  let previousTarget: LatLng | null = null;
  SCRIPT.forEach((s, i) => {
    const n = i + 1;
    const inThread = s.thread !== false;
    const target: LatLng = [round5(between(-55, 65)), round5(between(-180, 180))];
    const opened = start + (n - 1) * 2 * 24 * HOUR + Math.floor(between(0, 6)) * HOUR;
    const hours = 24 + Math.floor(between(0, 25));
    const closes = opened + hours * HOUR;
    const results = closes + Math.floor(between(1, 4)) * HOUR;
    const ranks = rankMaps[i];
    const finderOrder = names(s.finders);
    const owner = s.owner ? playerName(s.owner) : STAND_IN_HOST;

    // Scored distances (km) down the order: the finders' first (from 20 m), then everyone else's
    // (from 5 km), rising; a 5K has none. Tied positions share one.
    const f = s.finders.length;
    const scored: (number | null)[] = [];
    const nonFinders = s.order.length - f;
    for (let pos = 0; pos < s.order.length; pos++) {
      if (s.fiveK && pos === 0) {
        scored.push(null);
        continue;
      }
      const t = s.tie && pos === s.tie[1] ? scored[s.tie[0]] : null;
      if (t != null) {
        scored.push(t);
        continue;
      }
      const [lo, hi, k, m] = pos < f ? [0.02, 3, pos, f] : [5, 9000, pos - f, nonFinders];
      const x = lo * (hi / lo) ** ((k + 0.2 + 0.6 * rng()) / m);
      scored.push(Math.round(x * 100) / 100);
    }

    const posts: SeasonPost[] = [];
    const resultsList: SeasonResult[] = [...s.order].map((letter, pos) => {
      const p = playerName(letter);
      const found = finderOrder.indexOf(p) + 1;
      const own = owner === p;
      const result: SeasonResult = { p, rank: ranks.get(p)!, ll: null, km: null, scored: null, found };
      if (own) result.own = true;
      const fiveK = !!s.fiveK && pos === 0;
      if (fiveK) result.fiveK = true;
      if (!inThread) return result;
      if (fiveK) {
        // Claimed without coordinates; the winner's final 5K comes 5 minutes before the close.
        result.h = n === SCRIPT.length ? hours - 5 / 60 : round3(between(0.2, hours * 0.6));
        result.posts = 0;
        return result;
      }
      const sc = scored[pos]!;
      const km = found > 0 || own ? round1(sc * 10) : sc;
      result.km = km;
      result.scored = found > 0 || own ? Math.round(km * 100) / 1000 : sc;
      result.ll = destination(target, between(0, 360), km);
      result.h = round3(between(0.05, hours - 0.02));
      // Posts: the counted one, sometimes after an earlier one; player-h's round 9 resubmission
      // replaces a closer post with a worse one, and the worse one counts.
      const resubH = n === 9 && letter === 'h';
      const extra = resubH || rng() < 0.25;
      if (extra) {
        const earlierKm = resubH ? round1(km * 0.5) : round1(km * between(0.6, 2.5));
        const earlierH = round3(result.h * between(0.1, 0.9));
        posts.push({ p, ll: destination(target, between(0, 360), earlierKm), h: earlierH });
      }
      const final: SeasonPost = { p, ll: result.ll, h: result.h, final: true };
      if (resubH || (extra && rng() < 0.6)) final.resub = true;
      posts.push(final);
      result.posts = extra ? 2 : 1;
      // Their closest known photo: player-m played a farther one in round 10 and one within a
      // kilometre of their best in round 11; others now and then.
      if (letter === 'm' && n === 10) result.bestKm = round1(km * 0.4);
      else if (letter === 'm' && n === 11) result.bestKm = round1(Math.max(0, km - 0.5));
      else if (rng() < 0.3) result.bestKm = round1(km * between(0.1, 1));
      if (result.bestKm != null) result.best = destination(target, between(0, 360), result.bestKm);
      return result;
    });
    if (s.left) {
      resultsList.push({ p: playerName(s.left), rank: null, ll: null, km: null, scored: null, found: 0, left: true });
    }
    posts.sort((a, b) => a.h - b.h);

    const race = raceAverages(rankMaps, n);
    const out = names(s.out);
    const best = Math.min(...race.values());
    const pole = [...race].filter(([, v]) => v === best).map(([p]) => p);
    const stayed = [...race].filter(([p]) => !out.includes(p));
    const worst = Math.max(...stayed.map(([, v]) => v));
    const hotSeat = n === SCRIPT.length ? [] : stayed.filter(([, v]) => v === worst).map(([p]) => p);

    const round: SeasonRound = {
      n,
      label: `Place ${n}`,
      country: `Country ${LETTERS[(n * 5) % 16].toUpperCase()}`,
      continent: CONTINENT_CYCLE[i],
      target,
      owner,
      hostPhoto: owner === STAND_IN_HOST,
      openedAt: new Date(opened).toISOString(),
      closesAt: new Date(closes).toISOString(),
      resultsAt: new Date(results).toISOString(),
      hours,
      alive: s.order.length,
      finders: finderOrder,
      pole,
      hotSeat,
      out: s.left ? [playerName(s.left), ...out] : out,
      gapKm: previousTarget ? round1(haversineKm(previousTarget, target)) : null,
      inThread,
      results: resultsList,
      posts,
    };
    if (inThread) {
      const crowdKm = round1(between(20, 900));
      round.crowd = {
        ll: destination(target, between(0, 360), crowdKm),
        km: crowdKm,
        beat: resultsList.filter((r) => r.km != null && r.km > crowdKm).length,
      };
    }
    if (s.tiebreak) {
      const tbTarget: LatLng = [round5(between(-55, 65)), round5(between(-180, 180))];
      const tbFinders = names(s.tiebreak.finders);
      round.tiebreak = {
        label: `Tiebreak ${n}`,
        target: tbTarget,
        owner: STAND_IN_HOST,
        openedAt: new Date(results).toISOString(),
        closesAt: new Date(results + 6 * HOUR).toISOString(),
        finders: tbFinders,
        out: names(s.tiebreak.out),
        results: tbFinders.map((p, k) => {
          const km = round1(between(0.5, 30) * (k + 1));
          return { p, rank: k + 1, ll: destination(tbTarget, between(0, 360), km), km, scored: round3(km / 10), found: k + 1 };
        }),
      };
    }
    rounds.push(round);
    previousTarget = target;
  });

  // ─── Players, from the rounds ───
  const winner = playerName(SCRIPT[SCRIPT.length - 1].order[0]);
  const runnerUp = names(SCRIPT[SCRIPT.length - 1].out)[0];
  const outIn = new Map<string, number>();
  const placeOf = new Map<string, number>();
  const leftIn = new Map<string, number>();
  rounds.forEach((r, i) => {
    const s = SCRIPT[i];
    if (s.left) leftIn.set(playerName(s.left), r.n);
    const stillIn = r.alive - s.out.length;
    for (const p of names(s.out)) {
      outIn.set(p, r.n);
      placeOf.set(p, stillIn + 1);
    }
  });
  placeOf.set(winner, 1);

  const players: SeasonPlayer[] = [...LETTERS].map((letter) => {
    const name = playerName(letter);
    const mine = rounds.flatMap((r) => r.results.filter((x) => x.p === name).map((x) => ({ r, x })));
    const ranked = mine.filter(({ x }) => x.rank != null);
    const ranksList = ranked.map(({ x }) => x.rank!);
    const finds = mine.filter(({ x }) => x.found > 0);
    const hotSeats = rounds.filter((r) => r.hotSeat.includes(name));
    const survived = hotSeats.filter((r) => {
      const next = rounds.find((q) => q.n === r.n + 1);
      return !next?.out.includes(name);
    }).length;
    const left = leftIn.get(name);
    const outRound = outIn.get(name) ?? left ?? null;
    const player: SeasonPlayer = {
      name,
      status: left ? 'left' : outIn.has(name) ? 'out' : 'alive',
      outRound,
      rounds: ranked.length,
      finds: finds.length,
      firstFinds: finds.filter(({ x }) => x.found === 1).length,
      meanRank: ranksList.length ? round3(ranksList.reduce((a, b) => a + b, 0) / ranksList.length) : null,
      medianRank: median(ranksList),
      bestRank: ranksList.length ? Math.min(...ranksList) : null,
      wins: ranksList.filter((r) => r === 1).length,
      poles: rounds.filter((r) => r.pole.includes(name)).length,
      hotSeats: hotSeats.length,
      photosUsed: rounds.filter((r) => r.owner === name).length,
    };
    if (AKA[letter]) player.aka = AKA[letter];
    if (placeOf.has(name)) player.place = placeOf.get(name);
    if (letter === 'g') player.outVia = 'tiebreak';
    // The analysis counted escapes for every other letter.
    if (hotSeats.length && LETTERS.indexOf(letter) % 2 === 0) player.hotSeatSurvived = survived;
    if (finds.length) {
      const ranked2 = finds.filter(({ r }) => r.finders.length >= 2);
      const speed = ranked2.length ? ranked2.reduce((a, { r, x }) => a + (r.finders.length - x.found + 1) / r.finders.length, 0) / ranked2.length / 0.6 : 1;
      const h2h = ranked2.length ? ranked2.reduce((a, { r, x }) => a + (r.finders.length - x.found) / (r.finders.length - 1), 0) / ranked2.length : 0;
      player.finder = { rate: round3(finds.length / Math.max(1, ranked.length)), speed: round3(speed), h2h: round3(h2h), ranked: ranked2.length };
    }
    const timed = ranked.filter(({ r, x }) => x.h != null && r.hours != null);
    if (timed.length >= 2) {
      const fracs = timed.map(({ r, x }) => x.h! / r.hours!);
      player.timing = {
        medianFrac: round3(median(fracs)!),
        hoursBeforeClose: round3(median(timed.map(({ r, x }) => r.hours! - x.h!))!),
        lastHour: round3(timed.filter(({ r, x }) => r.hours! - x.h! <= 1).length / timed.length),
        resub: round3(timed.filter(({ r }) => r.posts.some((q) => q.p === name && q.final && q.resub)).length / timed.length),
        postsPerRound: round3(timed.reduce((a, { x }) => a + (x.posts ?? 0), 0) / timed.length),
      };
      const withBest = timed.filter(({ x }) => x.bestKm != null && x.km != null);
      const played = withBest.filter(({ x }) => x.km! - x.bestKm! <= 1).length;
      player.closest = {
        rate: round3(withBest.length ? played / withBest.length : 1),
        rateFound: finds.length ? round3(between(0.5, 1)) : null,
        placesLost: round3(between(0, 2)),
      };
    }
    return player;
  });
  // Final place order, the player who left last.
  players.sort((a, b) => (a.place ?? 99) - (b.place ?? 99) || a.name.localeCompare(b.name, 'en'));

  // ─── The stats block, from the rounds ───
  const counted = rounds.flatMap((r) => r.posts.filter((q) => q.final).map((q) => ({ r, q })));
  const finalHist = Array.from({ length: 24 }, () => 0);
  for (const { r, q } of counted) finalHist[Math.min(23, Math.floor((q.h / r.hours!) * 24))]++;
  const rankedResults = rounds.flatMap((r) => r.results.filter((x) => x.rank != null).map((x) => ({ r, x })));
  const pctOf = (xs: { r: SeasonRound; x: SeasonResult }[]): number =>
    xs.length ? round3(xs.reduce((a, { r, x }) => a + (r.alive > 1 ? (x.rank! - 1) / (r.alive - 1) : 0), 0) / xs.length) : 0;
  const gaps = rounds.map((r) => r.gapKm).filter((g): g is number => g != null);
  const shareFound = (host: boolean): number => {
    const rs = rounds.filter((r) => r.hostPhoto === host);
    return rs.length ? round3(rs.reduce((a, r) => a + r.finders.length / r.alive, 0) / rs.length) : 0;
  };
  const continents = [...new Set(rounds.map((r) => r.continent))].map((name) => {
    const rs = rounds.filter((r) => r.continent === name);
    return { name, rounds: rs.length, findShare: round3(rs.reduce((a, r) => a + r.finders.length / r.alive, 0) / rs.length) };
  });
  const hotSeatRounds = rounds.flatMap((r) => r.hotSeat.map((p) => ({ r, p })));
  const stats: SeasonStats = {
    finds: rounds.reduce((a, r) => a + r.finders.length, 0),
    zeroFindRounds: rounds.filter((r) => r.finders.length === 0).map((r) => r.n),
    hostPhotos: rounds.filter((r) => r.hostPhoto).length,
    coordinatePosts: rounds.reduce((a, r) => a + r.posts.length, 0),
    finderWonRound: [rounds.filter((r) => r.results.some((x) => x.rank === 1 && x.found > 0)).length, rounds.filter((r) => r.finders.length > 0).length],
    rankPctFound: pctOf(rankedResults.filter(({ x }) => x.found > 0)),
    rankPctNotFound: pctOf(rankedResults.filter(({ x }) => x.found === 0)),
    finderOrderVsPostRho: round3(between(-0.2, 0.6)),
    finalHist,
    lastHourShare: round3(counted.filter(({ r, q }) => r.hours! - q.h <= 1).length / counted.length),
    last10MinShare: round3(counted.filter(({ r, q }) => r.hours! - q.h <= 1 / 6).length / counted.length),
    waitingRho: round3(between(-0.3, 0.3)),
    resubShare: round3(counted.filter(({ q }) => q.resub).length / counted.length),
    echo: {
      radiusKm: 50,
      observed: Math.floor(between(2, 9)),
      expected: round3(between(1, 5)),
      p: round3(between(0.01, 0.5)),
      nearFinderAfter: Math.floor(between(0, 6)),
      nearFinderBefore: Math.floor(between(0, 6)),
      minQ: round3(between(0, 0.2)),
    },
    closest: {
      rateFound: round3(between(0.6, 1)),
      rateNotFound: round3(between(0.3, 0.8)),
      medianRatioNotFound: round3(between(1, 3)),
      placesLost: round3(between(0, 1.5)),
      placesLostFound: round3(between(0, 0.5)),
      powerRho: round3(between(-0.5, 0.5)),
    },
    hotSeat: {
      appearances: hotSeatRounds.length,
      eliminatedNext: hotSeatRounds.filter(({ r, p }) => rounds.find((q) => q.n === r.n + 1)?.out.includes(p)).length,
    },
    spots: rounds.slice(1, 4).map((r) => ({ ll: r.target, finals: 2, players: 2, rounds: 1 })),
    closeCalls: rankedResults
      .filter(({ x }) => x.found === 0 && x.km != null)
      .sort((a, b) => a.x.km! - b.x.km! || a.r.n - b.r.n)
      .slice(0, 8)
      .map(({ r, x }) => ({ n: r.n, p: x.p, km: x.km! })),
    fiveKs: rankedResults.filter(({ x }) => x.fiveK).map(({ r, x }) => ({ n: r.n, p: x.p })),
    continents,
    hostVsPlayerFindShare: [shareFound(true), shareFound(false)],
    medianGapKm: median(gaps) ?? 0,
  };

  return {
    v: 1,
    id: STAND_IN_ID,
    title: 'Synthetic Gauntlet',
    season: 1,
    host: STAND_IN_HOST,
    community: 'CG',
    format: 'A synthetic gauntlet: the worst three-round average goes out after every round.',
    status: 'final',
    winner,
    firstRoundAt: rounds[0].openedAt!,
    lastResultsAt: rounds[rounds.length - 1].resultsAt!,
    finalists: [winner, runnerUp],
    players,
    rounds,
    stats,
  };
}
