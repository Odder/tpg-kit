// The Season Explorer's season on the mock. The explorer opens one season by id,
// `mystery-gauntlet-season-1` (its route's, tools/games). The real season names real players, so it
// lives in R2 and never in git (D24); the mock serves this synthetic one under that id instead:
// the cast's six players over five rounds, with the season's downloads.
//
// SCRIPT fixes who finishes where in each round, who finds the photo and whose photo it is. The cut
// holds in every round: after round n, the worst three-round average goes out. Everything else is
// worked out from it, with no randomness:
//
// - round 1 ran before the submissions thread: ranks and finders, but no coordinates or post times;
// - round 2: player-d and player-e tie for the worst average, and a tiebreak photo puts player-d out;
// - round 3: player-c claims a 5K (no coordinates);
// - round 4: nobody finds it, and it's player-c's own photo;
// - round 5, the final: player-b wins, player-c goes out in 2nd;
// - one resubmission a round, closest photos for some, display names (`aka`) from the cast's.

import type { LatLng, SeasonFile, SeasonPlayer, SeasonPost, SeasonResult, SeasonRound, SeasonStats } from '@tpg-kit/board';
import type { SeasonDownload } from '../seasons';

/** The explorer's season id (tools/games' route). */
export const MOCK_EXPLORER_SEASON_ID = 'mystery-gauntlet-season-1';
const HOST = 'host-a';

interface RoundScript {
  label: string;
  continent: string;
  /** A public landmark. */
  target: LatLng;
  /** Ranked best first, by letter (player-a … player-f). */
  order: string;
  finders: string;
  out: string;
  owner?: string;
  fiveK?: true;
  tiebreak?: { label: string; target: LatLng; finders: string; out: string };
  thread?: false;
}

const SCRIPT: readonly RoundScript[] = [
  { label: 'Paris', continent: 'Europe', target: [48.8584, 2.2945], order: 'abcdef', finders: 'a', out: 'f', thread: false },
  {
    label: 'Mount Fuji',
    continent: 'Asia',
    target: [35.3606, 138.7274],
    order: 'bcaed',
    finders: 'bc',
    out: 'd',
    tiebreak: { label: 'Cape Town', target: [-33.9628, 18.4098], finders: 'ed', out: 'd' },
  },
  { label: 'Sydney', continent: 'Oceania', target: [-33.8568, 151.2153], order: 'cbae', finders: 'cb', out: 'e', fiveK: true },
  { label: 'Rio de Janeiro', continent: 'South America', target: [-22.9519, -43.2105], order: 'cab', finders: '', out: 'a', owner: 'c' },
  { label: 'San Francisco', continent: 'North America', target: [37.8199, -122.4783], order: 'bc', finders: 'b', out: 'c' },
];

const LETTERS = 'abcdef';
const nameOf = (letter: string) => `player-${letter}`;
const names = (letters: string) => [...letters].map(nameOf);
/** The cast's display names (seed.ts' CAST global_name), for the players who have one. */
const AKA: Record<string, string> = { a: 'Player A', c: 'Player C', f: 'Player F' };

const R_KM = 6371.0088;
const rad = (d: number) => (d * Math.PI) / 180;
const deg = (r: number) => (r * 180) / Math.PI;
const round1 = (x: number) => Math.round(x * 10) / 10;
const round3 = (x: number) => Math.round(x * 1000) / 1000;
const round5 = (x: number) => Math.round(x * 1e5) / 1e5;

function haversineKm(a: LatLng, b: LatLng): number {
  const s = Math.sin(rad(b[0] - a[0]) / 2) ** 2 + Math.cos(rad(a[0])) * Math.cos(rad(b[0])) * Math.sin(rad(b[1] - a[1]) / 2) ** 2;
  return 2 * R_KM * Math.asin(Math.min(1, Math.sqrt(s)));
}

