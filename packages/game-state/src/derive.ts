// Derived/render helpers over a parsed game: participant colours, how a
// submission collapses to marker(s), distance to the nearest target, per-round
// leaderboard rows, and map bounds. Geometry uses Turf; everything speaks the
// app's `{ lat, lng }`.
import * as turf from '@turf/turf';
import type { Coordinate } from '@tpg-kit/base';
import type { StdGame, StdPhoto, StdRound, StdSubmission, StdTarget } from './types';

// Same palette the Tracker Explore page uses, for visual consistency.
const PALETTE = ['#a855f7', '#3b82f6', '#f59e0b', '#22c55e', '#ef4444', '#ec4899', '#14b8a6', '#eab308'];

export function participantColor(index: number): string {
  return index < PALETTE.length ? PALETTE[index] : `hsl(${Math.round((index * 137.508) % 360)}, 70%, 60%)`;
}

/** Map participant id → colour, by their order in the game. */
export function colorMap(game: StdGame): Map<string, string> {
  const m = new Map<string, string>();
  game.participants.forEach((p, i) => m.set(p.id, participantColor(i)));
  return m;
}

const TURF_KM = { units: 'kilometers' as const };
const pt = (c: Coordinate) => turf.point([c.lng, c.lat]);
const fromPos = (pos: number[]): Coordinate => ({ lat: pos[1], lng: pos[0] });

/** Centroid of a submission's photos — the marker we draw when `aggregate` is set. */
export function aggregatePoint(photos: StdPhoto[]): Coordinate {
  if (photos.length === 1) return photos[0].at;
  if (photos.length === 2) {
    return fromPos(turf.midpoint(pt(photos[0].at), pt(photos[1].at)).geometry.coordinates);
  }
  return fromPos(turf.center(turf.featureCollection(photos.map((p) => pt(p.at)))).geometry.coordinates);
}

export interface SubmissionMarker {
  id: string;
  coord: Coordinate;
  participantId: string;
  participantName: string;
  color: string;
  score?: number;
  aggregate?: string;
  /** Photos this marker stands for (1 for a plain pin, N for an aggregate). */
  photos: StdPhoto[];
  /** Distance (km) to the nearest target in the round, or null if no targets. */
  distanceKm: number | null;
  /** Nearest point on the nearest target — the arc endpoint. */
  nearest: Coordinate | null;
}

/** Nearest point on a target geometry and the great-circle distance to it. */
export function nearestOnTarget(c: Coordinate, target: StdTarget): { point: Coordinate; distanceKm: number } {
  const p = pt(c);
  if (target.type === 'point') {
    return { point: target.at, distanceKm: turf.distance(p, pt(target.at), TURF_KM) };
  }
  if (target.type === 'line') {
    const line = turf.lineString(target.path.map((v) => [v.lng, v.lat]));
    const snapped = turf.nearestPointOnLine(line, p, TURF_KM);
    return { point: fromPos(snapped.geometry.coordinates), distanceKm: snapped.properties.dist ?? 0 };
  }
  // area: 0 inside, otherwise distance to the (closed) ring.
  const ring = target.area.map((v) => [v.lng, v.lat]);
  ring.push(ring[0]);
  const poly = turf.polygon([ring]);
  if (turf.booleanPointInPolygon(p, poly)) return { point: c, distanceKm: 0 };
  const snapped = turf.nearestPointOnLine(turf.lineString(ring), p, TURF_KM);
  return { point: fromPos(snapped.geometry.coordinates), distanceKm: snapped.properties.dist ?? 0 };
}

function nearestAcrossTargets(c: Coordinate, targets: StdTarget[]): { point: Coordinate; distanceKm: number } | null {
  let best: { point: Coordinate; distanceKm: number } | null = null;
  for (const t of targets) {
    const r = nearestOnTarget(c, t);
    if (!best || r.distanceKm < best.distanceKm) best = r;
  }
  return best;
}

/**
 * Expand a round's submissions into the markers we actually draw. An aggregate
 * submission collapses to one marker; otherwise each photo is its own pin.
 */
export function roundMarkers(round: StdRound, colors: Map<string, string>, names: Map<string, string>): SubmissionMarker[] {
  const markers: SubmissionMarker[] = [];
  for (const sub of round.submissions) {
    const color = colors.get(sub.by) ?? '#94a3b8';
    const name = names.get(sub.by) ?? sub.by;
    const make = (id: string, coord: Coordinate, photos: StdPhoto[]): SubmissionMarker => {
      const near = nearestAcrossTargets(coord, round.targets);
      return {
        id,
        coord,
        participantId: sub.by,
        participantName: name,
        color,
        score: sub.score,
        aggregate: sub.aggregate,
        photos,
        distanceKm: near ? near.distanceKm : null,
        nearest: near ? near.point : null,
      };
    };
    if (sub.aggregate && sub.photos.length > 1) {
      markers.push(make(`${round.id}:${sub.by}`, aggregatePoint(sub.photos), sub.photos));
    } else {
      sub.photos.forEach((photo, i) => markers.push(make(`${round.id}:${sub.by}:${i}`, photo.at, [photo])));
    }
  }
  return markers;
}

