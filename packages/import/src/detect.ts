/**
 * Column-role detection. Every column is scored two ways — what its header
 * says (matched loosely) and what its values look like across a sample spread
 * through the whole file — then position and name are chosen from the scores.
 *
 * lat/lng order that neither headers nor value ranges can settle is reported
 * as `orderAmbiguous`; the caller settles it by where the points land.
 */
import { decimalsOf, isIntegerText, parseCoordCell, parseNum } from './coords';
import type { Roles } from './types';

const SAMPLE = 600;

export interface ColumnProfile {
  filled: number;
  /** parses as a number */
  num: number;
  /** number within ±90 */
  lat: number;
  /** number within ±180 */
  lng: number;
  /** written without a fractional part */
  int: number;
  decimals: number;
  /** a whole position in one cell */
  coord: number;
  url: number;
  date: number;
  distinct: number;
  avgLen: number;
}

export interface Detection {
  hasHeader: boolean;
  /** Final column names — synthesized when the file has no header row. */
  headers: string[];
  roles: Roles;
  confidence: 'sure' | 'unsure';
  reason?: string;
  orderAmbiguous: boolean;
}

// ── header vocabulary ────────────────────────────────────────────────

function norm(h: string): string {
  return h
    .toLowerCase()
    .replace(/\(.*?\)|\[.*?\]/g, ' ')
    .replace(/[_\-./:#°]+/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
}

const LAT_EXACT = new Set(['lat', 'latitude', 'y', 'latitud', 'latitudine', 'breitengrad', 'breddegrad', 'leveysaste', 'szerokosc', 'enlem']);
const LNG_EXACT = new Set([
  'lng',
  'lon',
  'long',
  'longitude',
  'x',
  'longitud',
  'longitudine',
  'längengrad',
  'laengengrad',
  'lengdegrad',
  'pituusaste',
  'boylam',
]);
const COORD_EXACT = new Set([
  'coordinates',
  'coordinate',
  'coords',
  'coord',
  'latlng',
  'latlon',
  'latlong',
  'lat lng',
  'lat lon',
  'lat long',
  'latitude longitude',
  'location',
  'position',
  'gps',
  'geo',
  'point',
  'wkt',
  'geometry',
  'the geom',
  'geom',
  'gps coordinates',
  'google maps',
  'maps',
  'map',
  'maps link',
  'link',
  'url',
  'koordinaten',
  'coordenadas',
  'coordonnees',
]);
const NAME_SCORES: Record<string, number> = {
  name: 10,
  title: 9,
  'place name': 9,
  'location name': 9,
  label: 8,
  place: 7,
  spot: 7,
  landmark: 7,
  caption: 6,
  description: 5,
  desc: 5,
  location: 4,
  city: 4,
  town: 4,
  address: 3,
  player: 3,
  country: 2,
  notes: 1,
  note: 1,
  comment: 1,
  comments: 1,
};

export function headerKind(h: string): { lat: boolean; lng: boolean; coord: boolean; name: number } {
  const n = norm(h);
  const tokens = n.split(' ');
  const has = (t: string) => tokens.includes(t);
  const latTok = LAT_EXACT.has(n) || has('lat') || has('latitude') || tokens.some((t) => t.startsWith('latitud'));
  const lngTok =
    LNG_EXACT.has(n) || has('lng') || has('lon') || has('longitude') || (has('long') && tokens.length <= 3) || tokens.some((t) => t.startsWith('longitud'));
  const both = latTok && lngTok;
  let name = NAME_SCORES[n] ?? 0;
  if (!name && has('name')) name = 8;
  if (!name && has('title')) name = 7;
  return { lat: latTok && !both, lng: lngTok && !both, coord: both || COORD_EXACT.has(n), name };
}

// ── value profiles ───────────────────────────────────────────────────

const URL_RE = /^(https?:\/\/|www\.)/i;
const DATE_RE = /^(\d{4}[-/.]\d{1,2}[-/.]\d{1,2}|\d{1,2}[-/.]\d{1,2}[-/.]\d{2,4})([ T]\d{1,2}:\d{2})?/;

function sampleRows(rowCount: number, start: number): number[] {
  const n = rowCount - start;
  if (n <= 0) return [];
  if (n <= SAMPLE) return Array.from({ length: n }, (_, i) => start + i);
  const step = n / SAMPLE;
  return Array.from({ length: SAMPLE }, (_, i) => start + Math.floor(i * step));
}

export function profileColumn(col: string[], rows: number[]): ColumnProfile {
  const p: ColumnProfile = { filled: 0, num: 0, lat: 0, lng: 0, int: 0, decimals: 0, coord: 0, url: 0, date: 0, distinct: 0, avgLen: 0 };
  const seen = new Set<string>();
  let len = 0;
  for (const r of rows) {
    const v = col[r];
    if (!v) continue;
    p.filled++;
    len += v.length;
    seen.add(v);
    const x = parseNum(v);
    if (x === x) {
      p.num++;
      if (x >= -90 && x <= 90) p.lat++;
      if (x >= -180 && x <= 180) p.lng++;
      if (isIntegerText(v)) p.int++;
      p.decimals += decimalsOf(v);
      continue;
    }
    if (URL_RE.test(v)) p.url++;
    else if (DATE_RE.test(v)) p.date++;
    if (parseCoordCell(v)) p.coord++;
  }
  if (p.num) p.decimals /= p.num;
  p.distinct = seen.size;
  p.avgLen = p.filled ? len / p.filled : 0;
  return p;
}

const frac = (a: number, b: number) => (b > 0 ? a / b : 0);

/** A column of plain numbers that could hold one axis of a position. */
function axisLike(p: ColumnProfile, range: 'lat' | 'lng'): boolean {
  if (p.filled === 0 || frac(p.num, p.filled) < 0.9) return false;
  return frac(p[range], p.num) >= 0.98;
}

/** Counting numbers — ids, years, scores — are never a coordinate by value alone. */
function integerish(p: ColumnProfile): boolean {
  return frac(p.int, p.num) > 0.8;
}

function textLike(p: ColumnProfile): boolean {
  return p.filled > 0 && frac(p.num, p.filled) < 0.5 && frac(p.coord, p.filled) < 0.5;
}

// ── detection ────────────────────────────────────────────────────────

function looksLikeData(v: string): boolean {
  return v.length > 0 && (parseNum(v) === parseNum(v) || parseCoordCell(v) !== null || URL_RE.test(v));
}

export function detect(cols: string[][]): Detection {
  const rowCount = cols[0]?.length ?? 0;
  const first = cols.map((c) => c[0] ?? '');
  const kinds = first.map(headerKind);

  // Header row: nothing in it reads as data, and either a cell names a known
  // role or a column flips from text (row 0) to numbers/positions (the rest).
  const dataProfiles = cols.map((c) => profileColumn(c, sampleRows(rowCount, 1)));
  const firstIsData = first.some(looksLikeData);
  const flips = dataProfiles.filter((p, i) => first[i] && (frac(p.num, p.filled) >= 0.8 || frac(p.coord, p.filled) >= 0.8)).length;
  const known = kinds.filter((k) => k.lat || k.lng || k.coord || k.name > 0).length;
  const hasHeader = rowCount > 0 && !firstIsData && (known > 0 || flips > 0);

  const profiles = hasHeader ? dataProfiles : cols.map((c) => profileColumn(c, sampleRows(rowCount, 0)));
  const hk = hasHeader ? kinds : first.map(() => ({ lat: false, lng: false, coord: false, name: 0 }));
  const roles: Roles = { lat: null, lng: null, coord: null, name: null };
  let reason: string | undefined;
  let orderAmbiguous = false;
  let fromHeader = false;

  // 1. Position named by the header.
  const latH = profiles.findIndex((p, i) => hk[i].lat && axisLike(p, 'lat'));
  const lngH = profiles.findIndex((p, i) => hk[i].lng && axisLike(p, 'lng'));
  const coordH = profiles.findIndex((p, i) => hk[i].coord && frac(p.coord, p.filled) >= 0.8);
  if (latH !== -1 && lngH !== -1) {
    roles.lat = latH;
    roles.lng = lngH;
    fromHeader = true;
  } else if (coordH !== -1) {
    roles.coord = coordH;
    fromHeader = true;
  }

  // 2. Position from values alone.
  if (roles.lat === null && roles.coord === null) {
    const cands = profiles.map((p, i) => ({ p, i })).filter(({ p, i }) => axisLike(p, 'lng') && (!integerish(p) || hk[i].lat || hk[i].lng));
    const pairs: { a: number; b: number; score: number }[] = [];
    for (const A of cands) {
      if (frac(A.p.lat, A.p.num) < 0.98) continue; // A is the latitude candidate
      for (const B of cands) {
        if (A.i === B.i) continue;
        let score = 0;
        if (B.i === A.i + 1)
          score += 2; // lat, lng side by side — the usual order
        else if (A.i === B.i + 1) score += 1.5;
        score += Math.min(A.p.decimals, B.p.decimals, 6) / 2; // real coordinates have decimals
        score += frac(Math.min(A.p.num, B.p.num), Math.max(A.p.filled, B.p.filled)); // both filled
        if (frac(B.p.lat, B.p.num) < 0.98) score += 1.5; // B exceeds ±90: definitely longitude
        if (hk[A.i].lat) score += 3;
        if (hk[B.i].lng) score += 3;
        pairs.push({ a: A.i, b: B.i, score });
      }
    }
    pairs.sort((x, y) => y.score - x.score);
    const best = pairs[0];
    const coordCol = profiles.findIndex((p) => p.filled > 0 && frac(p.coord, p.filled) >= 0.8);
    if (best) {
      roles.lat = best.a;
      roles.lng = best.b;
      const inLat = (i: number) => frac(profiles[i].lat, profiles[i].num) >= 0.98;
      orderAmbiguous = inLat(best.a) && inLat(best.b) && !(hk[best.a].lat || hk[best.b].lng);
      // A contest between *different* columns (the swapped mirror is the order question above).
      const rival = pairs.find((p) => !(p.a === best.b && p.b === best.a) && (p.a !== best.a || p.b !== best.b));
      if (rival && rival.score >= best.score - 0.5) reason = 'Several columns could be the position.';
    } else if (coordCol !== -1) {
      roles.coord = coordCol;
    }
  }

  // 3. Name: best header match among text columns, else the most varied short text column.
  const used = new Set([roles.lat, roles.lng, roles.coord].filter((x): x is number => x !== null));
  let nameScore = 0;
  profiles.forEach((p, i) => {
    if (used.has(i) || !textLike(p) || frac(p.url, p.filled) > 0.5) return;
    if (hk[i].name > nameScore) {
      nameScore = hk[i].name;
      roles.name = i;
    }
  });
  if (roles.name === null) {
    let bestV = 0;
    profiles.forEach((p, i) => {
      if (used.has(i) || !textLike(p)) return;
      if (frac(p.url, p.filled) > 0.3 || frac(p.date, p.filled) > 0.3) return;
      if (p.avgLen < 2 || p.avgLen > 80) return;
      const variety = frac(p.distinct, p.filled);
      if (variety < 0.3) return;
      const v = variety + (p.avgLen <= 40 ? 0.2 : 0) + frac(p.filled, rowCount) * 0.2 - i * 0.01;
      if (v > bestV) {
        bestV = v;
        roles.name = i;
      }
    });
  }

  // Headers: keep the file's, fill blanks, de-duplicate; synthesize when absent.
  const headers = cols.map((_, i) => {
    if (hasHeader && first[i]) return first[i];
    if (i === roles.lat) return 'latitude';
    if (i === roles.lng) return 'longitude';
    if (i === roles.coord) return 'coordinates';
    if (i === roles.name) return 'name';
    return `Column ${i + 1}`;
  });
  const seen = new Map<string, number>();
  for (let i = 0; i < headers.length; i++) {
    const k = headers[i].toLowerCase();
    const n = (seen.get(k) ?? 0) + 1;
    seen.set(k, n);
    if (n > 1) headers[i] = `${headers[i]} ${n}`;
  }

  const hasPosition = roles.coord !== null || (roles.lat !== null && roles.lng !== null);
  if (!hasPosition) reason = "I couldn't find a column with coordinates.";
  const confidence = !hasPosition || reason || (orderAmbiguous && !fromHeader) ? 'unsure' : 'sure';
  return { hasHeader, headers, roles, confidence, reason, orderAmbiguous };
}
