/**
 * Cell-level number and coordinate parsing, tuned for the way people actually
 * write positions in spreadsheets. Pure — safe in workers.
 */
import { extractCoordinates, parseCoordinate } from '@tpg-kit/geo';
import type { Coordinate } from '@tpg-kit/base';

const DECIMAL_COMMA = /^[+-]?\d{1,3},\d+$/;
const HEMISPHERE = /^([+-]?\d+(?:[.,]\d+)?)\s*°?\s*([NSEWnsew])$/;
const DMS = /^(-?\d{1,3})\s*[°d]\s*(?:(\d{1,2}(?:[.,]\d+)?)\s*['′m]\s*)?(?:(\d{1,2}(?:[.,]\d+)?)\s*(?:["″s]|'')\s*)?([NSEWnsew])?$/;

/**
 * One number: "48.8584", "+2.29", "48,8584" (decimal comma — a thousands
 * separator can't occur in a coordinate), "48.85°", "48.85 N", "48°51'30"N".
 * NaN when the cell isn't a number.
 */
export function parseNum(raw: string): number {
  if (raw.length === 0) return NaN;
  const fast = +raw;
  if (fast === fast) {
    if (!Number.isFinite(fast)) return NaN;
    if (fast === 0 && raw.trim() === '') return NaN; // +"  " is 0
    // "0x1A" / "0o7" / "0b1" are literals, not coordinates
    if (raw.length > 2 && raw.charCodeAt(0) === 48 && /[xob]/i.test(raw[1])) return NaN;
    return fast;
  }
  const s = raw.trim();
  if (s.length === 0) return NaN;
  if (DECIMAL_COMMA.test(s)) return +s.replace(',', '.');
  let m = HEMISPHERE.exec(s);
  if (m) {
    const v = +m[1].replace(',', '.');
    return /[SWsw]/.test(m[2]) ? -Math.abs(v) : v;
  }
  if (s.endsWith('°')) {
    const v = +s.slice(0, -1).replace(',', '.');
    if (v === v) return v;
  }
  m = DMS.exec(s);
  if (m) {
    const deg = +m[1];
    const min = m[2] ? +m[2].replace(',', '.') : 0;
    const sec = m[3] ? +m[3].replace(',', '.') : 0;
    let v = Math.abs(deg) + min / 60 + sec / 3600;
    if (deg < 0 || (m[4] && /[SWsw]/.test(m[4]))) v = -v;
    return v;
  }
  return NaN;
}

/** True when the number was written without a fractional part ("17", "2019"). */
export function isIntegerText(raw: string): boolean {
  return /^\s*[+-]?\d+\s*$/.test(raw);
}

/** Digits after the decimal separator ("48.8584" → 4). */
export function decimalsOf(raw: string): number {
  const m = /[.,](\d+)/.exec(raw);
  return m ? m[1].length : 0;
}

const PAIR = /^[([]?\s*([+-]?\d{1,3}(?:\.\d+)?)\s*(?:[,;]\s*|\s+)([+-]?\d{1,3}(?:\.\d+)?)\s*[)\]]?$/;
const PAIR_DECIMAL_COMMA = /^([+-]?\d{1,3},\d+)\s*[;\s]\s*([+-]?\d{1,3},\d+)$/;
const WKT = /^POINT\s*Z?\s*\(\s*([+-]?\d+(?:\.\d+)?)\s+([+-]?\d+(?:\.\d+)?)/i;
// Degree/minute marks or a hemisphere letter touching a number, or a Maps-style link.
const RICH = /°|\d\s*['′"″]|\d\s*[NSEWnsew]\b|\b[NSEW]\s*\d|https?:\/\/|@-?\d|[?&]q=-?\d/;

const valid = (lat: number, lng: number) => lat === lat && lng === lng && lat >= -90 && lat <= 90 && lng >= -180 && lng <= 180;

/**
 * A whole position in one cell: "48.85, 2.29", "(48.85 2.29)", WKT
 * "POINT (2.29 48.85)", a Google Maps link, or a DMS pair. Returns [lat, lng].
 */
export function parseCoordCell(raw: string): [number, number] | null {
  const s = raw.trim();
  if (s.length < 3 || s.length > 600) return null;
  let m = PAIR.exec(s);
  if (m) {
    const lat = +m[1],
      lng = +m[2];
    return valid(lat, lng) ? [lat, lng] : null;
  }
  m = PAIR_DECIMAL_COMMA.exec(s);
  if (m) {
    const lat = +m[1].replace(',', '.'),
      lng = +m[2].replace(',', '.');
    return valid(lat, lng) ? [lat, lng] : null;
  }
  m = WKT.exec(s);
  if (m) {
    const lng = +m[1],
      lat = +m[2];
    return valid(lat, lng) ? [lat, lng] : null;
  }
  // Maps links and DMS pairs — only when the cell carries their markers, so a
  // name like "Route 66 12" never reads as a coordinate.
  if (!RICH.test(s) || !/\d/.test(s)) return null;
  const c = parseCoordinate(s);
  return c && valid(c.lat, c.lng) ? [c.lat, c.lng] : null;
}

/**
 * Every coordinate in a piece of text, in any format the app reads: pairs,
 * DMS, Maps links, WKT — one per line for a pasted list. Used by the editor's
 * add-a-point box and by its search, which ranks by distance when what you
 * typed is a place rather than a name.
 */
export function coordinatesIn(text: string): Coordinate[] {
  const t = text.trim();
  if (!t) return [];
  const cell = parseCoordCell(t);
  if (cell) return [{ lat: cell[0], lng: cell[1] }];
  const many = extractCoordinates(t);
  if (many.length > 1) return many;
  const one = parseCoordinate(t);
  return one ? [one] : many;
}

/** How a position is written back into a cell — plain, 6 decimals (~0.1 m). */
export function formatDeg(v: number): string {
  return String(Math.round(v * 1e6) / 1e6);
}

/**
 * A search query read as a place. Stricter than `coordinatesIn`: the whole
 * query has to be one coordinate (or carry a Maps link / DMS marks), so
 * searching for a point named "Pin 59 18" still searches names.
 */
export function coordinateQuery(text: string): Coordinate | null {
  const cell = parseCoordCell(text.trim());
  return cell ? { lat: cell[0], lng: cell[1] } : null;
}