export interface LeaderboardRow {
  submission: StdSubmission;
  participantName: string;
  color: string;
  /** Best (smallest) distance among the submission's render markers. */
  distanceKm: number | null;
}

/**
 * One row per submission, sorted by score (desc) when scores exist, else by
 * distance to target (asc). Scoring is the standard's blind spot — we only sort.
 */
export function roundLeaderboard(round: StdRound, colors: Map<string, string>, names: Map<string, string>): LeaderboardRow[] {
  const hasScores = round.submissions.some((s) => typeof s.score === 'number');
  const rows: LeaderboardRow[] = round.submissions.map((sub) => {
    const coords = sub.aggregate && sub.photos.length > 1 ? [aggregatePoint(sub.photos)] : sub.photos.map((p) => p.at);
    let dist: number | null = null;
    for (const c of coords) {
      const near = nearestAcrossTargets(c, round.targets);
      if (near && (dist === null || near.distanceKm < dist)) dist = near.distanceKm;
    }
    return {
      submission: sub,
      participantName: names.get(sub.by) ?? sub.by,
      color: colors.get(sub.by) ?? '#94a3b8',
      distanceKm: dist,
    };
  });
  rows.sort((a, b) => {
    if (hasScores) return (b.submission.score ?? -Infinity) - (a.submission.score ?? -Infinity);
    return (a.distanceKm ?? Infinity) - (b.distanceKm ?? Infinity);
  });
  return rows;
}

/** A short label for a round's target makeup, e.g. "2 lines" or "point". */
export function targetSummary(round: StdRound): string {
  if (round.targets.length === 0) return 'no targets';
  const counts = { point: 0, line: 0, area: 0 } as Record<StdTarget['type'], number>;
  for (const t of round.targets) counts[t.type]++;
  const parts: string[] = [];
  for (const type of ['point', 'line', 'area'] as const) {
    if (counts[type]) parts.push(`${counts[type]} ${type}${counts[type] > 1 ? 's' : ''}`);
  }
  return parts.join(' · ');
}

/** Bounding box [SW, NE] over a round's targets + submission markers, or null. */
export function roundBounds(round: StdRound, markers: SubmissionMarker[]): [Coordinate, Coordinate] | null {
  let minLat = 90,
    minLng = 180,
    maxLat = -90,
    maxLng = -180,
    any = false;
  const eat = (c: Coordinate) => {
    any = true;
    if (c.lat < minLat) minLat = c.lat;
    if (c.lat > maxLat) maxLat = c.lat;
    if (c.lng < minLng) minLng = c.lng;
    if (c.lng > maxLng) maxLng = c.lng;
  };
  for (const t of round.targets) {
    if (t.type === 'point') eat(t.at);
    else if (t.type === 'line') t.path.forEach(eat);
    else t.area.forEach(eat);
  }
  markers.forEach((m) => eat(m.coord));
  return any
    ? [
        { lat: minLat, lng: minLng },
        { lat: maxLat, lng: maxLng },
      ]
    : null;
}

/** GeoJSON for line + area targets (point targets are drawn as markers instead). */
export function targetGeoJSON(round: StdRound): GeoJSON.FeatureCollection {
  const features: GeoJSON.Feature[] = [];
  for (const t of round.targets) {
    if (t.type === 'line') {
      features.push({
        type: 'Feature',
        geometry: { type: 'LineString', coordinates: t.path.map((c) => [c.lng, c.lat]) },
        properties: { stroke: '#ef4444', 'stroke-width': 3, 'stroke-opacity': 0.9 },
      });
    } else if (t.type === 'area') {
      const ring = t.area.map((c) => [c.lng, c.lat]);
      ring.push(ring[0]);
      features.push({
        type: 'Feature',
        geometry: { type: 'Polygon', coordinates: [ring] },
        properties: {
          fill: '#ef4444',
          'fill-opacity': 0.12,
          stroke: '#ef4444',
          'stroke-width': 2,
          'stroke-opacity': 0.85,
        },
      });
    }
  }
  return { type: 'FeatureCollection', features };
}

/** Point targets only — drawn as prominent red markers. */
export function pointTargets(round: StdRound): Coordinate[] {
  return round.targets.filter((t): t is Extract<StdTarget, { type: 'point' }> => t.type === 'point').map((t) => t.at);
}

export interface SeasonGroup {
  key: string;
  label: string;
  games: StdGame[];
}

/** Group games by season / subSeason for the picker when several are pasted. */
export function seasonGroups(games: StdGame[]): SeasonGroup[] {
  const map = new Map<string, SeasonGroup>();
  for (const g of games) {
    const key = g.season != null ? `s${g.season}${g.subSeason ?? ''}` : 'unsorted';
    const label = g.season != null ? `Season ${g.season}${g.subSeason ? ` · ${g.subSeason}` : ''}` : 'Ungrouped';
    if (!map.has(key)) map.set(key, { key, label, games: [] });
    map.get(key)!.games.push(g);
  }
  return [...map.values()];
}
