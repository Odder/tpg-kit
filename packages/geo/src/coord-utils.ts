import type { Coordinate } from './types';
import { FULL_PLUS_CODE, decodePlusCode } from './plus-code';

/**
 * Extract all coordinates from a text string, in the order they appear.
 * Useful for parsing messages, documents, or any text containing multiple coordinates.
 *
 * @param text - The text to search for coordinates
 * @returns Array of found coordinates (may be empty)
 *
 * @example
 * extractCoordinates("Meet at 40.7128, -74.0060 or 51.5074, -0.1278")
 * // Returns: [{ lat: 40.7128, lng: -74.0060 }, { lat: 51.5074, lng: -0.1278 }]
 */
export function extractCoordinates(text: string): Coordinate[] {
  if (!text || typeof text !== 'string') {
    return [];
  }

  const coordinates: Coordinate[] = [];
  const seen = new Set<string>(); // Avoid duplicates

  // Extract one line at a time. A coordinate pair lives on a single line, so
  // scanning per line stops the whitespace-separated patterns from pairing the
  // number that ends one line with the number that starts the next (which would
  // invent a phantom coordinate, e.g. a list's last longitude joining the next
  // line's first latitude).
  for (const line of text.split(/\r?\n/)) {
    if (!line.trim()) continue;
    for (const coord of readLine(line)) {
      const key = `${coord.lat.toFixed(6)},${coord.lng.toFixed(6)}`;
      if (!seen.has(key)) {
        seen.add(key);
        coordinates.push(coord);
      }
    }
  }

  return coordinates;
}

/** A Discord custom emoji, `<:5K:123456>`. Its id is digits, never a coordinate. */
const CUSTOM_EMOJI = /<a?:\w+:\d+>/g;

/** A link, with or without a scheme. The digits inside one belong to the link. */
const URL_TOKEN = /(?:https?:\/\/|www\.|maps\.google\.|google\.[a-z.]+\/maps|goo\.gl\/|plus\.codes\/|openstreetmap\.org\/)[^\s<>]+/gi;

/**
 * Stands in for text already read, keeping positions. Not a space, on purpose:
 * the patterns below hold several `\s*` in a row, which backtrack explosively on
 * a long run of whitespace (one message with 160 spaces after a number used to
 * hang the parser). So a line reaches them with its whitespace collapsed, and
 * nothing may put a run back.
 */
const READ_MARK = '￼';
const markRead = (text: string) => READ_MARK.repeat(text.length);

/** A line with its links taken out. */
export function withoutUrls(line: string): string {
  return line.replace(URL_TOKEN, ' ');
}

// A direction letter only counts as one on its own: "34.5 W", not the W of
// "34.5 Wooden bridge" or "34.5 w/ friends", nor the s that ends "Bus 12.3".