/** The point `km` from `from` on a bearing, to 5 decimals. */
function destination(from: LatLng, bearing: number, km: number): LatLng {
  const d = km / R_KM;
  const b = rad(bearing);
  const lat1 = rad(from[0]);
  const lng1 = rad(from[1]);
  const lat2 = Math.asin(Math.sin(lat1) * Math.cos(d) + Math.cos(lat1) * Math.sin(d) * Math.cos(b));
  const lng2 = lng1 + Math.atan2(Math.sin(b) * Math.sin(d) * Math.cos(lat1), Math.cos(d) - Math.sin(lat1) * Math.sin(lat2));
  return [round5(deg(lat2)), round5(((deg(lng2) + 540) % 360) - 180)];
}

const median = (xs: number[]): number | null => {
  if (!xs.length) return null;
  const s = [...xs].sort((a, b) => a - b);
  const m = s.length >> 1;
  return s.length % 2 ? s[m] : (s[m - 1] + s[m]) / 2;
};

/** The race average after round `n` (rounds n-2..n) for everyone ranked in it. */
function raceAfter(n: number): Map<string, number> {
  const out = new Map<string, number>();
  for (const letter of SCRIPT[n - 1].order) {
    const ranks: number[] = [];
    for (let k = Math.max(1, n - 2); k <= n; k++) {
      const i = SCRIPT[k - 1].order.indexOf(letter);
      if (i >= 0) ranks.push(i + 1);
    }
    out.set(nameOf(letter), ranks.reduce((a, b) => a + b, 0) / ranks.length);
  }
  return out;
}

