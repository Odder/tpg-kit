// Aggregates the flat import rows into a compact per-player index. Guesses are
// grouped by canonical handle (team labels are already split upstream so each
// player is searchable independently). Answers are not players, so they're not
// indexed.
//
// Repeat submissions of (nearly) the same spot are merged here, at ingestion, so
// every consumer — the Explore map and the normal midpoint/closest maps — reads
// one marker per location with the list of when/where it was used, and nothing
// has to re-merge at render time.

import { normalizeHandle, cleanDisplay, stem } from './normalize';
import { clusterByProximity, distanceMeters } from './proximity';
import type { ImportRow, IndexedAnswer, IndexedPoint, IndexedRound, IndexedUse, PlayerIndex } from './types';

// 6 decimals ≈ 0.11 m — finer than any guess needs, but we keep it so the
// exported coordinates match the source precision rather than truncating.
const round6 = (n: number) => Math.round(n * 1e6) / 1e6;

// Merge submissions within this many metres into one location.
const MERGE_RADIUS_M = 10;

// Two answers to one round closer than this are the same spot (the tracker map
// and the official API rarely agree to the metre).
const ANSWER_SAME_SPOT_M = 1000;

interface RawPoint {
  lat: number;
  lng: number;
  use: IndexedUse;
}

export function buildIndex(rows: ImportRow[]): PlayerIndex {
  const gameIds = new Map<string, number>();
  const games: string[] = [];
  const gameIdx = (g: string): number => {
    let id = gameIds.get(g);
    if (id === undefined) {
      id = games.length;
      gameIds.set(g, id);
      games.push(g);
    }
    return id;
  };

  const serverIds = new Map<string, number>();
  const servers: string[] = [];
  const serverIdx = (s: string): number => {
    let id = serverIds.get(s);
    if (id === undefined) {
      id = servers.length;
      serverIds.set(s, id);
      servers.push(s);
    }
    return id;
  };

  interface Acc {
    displays: Map<string, number>;
    stem: string;
    raw: RawPoint[];
  }
  const users = new Map<string, Acc>();

  const hostIds = new Map<string, number>();
  const hosts: string[] = [];
  const hostIdx = (h: string): number => {
    let id = hostIds.get(h);
    if (id === undefined) {
      id = hosts.length;
      hostIds.set(h, id);
      hosts.push(h);
    }
    return id;
  };

  // Round answer locations, deduped per game+season+round (a round may be
  // present in both a tracker map and the official API).
  const answers: IndexedAnswer[] = [];
  const answerSeen = new Set<string>();

  // Per round: its distinct answer spots and its host. The same answer from a
  // tracker map and the official API is one spot; decoys are many.
  interface RoundAcc {
    game: number;
    season: string;
    round: string;
    spots: [number, number][];
    host: number;
  }
  const roundMeta = new Map<string, RoundAcc>();
  const roundFor = (row: ImportRow): RoundAcc => {
    const season = String(row.season ?? '');
    const round = String(row.round ?? '');
    const key = `${row.game}|${season}|${round}`;
    let r = roundMeta.get(key);
    if (!r) {
      r = { game: gameIdx(row.game), season, round, spots: [], host: -1 };
      roundMeta.set(key, r);
    }
    const host = (row.host ?? '').trim();
    if (r.host < 0 && host) r.host = hostIdx(host);
    return r;
  };

  for (const row of rows) {
    const lat = round6(Number(row.lat));
    const lng = round6(Number(row.lng));
    if (!Number.isFinite(lat) || !Number.isFinite(lng)) continue;

    if (row.type === 'answer') {
      const meta = roundFor(row);
      if (!meta.spots.some(([a, b]) => distanceMeters(a, b, lat, lng) < ANSWER_SAME_SPOT_M)) meta.spots.push([lat, lng]);
      const season = String(row.season ?? '');
      const round = String(row.round ?? '');
      const key = `${row.game}|${season}|${round}`;
      if (answerSeen.has(key)) continue;
      answerSeen.add(key);
      answers.push([gameIdx(row.game), season, round, lat, lng]);
      continue;
    }
    if (row.type === 'guess') roundFor(row);
    if (row.type !== 'guess') continue;

    const handle = normalizeHandle(row.username);
    if (!handle) continue;

    let u = users.get(handle);
    if (!u) {
      u = { displays: new Map(), stem: stem(handle), raw: [] };
      users.set(handle, u);
    }
    const disp = cleanDisplay(row.username) || row.username;
    u.displays.set(disp, (u.displays.get(disp) || 0) + 1);
    const rank = (row.rank ?? '').trim();
    const base: [number, string, string, number] = [
      gameIdx(row.game),
      String(row.season ?? ''),
      String(row.round ?? ''),
      serverIdx(String(row.discord_server ?? '').trim()),
    ];
    // Append rank only when known, so rankless maps don't bloat the index.
    u.raw.push({ lat, lng, use: rank ? [...base, rank] : base });
  }

  // Order uses within a location by game, then season, then round — so the
  // occurrence list reads grouped per game ("World TPG R5, R7; Japan TPG R3").
  const num = { numeric: true } as const;
  const byGameSeasonRound = (a: IndexedUse, b: IndexedUse) =>
    a[0] - b[0] || a[1].localeCompare(b[1], undefined, num) || a[2].localeCompare(b[2], undefined, num);

  const mergeUserPoints = (raw: RawPoint[]): IndexedPoint[] =>
    clusterByProximity(raw, MERGE_RADIUS_M).map((cluster) => {
      const uses = cluster.map((c) => c.use).sort(byGameSeasonRound);
      return [cluster[0].lat, cluster[0].lng, uses] as IndexedPoint;
    });

  return {
    games,
    servers,
    users: [...users.entries()]
      .map(([h, u]) => ({
        h,
        // Most common display spelling for the handle.
        d: [...u.displays.entries()].sort((a, b) => b[1] - a[1])[0][0],
        stem: u.stem,
        n: u.raw.length,
        p: mergeUserPoints(u.raw),
      }))
      .sort((a, b) => b.n - a.n),
    answers,
    hosts,
    rounds: [...roundMeta.values()].map((r) => [r.game, r.season, r.round, r.spots.length, r.host] as IndexedRound),
  };
}