/** Degrees, minutes, seconds: 40°42'46"N 74°0'22"W or 40d42m46sN, 74d0m22sW. */
const DMS_PAIR = /(-?\d+)[°d]\s*(\d+)?[′'m]?\s*(\d+(?:\.\d+)?)?[″"s]?\s*([NSns])\s*[,\s]+\s*(-?\d+)[°d]\s*(\d+)?[′'m]?\s*(\d+(?:\.\d+)?)?[″"s]?\s*([EWew])/gi;

/** Decimal commas: 48,85762° N, 2,29496° E or 48,8576 2,2949. */
const COMMA_DECIMAL_PAIR =
  /(?<![\d.,A-Za-z])([NS](?![A-Za-z/]))?\s*(-?\d{1,2}),(\d{2,})\s*(°)?\s*([NS](?![A-Za-z/]))?(\s*[,;\s]\s*)([EW](?![A-Za-z/]))?\s*(-?\d{1,3}),(\d{2,})(?![\d.,])\s*(°)?\s*([EW](?![A-Za-z/]))?/gi;

/** Decimals with direction letters: 40.7128N, 74.0060W or N40.7128, W74.0060 or 4.57747° N, 115.12182° E. */
const DIRECTIONAL_PAIR =
  /(?<![A-Za-z\d.-])([NS])?\s*(\d+\.?\d*)\s*°?\s*([NS](?![A-Za-z/]))?\s*[,\s]+\s*([EW](?![A-Za-z/]))?\s*(\d+\.?\d*)\s*°?\s*([EW](?![A-Za-z/]))?/gi;

/** Plain decimals. A full stop may follow, for a sentence ending on a coordinate. */
const COMMA_PAIR = /(?<![\d.])(-?\d+\.\d+)\s*,\s*(-?\d+\.\d+)(?!\d)/g;
const SPACE_PAIR = /(?<![\d.])(-?\d+\.\d+)\s+(-?\d+\.\d+)(?!\d)/g;

/** Whole numbers only count as a whole line: "round 5, 30 km away" is no coordinate. */
const WHOLE_LINE_INTEGER_PAIR = /^[\s￼]*[([{]?\s*(-?\d{1,2})\s*,\s*(-?\d{1,3})\s*[)\]}]?[\s￼]*$/g;

function readPair(match: RegExpMatchArray): Coordinate | null {
  return validateAndReturn(parseFloat(match[1]), parseFloat(match[2]));
}

function readDmsPair(match: RegExpMatchArray): Coordinate | null {
  let lat = Math.abs(parseFloat(match[1])) + parseFloat(match[2] || '0') / 60 + parseFloat(match[3] || '0') / 3600;
  let lng = Math.abs(parseFloat(match[5])) + parseFloat(match[6] || '0') / 60 + parseFloat(match[7] || '0') / 3600;
  if (match[4].toUpperCase() === 'S') lat = -lat;
  if (match[8].toUpperCase() === 'W') lng = -lng;
  return validateAndReturn(lat, lng);
}

function readCommaDecimalPair(match: RegExpMatchArray): Coordinate | null {
  const [, latPrefix, latWhole, latFraction, latDegree, latSuffix, separator, lngPrefix, lngWhole, lngFraction, lngDegree, lngSuffix] = match;
  const latDir = (latPrefix || latSuffix || '').toUpperCase();
  const lngDir = (lngPrefix || lngSuffix || '').toUpperCase();
  // Undecorated, it has to be unmistakable: "12,345 67,890" is two thousands.
  const decorated = latDir || lngDir || latDegree || lngDegree;
  if (!decorated && !(latFraction.length >= 4 && lngFraction.length >= 4 && /[\s;]/.test(separator))) return null;
  let lat = parseFloat(`${latWhole}.${latFraction}`);
  let lng = parseFloat(`${lngWhole}.${lngFraction}`);
  if (latDir === 'S') lat = -Math.abs(lat);
  if (lngDir === 'W') lng = -Math.abs(lng);
  return validateAndReturn(lat, lng);
}

function readDirectionalPair(match: RegExpMatchArray): Coordinate | null {
  const latDir = (match[1] || match[3] || '').toUpperCase();
  const lngDir = (match[4] || match[6] || '').toUpperCase();
  if (!latDir && !lngDir) return null;
  // Whole numbers need both letters: "Section 5, 30 W" is no coordinate, "40N 74W" is.
  const decimals = match[2].includes('.') && match[5].includes('.');
  if (!decimals && !(latDir && lngDir)) return null;
  let lat = parseFloat(match[2]);
  let lng = parseFloat(match[5]);
  if (latDir === 'S') lat = -Math.abs(lat);
  if (lngDir === 'W') lng = -Math.abs(lng);
  return validateAndReturn(lat, lng);
}

/**
 * Every coordinate on one line. Each format blanks what it has read, so no later
 * format can read the same numbers again (a pair with a direction letter used to
 * come back a second time as a plain pair, with the sign lost).
 *
 * A map's camera position and a plus code's cell centre only approximate the
 * spot, so they count only when the line says nothing more exact.
 */
function readLine(rawLine: string): Coordinate[] {
  // Most lines of a thread are chat. Every format needs a digit, or a plus code's +.
  if (!/[\d+]/.test(rawLine)) return [];

  type Found = { at: number; coord: Coordinate };
  const exact: Found[] = [];
  const approximate: Found[] = [];
  let line = rawLine.replace(CUSTOM_EMOJI, ' ').replace(/\s+/g, ' ');

  for (const match of line.matchAll(URL_TOKEN)) {
    const reading = readUrl(match[0]);
    if (reading) (reading.exact ? exact : approximate).push({ at: match.index ?? 0, coord: reading.coord });
  }
  line = line.replace(URL_TOKEN, markRead);

  const take = (pattern: RegExp, into: Found[], read: (match: RegExpMatchArray) => Coordinate | null) => {
    for (const match of [...line.matchAll(pattern)]) {
      const coord = read(match);
      if (!coord) continue;
      const at = match.index ?? 0;
      into.push({ at, coord });
      line = line.slice(0, at) + markRead(match[0]) + line.slice(at + match[0].length);
    }
  };

  if (line.includes('+')) take(FULL_PLUS_CODE, approximate, (match) => decodePlusCode(match[0]));
  take(DMS_PAIR, exact, readDmsPair);
  take(COMMA_DECIMAL_PAIR, exact, readCommaDecimalPair);
  take(DIRECTIONAL_PAIR, exact, readDirectionalPair);
  take(COMMA_PAIR, exact, readPair);
  take(SPACE_PAIR, exact, readPair);
  take(WHOLE_LINE_INTEGER_PAIR, exact, readPair);

  return (exact.length > 0 ? exact : approximate).sort((a, b) => a.at - b.at).map((found) => found.coord);
}

/**
 * Parse a coordinate input string supporting many common formats.
 *
 * Supported formats:
 * - Decimal: "40.7128, -74.0060" or "40.7128 -74.0060"
 * - With direction: "40.7128N, 74.0060W" or "N40.7128, W74.0060"
 * - DMS: "40°42'46"N 74°0'22"W" or "40d42m46sN 74d0m22sW"
 * - Google Maps URL: "https://www.google.com/maps?q=40.7128,-74.0060"
 * - Google Maps @: "https://maps.google.com/@40.7128,-74.0060,15z"
 * - OpenStreetMap: "https://www.openstreetmap.org/#map=15/40.7128/-74.0060"
 * - Full plus code: "87G8Q2M4+G6" or "https://plus.codes/87G8Q2M4+G6"
 * - Decimal commas: "48,85762° N, 2,29496° E"
 * - With brackets: "(40.7128, -74.0060)" or "[40.7128, -74.0060]"
 * - Various separators: comma, space, tab, semicolon, pipe
 */
export function parseCoordinate(input: string): Coordinate | null {
  if (!input || typeof input !== 'string') {
    return null;
  }

  const trimmed = input.trim();
  if (!trimmed) {
    return null;
  }

  // Try URL formats first
  const urlResult = parseFromUrl(trimmed);
  if (urlResult) return urlResult;

  // Try decimal commas (e.g., "48,85762° N, 2,29496° E")
  const commaResult = parseFromCommaDecimal(trimmed);
  if (commaResult) return commaResult;

  // Try DMS format
  const dmsResult = parseFromDMS(trimmed);
  if (dmsResult) return dmsResult;

  // Try decimal with direction (e.g., "40.7128N 74.0060W")
  const dirResult = parseFromDecimalWithDirection(trimmed);
  if (dirResult) return dirResult;

  // Try simple decimal formats
  const decimalResult = parseFromDecimal(trimmed);
  if (decimalResult) return decimalResult;

  return null;
}

/**
 * Parse coordinates from URL formats (Google Maps, OpenStreetMap, etc.)
 */
function parseFromUrl(input: string): Coordinate | null {
  return readUrl(input)?.coord ?? null;
}

/** A full plus code anywhere in a text, including URL-encoded (`8FVC9G8F%2B6X`). */
function findPlusCode(input: string): Coordinate | null {
  let decoded = input;
  try {
    decoded = decodeURIComponent(input);
  } catch {
    // A stray % in pasted text: read it as it is.
  }
  const code = decoded.match(FULL_PLUS_CODE)?.[0];
  return code ? decodePlusCode(code) : null;
}

/**
 * Where a URL points, and whether that is the spot itself (`exact`) or only near
 * it: the camera behind `@`, a map view, or a plus code's cell.
 */
function readUrl(input: string): { coord: Coordinate; exact: boolean } | null {
  const pair = (lat: string, lng: string, exact: boolean) => {
    const coord = validateAndReturn(parseFloat(lat), parseFloat(lng));
    return coord && { coord, exact };
  };

  // Google Maps place link: the pin is `!3d<lat>!4d<lng>` in the data blob —
  // the `@lat,lng` before it is only where the camera was.
  const googlePinMatch = input.match(/!3d(-?\d+\.?\d*)!4d(-?\d+\.?\d*)/);
  if (googlePinMatch) {
    const pin = pair(googlePinMatch[1], googlePinMatch[2], true);
    if (pin) return pin;
  }

  // plus.codes/<code>, /maps/place/<code>, ?q=<code>
  const plusCoded = findPlusCode(input);
  if (plusCoded) return { coord: plusCoded, exact: false };

  // Google Maps: ?q=lat,lng, ?query=lat,lng (api=1 links), ?ll=lat,lng
  const googleQMatch = input.match(/[?&](?:q|query|ll)=(-?\d+\.?\d*)(?:[,\s+]|%2C|%20)+(-?\d+\.?\d*)/i);
  if (googleQMatch) {
    return pair(googleQMatch[1], googleQMatch[2], true);
  }

  // Google Maps: /maps/search/lat,+lng or /maps/place/lat,lng
  const googlePathMatch = input.match(/\/maps\/(?:search|place)\/(-?\d+\.?\d*)(?:[,\s+]|%2C|%20)+(-?\d+\.?\d*)/i);
  if (googlePathMatch) {
    return pair(googlePathMatch[1], googlePathMatch[2], true);
  }

  // Google Maps: @lat,lng or /place/.../@lat,lng
  const googleAtMatch = input.match(/@(-?\d+\.?\d*)[,\s]+(-?\d+\.?\d*)/);
  if (googleAtMatch) {
    return pair(googleAtMatch[1], googleAtMatch[2], false);
  }

  // OpenStreetMap: #map=zoom/lat/lng
  const osmMatch = input.match(/#map=\d+\/(-?\d+\.?\d*)\/(-?\d+\.?\d*)/);
  if (osmMatch) {
    return pair(osmMatch[1], osmMatch[2], false);
  }

  // Generic URL with lat/lng or latitude/longitude parameters
  const latLngParams = input.match(/[?&]lat(?:itude)?=(-?\d+\.?\d*).*[?&]l(?:o?n|ng)(?:gitude)?=(-?\d+\.?\d*)/i);
  if (latLngParams) {
    return pair(latLngParams[1], latLngParams[2], true);
  }

  return null;
}

/** One decimal-comma coordinate and nothing else numeric around it. */
function parseFromCommaDecimal(input: string): Coordinate | null {
  const text = input.replace(/\s+/g, ' ');
  const match = [...text.matchAll(COMMA_DECIMAL_PAIR)][0];
  if (!match) return null;
  const at = match.index ?? 0;
  if (/\d/.test(text.slice(0, at) + text.slice(at + match[0].length))) return null;
  return readCommaDecimalPair(match);
}

/**
 * Parse DMS (Degrees, Minutes, Seconds) format
 * Examples: "40°42'46"N 74°0'22"W", "40d42m46sN 74d0m22sW"
 */
function parseFromDMS(input: string): Coordinate | null {
  // Pattern for DMS with various notations
  // Matches: 40°42'46"N or 40d42m46sN or 40° 42' 46" N
  // Direction can be N/S/E/W
  const dmsPattern = /(-?\d+)[°d]\s*(\d+)?[′'m]?\s*(\d+(?:\.\d+)?)?[″"s]?\s*([NSEWnsew])?/gi;

  const matches = [...input.matchAll(dmsPattern)];
  if (matches.length < 2) {
    return null;
  }

  // Determine which is lat (has N/S or first without direction) and which is lng (has E/W or second)
  let lat: number | null = null;
  let lng: number | null = null;

  for (const match of matches) {
    const value = parseDMSValue(match);
    if (value === null) continue;

    const direction = match[4]?.toUpperCase();

    if (direction === 'N' || direction === 'S') {
      lat = value;
    } else if (direction === 'E' || direction === 'W') {
      lng = value;
    } else {
      // No direction specified, assign in order
      if (lat === null) {
        lat = value;
      } else if (lng === null) {
        lng = value;
      }
    }
  }

  if (lat === null || lng === null) {
    return null;
  }

  return validateAndReturn(lat, lng);
}

/**
 * Parse a single DMS value to decimal degrees
 */
function parseDMSValue(match: RegExpMatchArray): number | null {
  const degrees = parseFloat(match[1]);
  const minutes = match[2] ? parseFloat(match[2]) : 0;
  const seconds = match[3] ? parseFloat(match[3]) : 0;
  const direction = match[4]?.toUpperCase();

  if (isNaN(degrees)) return null;

  let decimal = Math.abs(degrees) + minutes / 60 + seconds / 3600;

  // Apply sign based on direction or original sign
  if (direction === 'S' || direction === 'W') {
    decimal = -decimal;
  } else if (degrees < 0) {
    decimal = -decimal;
  }

  return decimal;
}

/**
 * Parse decimal degrees with direction letters
 * Examples: "40.7128N, 74.0060W" or "N40.7128, W74.0060" or "40.7128 N 74.0060 W"
 */
function parseFromDecimalWithDirection(input: string): Coordinate | null {
  // Pattern: optional direction, number, optional direction
  // Matches both "N40.7128" and "40.7128N"
  const pattern = /([NSns])?\s*(-?\d+\.?\d*)\s*([NSns])?/g;
  const matches = [...input.matchAll(pattern)].filter((m) => m[2] && !isNaN(parseFloat(m[2])));

  if (matches.length < 2) {
    return null;
  }

  // Find lat (has N/S) and lng (has E/W)
  let lat: number | null = null;
  let lng: number | null = null;

  // Check all matches for direction indicators
  const allParts = input.match(/([NSEWnsew]?\s*-?\d+\.?\d*\s*[NSEWnsew]?)/g);
  if (!allParts || allParts.length < 2) {
    return null;
  }

  for (const part of allParts) {
    const trimmedPart = part.trim();
    if (!trimmedPart) continue;

    const hasN = /[Nn]/.test(trimmedPart);
    const hasS = /[Ss]/.test(trimmedPart);
    const hasE = /[Ee]/.test(trimmedPart);
    const hasW = /[Ww]/.test(trimmedPart);

    const numMatch = trimmedPart.match(/-?\d+\.?\d*/);
    if (!numMatch) continue;

    const value = parseFloat(numMatch[0]);
    if (isNaN(value)) continue;

    if (hasN || hasS) {
      lat = hasS ? -Math.abs(value) : Math.abs(value);
    } else if (hasE || hasW) {
      lng = hasW ? -Math.abs(value) : Math.abs(value);
    }
  }

  if (lat !== null && lng !== null) {
    return validateAndReturn(lat, lng);
  }

  return null;
}

/**
 * Parse simple decimal format with various separators
 * Examples: "40.7128, -74.0060", "40.7128 -74.0060", "(40.7128, -74.0060)"
 */
function parseFromDecimal(input: string): Coordinate | null {
  // Remove brackets, parentheses
  let cleaned = input.replace(/[[\](){}]/g, '');

  // Normalize separators: replace tabs, semicolons, pipes with spaces
  cleaned = cleaned.replace(/[\t;|]/g, ' ');

  // Handle comma as separator
  let parts: string[];

  if (cleaned.includes(',')) {
    // Split by comma, but be careful about numbers like "1,234.56"
    // If we have exactly one comma and both sides look like numbers, use it
    parts = cleaned
      .split(',')
      .map((p) => p.trim())
      .filter((p) => p);
  } else {
    // Split by whitespace, handling negative numbers
    // Match floating point numbers (including negatives)
    const numberMatches = cleaned.match(/-?\d+\.?\d*/g);
    parts = numberMatches || [];
  }

  if (parts.length !== 2) {
    return null;
  }

  const lat = parseFloat(parts[0]);
  const lng = parseFloat(parts[1]);

  return validateAndReturn(lat, lng);
}

/**
 * Validate coordinates and return if valid
 */
function validateAndReturn(lat: number, lng: number): Coordinate | null {
  if (!isValidCoordinate(lat, lng)) {
    return null;
  }
  return { lat, lng };
}

/**
 * Wrap a longitude into the canonical -180..180 range.
 * Useful after great-circle math (e.g. turf.destination) that can return
 * values outside that range when a path crosses the antimeridian.
 */
export function normalizeLng(lng: number): number {
  return ((((lng + 180) % 360) + 360) % 360) - 180;
}

/**
 * Validate latitude and longitude values
 */
export function isValidCoordinate(lat: number, lng: number): boolean {
  return !isNaN(lat) && !isNaN(lng) && isFinite(lat) && isFinite(lng) && lat >= -90 && lat <= 90 && lng >= -180 && lng <= 180;
}

/**
 * Format coordinates for display
 */
export function formatCoordinate(lat: number, lng: number, precision = 4): string {
  return `${lat.toFixed(precision)}, ${lng.toFixed(precision)}`;
}

/**
 * Format a single coordinate value
 */
export function formatValue(value: number, precision = 6): string {
  return value.toFixed(precision);
}

/**
 * The text to store for a coordinate a UI has already resolved and shown.
 *
 * Keeps the user's own text when it means exactly the coordinate on screen (a
 * typed `40°42'46"N 74°0'22"W` survives as typed); otherwise falls back to the
 * canonical decimal form.
 *
 * The fallback is the point: a whole pasted message must never be stored
 * verbatim on the assumption that parsing it again lands where the preview
 * promised. `parseCoordinate` reads a single coordinate, so on a long blob it
 * scrapes digits out of prose and URLs — a round announcement whose header says
 * `36.974072, -121.999873` re-parses to `-66, -3` from the id in its Google
 * Sheets link. Commit what was shown, not the haystack it came from.
 */
export function coordinateInputText(coord: Coordinate, typed?: string): string {
  const text = typed?.trim();
  if (text) {
    const parsed = parseCoordinate(text);
    if (parsed && round6(parsed.lat) === round6(coord.lat) && round6(parsed.lng) === round6(coord.lng)) {
      return text;
    }
  }
  return formatCoordinate(coord.lat, coord.lng, 6);
}

/**
 * Convert degrees to radians
 */
function toRad(deg: number): number {
  return (deg * Math.PI) / 180;
}

/**
 * Calculate distance between two points using Haversine formula
 */
export function distance(point1: Coordinate, point2: Coordinate): number {
  const R = 6371; // Earth's radius in km
  const dLat = toRad(point2.lat - point1.lat);
  const dLng = toRad(point2.lng - point1.lng);

  const a = Math.sin(dLat / 2) * Math.sin(dLat / 2) + Math.cos(toRad(point1.lat)) * Math.cos(toRad(point2.lat)) * Math.sin(dLng / 2) * Math.sin(dLng / 2);

  const c = 2 * Math.atan2(Math.sqrt(a), Math.sqrt(1 - a));
  return R * c;
}

// formatDistance is now exported from @/stores/settings for configurable units/precision

/** Round a coordinate value to 6 decimals (~0.1 m) — the app-wide precision. */
export function round6(v: number): number {
  return Math.round(v * 1e6) / 1e6;
}

/**
 * A coordinate value for a URL: at most 6 decimals (~0.1 m, the app-wide
 * display precision), trailing zeros trimmed. Keeps links matching what's
 * shown on screen instead of leaking raw float tails.
 */
function urlValue(v: number): string {
  return String(round6(v));
}

/**
 * Generate a Google Maps URL for a coordinate
 */
export function googleMapsUrl(lat: number, lng: number): string {
  return `https://www.google.com/maps?q=${urlValue(lat)},${urlValue(lng)}`;
}

/**
 * Generate a Google Street View URL for a coordinate (official Maps URLs API,
 * no key needed). Opens the nearest panorama to the viewpoint.
 */
export function streetViewUrl(lat: number, lng: number): string {
  return `https://www.google.com/maps/@?api=1&map_action=pano&viewpoint=${urlValue(lat)},${urlValue(lng)}`;
}

/**
 * Google Earth (web) URL that flies to a coordinate. Opens top-down (nadir) and
 * north-up, zoomed out enough to survey the surroundings, so the host tilts and
 * rotates from a neutral starting point rather than a preset oblique.
 * Camera form: @lat,lng,<alt>a,<range>d,<y>y,<h>h,<tilt>t,<roll>r.
 */
export function googleEarthUrl(lat: number, lng: number): string {
  return `https://earth.google.com/web/@${urlValue(lat)},${urlValue(lng)},0a,2500d,35y,0h,0t,0r`;
}

/**
 * PeakFinder (web) URL for a coordinate. The optional azimuth points the
 * rendered horizon panorama the same way the Street View camera looks, so a
 * skyline in the photo can be matched against the named peaks.
 */
export function peakFinderUrl(lat: number, lng: number, azimuthDeg?: number): string {
  const base = `https://www.peakfinder.com/?lat=${urlValue(lat)}&lng=${urlValue(lng)}`;
  if (azimuthDeg == null) return base;
  return `${base}&azi=${((Math.round(azimuthDeg) % 360) + 360) % 360}`;
}