function buildSeason(start: number): SeasonFile {
  const HOUR = 3_600_000;
  const rounds: SeasonRound[] = [];
  let previous: LatLng | null = null;

  SCRIPT.forEach((s, i) => {
    const n = i + 1;
    const inThread = s.thread !== false;
    const hours = 24 + 2 * n;
    const opened = start + (n - 1) * 3 * 24 * HOUR;
    const closes = opened + hours * HOUR;
    const resultsAt = closes + 2 * HOUR;
    const owner = s.owner ? nameOf(s.owner) : HOST;
    const finders = names(s.finders);
    const posts: SeasonPost[] = [];

    const results: SeasonResult[] = [...s.order].map((letter, pos) => {
      const p = nameOf(letter);
      const found = finders.indexOf(p) + 1;
      const own = owner === p;
      const result: SeasonResult = { p, rank: pos + 1, ll: null, km: null, scored: null, found };
      if (own) result.own = true;
      const fiveK = !!s.fiveK && pos === 0;
      if (fiveK) result.fiveK = true;
      if (!inThread) return result;
      if (fiveK) {
        result.h = round3(hours * 0.3);
        result.posts = 0;
        return result;
      }
      const f = s.finders.length;
      const km = pos < f ? round1(0.6 + 1.7 * pos) : round1((18 + 7 * n) * 2.6 ** (pos - f));
      result.km = km;
      result.scored = found > 0 || own ? round3(km / 10) : km;
      const bearing = (n * 67 + pos * 101) % 360;
      result.ll = destination(s.target, bearing, km);
      result.h = round3(hours * ((0.2 + 0.23 * pos + 0.07 * n) % 0.97));
      // One player a round posted twice: an earlier submission, then the one that counts.
      const twice = pos === n % s.order.length;
      if (twice) posts.push({ p, ll: destination(s.target, (bearing + 90) % 360, round1(km * 1.8)), h: round3(result.h * 0.5) });
      posts.push({ p, ll: result.ll, h: result.h, final: true, ...(twice ? { resub: true } : {}) });
      result.posts = twice ? 2 : 1;
      if (found === 0 && pos % 2 === 0) {
        result.bestKm = round1(km * 0.45);
        result.best = destination(s.target, (bearing + 40) % 360, result.bestKm);
      }
      return result;
    });
    posts.sort((a, b) => a.h - b.h);

    const race = raceAfter(n);
    const out = names(s.out);
    const best = Math.min(...race.values());
    const stayed = [...race].filter(([p]) => !out.includes(p));
    const worst = Math.max(...stayed.map(([, v]) => v));
    const round: SeasonRound = {
      n,
      label: s.label,
      country: `Country ${LETTERS[i].toUpperCase()}`,
      continent: s.continent,
      target: s.target,
      owner,
      hostPhoto: owner === HOST,
      openedAt: new Date(opened).toISOString(),
      closesAt: new Date(closes).toISOString(),
      resultsAt: new Date(resultsAt).toISOString(),
      hours,
      alive: s.order.length,
      finders,
      pole: [...race].filter(([, v]) => v === best).map(([p]) => p),
      hotSeat: n === SCRIPT.length ? [] : stayed.filter(([, v]) => v === worst).map(([p]) => p),
      out,
      gapKm: previous ? round1(haversineKm(previous, s.target)) : null,
      inThread,
      results,
      posts,
    };
    if (inThread) {
      const crowdKm = round1(40 + 55 * n);
      round.crowd = {
        ll: destination(s.target, (n * 131) % 360, crowdKm),
        km: crowdKm,
        beat: round3(results.filter((r) => r.km != null && r.km > crowdKm).length / results.length),
      };
    }
    if (s.tiebreak) {
      const tb = s.tiebreak;
      const tbFinders = names(tb.finders);
      round.tiebreak = {
        label: tb.label,
        target: tb.target,
        owner: HOST,
        openedAt: new Date(resultsAt).toISOString(),
        closesAt: new Date(resultsAt + 6 * HOUR).toISOString(),
        finders: tbFinders,
        out: names(tb.out),
        results: tbFinders.map((p, k) => {
          const km = round1(2.5 * (k + 1) ** 2);
          return { p, rank: k + 1, ll: destination(tb.target, 45 + 120 * k, km), km, scored: round3(km / 10), found: k + 1 };
        }),
      };
    }
    rounds.push(round);
    previous = s.target;
  });

  // ─── Players, from the rounds ───
  const last = SCRIPT[SCRIPT.length - 1];
  const winner = nameOf(last.order[0]);
  const runnerUp = nameOf(last.out);
  const outIn = new Map<string, number>();
  const placeOf = new Map<string, number>([[winner, 1]]);
  rounds.forEach((r, i) => {
    for (const p of names(SCRIPT[i].out)) {
      outIn.set(p, r.n);
      placeOf.set(p, r.alive - SCRIPT[i].out.length + 1);
    }
  });

  const players: SeasonPlayer[] = [...LETTERS].map((letter) => {
    const name = nameOf(letter);
    const mine = rounds.flatMap((r) => r.results.filter((x) => x.p === name).map((x) => ({ r, x })));
    const ranks = mine.map(({ x }) => x.rank!);
    const finds = mine.filter(({ x }) => x.found > 0);
    const hotSeats = rounds.filter((r) => r.hotSeat.includes(name));
    const finalist = name === winner || name === runnerUp;
    const player: SeasonPlayer = {
      name,
      status: finalist || !outIn.has(name) ? 'alive' : 'out',
      outRound: finalist ? null : (outIn.get(name) ?? null),
      place: placeOf.get(name),
      rounds: ranks.length,
      finds: finds.length,
      firstFinds: finds.filter(({ x }) => x.found === 1).length,
      meanRank: round3(ranks.reduce((a, b) => a + b, 0) / ranks.length),
      medianRank: median(ranks),
      bestRank: Math.min(...ranks),
      wins: ranks.filter((r) => r === 1).length,
      poles: rounds.filter((r) => r.pole.includes(name)).length,
      hotSeats: hotSeats.length,
      photosUsed: rounds.filter((r) => r.owner === name).length,
    };
    if (AKA[letter]) player.aka = AKA[letter];
    if (letter === 'd') player.outVia = 'tiebreak';
    if (hotSeats.length) player.hotSeatSurvived = hotSeats.filter((r) => !rounds.find((q) => q.n === r.n + 1)?.out.includes(name)).length;
    if (finds.length) {
      const ranked = finds.filter(({ r }) => r.finders.length >= 2);
      player.finder = {
        rate: round3(finds.length / ranks.length),
        speed: round3(ranked.length ? ranked.reduce((a, { r, x }) => a + (r.finders.length - x.found + 1) / r.finders.length, 0) / ranked.length / 0.75 : 1),
        h2h: round3(ranked.length ? ranked.reduce((a, { r, x }) => a + (r.finders.length - x.found) / (r.finders.length - 1), 0) / ranked.length : 0),
        ranked: ranked.length,
      };
    }
    const timed = mine.filter(({ r, x }) => x.h != null && r.hours != null);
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
      player.closest = {
        rate: round3(withBest.length ? withBest.filter(({ x }) => x.km! - x.bestKm! <= 1).length / withBest.length : 1),
        rateFound: finds.length ? 1 : null,
        placesLost: round3(withBest.length / timed.length),
      };
    }
    return player;
  });
  players.sort((a, b) => (a.place ?? 99) - (b.place ?? 99));

  // ─── The stats block, from the rounds ───
  const counted = rounds.flatMap((r) => r.posts.filter((q) => q.final).map((q) => ({ r, q })));
  const finalHist = Array.from({ length: 24 }, () => 0);
  for (const { r, q } of counted) finalHist[Math.min(23, Math.floor((q.h / r.hours!) * 24))]++;
  const ranked = rounds.flatMap((r) => r.results.map((x) => ({ r, x })));
  const pctOf = (xs: typeof ranked) =>
    xs.length ? round3(xs.reduce((a, { r, x }) => a + (r.alive > 1 ? (x.rank! - 1) / (r.alive - 1) : 0), 0) / xs.length) : 0;
  const share = (host: boolean) => {
    const rs = rounds.filter((r) => r.hostPhoto === host);
    return rs.length ? round3(rs.reduce((a, r) => a + r.finders.length / r.alive, 0) / rs.length) : 0;
  };
  const hotSeatRounds = rounds.flatMap((r) => r.hotSeat.map((p) => ({ r, p })));
  const stats: SeasonStats = {
    finds: rounds.reduce((a, r) => a + r.finders.length, 0),
    zeroFindRounds: rounds.filter((r) => r.finders.length === 0).map((r) => r.n),
    hostPhotos: rounds.filter((r) => r.hostPhoto).length,
    coordinatePosts: rounds.reduce((a, r) => a + r.posts.length, 0),
    finderWonRound: [rounds.filter((r) => r.results.some((x) => x.rank === 1 && x.found > 0)).length, rounds.filter((r) => r.finders.length > 0).length],
    rankPctFound: pctOf(ranked.filter(({ x }) => x.found > 0)),
    rankPctNotFound: pctOf(ranked.filter(({ x }) => x.found === 0)),
    finderOrderVsPostRho: 0.25,
    finalHist,
    lastHourShare: round3(counted.filter(({ r, q }) => r.hours! - q.h <= 1).length / counted.length),
    last10MinShare: round3(counted.filter(({ r, q }) => r.hours! - q.h <= 1 / 6).length / counted.length),
    waitingRho: -0.1,
    resubShare: round3(counted.filter(({ q }) => q.resub).length / counted.length),
    echo: { radiusKm: 50, observed: 2, expected: 1.5, p: 0.3, nearFinderAfter: 1, nearFinderBefore: 1, minQ: 0.05 },
    closest: { rateFound: 1, rateNotFound: 0.5, medianRatioNotFound: 2.2, placesLost: 0.4, placesLostFound: 0, powerRho: 0.1 },
    hotSeat: {
      appearances: hotSeatRounds.length,
      eliminatedNext: hotSeatRounds.filter(({ r, p }) => rounds.find((q) => q.n === r.n + 1)?.out.includes(p)).length,
    },
    spots: rounds.slice(1, 3).map((r) => ({ ll: r.target, finals: 2, players: 2, rounds: 1 })),
    closeCalls: ranked
      .filter(({ x }) => x.found === 0 && x.km != null)
      .sort((a, b) => a.x.km! - b.x.km! || a.r.n - b.r.n)
      .slice(0, 5)
      .map(({ r, x }) => ({ n: r.n, p: x.p, km: x.km! })),
    fiveKs: ranked.filter(({ x }) => x.fiveK).map(({ r, x }) => ({ n: r.n, p: x.p })),
    continents: rounds.map((r) => ({ name: r.continent, rounds: 1, findShare: round3(r.finders.length / r.alive) })),
    hostVsPlayerFindShare: [share(true), share(false)],
    medianGapKm: median(rounds.map((r) => r.gapKm).filter((g): g is number => g != null)) ?? 0,
  };

  return {
    v: 1,
    id: MOCK_EXPLORER_SEASON_ID,
    title: 'Synthetic Gauntlet',
    season: 1,
    host: HOST,
    community: 'SERVER-A',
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

/** The explorer's season: five rounds, a hundred days before `epoch` (the mock's clock). */
export function explorerSeason(epoch: number): SeasonFile {
  return buildSeason(epoch - 100 * 86_400_000);
}

/** Its downloads: three CSVs and a read-me, which R2 holds, and the season file, as files.json lists them. */
export function explorerSeasonFiles(season: SeasonFile): { manifest: Omit<SeasonDownload, 'url'>[]; bodies: Map<string, { type: string; body: string }> } {
  const csv = (rows: (string | number | null)[][]) => `${rows.map((r) => r.map((v) => (v == null ? '' : String(v))).join(',')).join('\n')}\n`;
  const rounds = csv([
    ['round', 'label', 'continent', 'alive', 'finders', 'out'],
    ...season.rounds.map((r) => [r.n, r.label, r.continent, r.alive, r.finders.join(' '), r.out.join(' ')]),
  ]);
  const results = csv([['round', 'player', 'rank', 'km', 'found'], ...season.rounds.flatMap((r) => r.results.map((x) => [r.n, x.p, x.rank, x.km, x.found]))]);
  const players = csv([
    ['player', 'place', 'status', 'out_round', 'rounds', 'finds', 'mean_rank'],
    ...season.players.map((p) => [p.name, p.place ?? null, p.status, p.outRound, p.rounds, p.finds, p.meanRank]),
  ]);
  const readme = `# ${season.title}\n\nA made-up season for the mock: the cast's six players over ${season.rounds.length} rounds.\n`;
  const lines = (s: string) => s.trim().split('\n').length - 1;
  const manifest: Omit<SeasonDownload, 'url'>[] = [
    {
      name: 'rounds.csv',
      title: 'Rounds',
      about: 'One row a round.',
      rows: lines(rounds),
      bytes: rounds.length,
      columns: [
        { names: ['round', 'label', 'continent'], about: 'Which round, and where.' },
        { names: ['alive', 'finders', 'out'], about: 'Who was in, who found it, who went out.' },
      ],
    },
    {
      name: 'results.csv',
      title: 'Results',
      about: 'One row a player a round.',
      rows: lines(results),
      bytes: results.length,
      columns: [
        { names: ['round', 'player', 'rank'], about: 'The official rank.' },
        { names: ['km', 'found'], about: 'How far, and their place in the finder list (0: not found).' },
      ],
    },
    {
      name: 'players.csv',
      title: 'Players',
      about: 'One row a player.',
      rows: lines(players),
      bytes: players.length,
      columns: [
        { names: ['player', 'place', 'status', 'out_round'], about: 'How they finished.' },
        { names: ['rounds', 'finds', 'mean_rank'], about: 'Their season in three numbers.' },
      ],
    },
    { name: 'README.md', title: 'Read me', about: 'What the files hold.', rows: null, bytes: readme.length, columns: [] },
    {
      name: `${season.id}.json`,
      title: 'The season file',
      about: 'Everything, as the explorer reads it.',
      rows: null,
      bytes: JSON.stringify(season).length,
      columns: [],
    },
  ];
  const type = (name: string) => (name.endsWith('.md') ? 'text/markdown; charset=utf-8' : 'text/csv; charset=utf-8');
  const bodies = new Map(
    Object.entries({ 'rounds.csv': rounds, 'results.csv': results, 'players.csv': players, 'README.md': readme }).map(([name, body]) => [
      name,
      { type: type(name), body },
    ]),
  );
  return { manifest, bodies };
}
