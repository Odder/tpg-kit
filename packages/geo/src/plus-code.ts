/**
 * Open Location Code (plus code) — ports of Google's reference `encode` and
 * `decode` (https://github.com/google/open-location-code). Encoding feeds the
 * round-announcement {pluscode} tokens; decoding lets the coordinate parser read
 * full codes.
 *
 * Google's code, ported to TypeScript and changed. Its notice:
 *
 * Copyright 2014 Google Inc. All rights reserved.
 *
 * Licensed under the Apache License, Version 2.0 (the 'License');
 * you may not use this file except in compliance with the License.
 * You may obtain a copy of the License at
 *
 * http://www.apache.org/licenses/LICENSE-2.0
 *
 * Unless required by applicable law or agreed to in writing, software
 * distributed under the License is distributed on an 'AS IS' BASIS,
 * WITHOUT WARRANTIES OR CONDITIONS OF ANY KIND, either express or implied.
 * See the License for the specific language governing permissions and
 * limitations under the License.
 *
 * (This package has a copy: LICENSE-APACHE-2.0.txt.)
 *
 * Only full codes can be decoded on their own. A short code (`9G8F+6X Zürich`)
 * drops its first digits and needs a reference point to recover them, so it is
 * deliberately not read: guessing that point would invent a location.
 */

const CODE_ALPHABET = '23456789CFGHJMPQRVWX';
const ENCODING_BASE = CODE_ALPHABET.length; // 20
const SEPARATOR = '+';
const SEPARATOR_POSITION = 8;
const LATITUDE_MAX = 90;
const LONGITUDE_MAX = 180;
const MAX_DIGIT_COUNT = 15;
const PAIR_CODE_LENGTH = 10;
const GRID_CODE_LENGTH = MAX_DIGIT_COUNT - PAIR_CODE_LENGTH; // 5
const GRID_COLUMNS = 4;
const GRID_ROWS = 5;
const LAT_INTEGER_MULTIPLIER = 8000 * 3125;
const LNG_INTEGER_MULTIPLIER = 8000 * 1024;

const clipLatitude = (lat: number) => Math.min(90, Math.max(-90, lat));
function normalizeLongitude(lng: number): number {
  while (lng < -180) lng += 360;
  while (lng >= 180) lng -= 360;
  return lng;
}
function computeLatitudePrecision(codeLength: number): number {
  if (codeLength <= 10) return Math.pow(20, Math.floor(codeLength / -2 + 2));
  return Math.pow(20, -3) / Math.pow(GRID_ROWS, codeLength - 10);
}

/** Encode a coordinate to an Open Location Code (default 11 digits ≈ 3 m). */
export function plusCode(latitude: number, longitude: number, codeLength = 11): string {
  const length = Math.min(MAX_DIGIT_COUNT, Math.max(2, codeLength));
  let lat = clipLatitude(latitude);
  const lng = normalizeLongitude(longitude);
  if (lat === 90) lat = lat - 0.9 * computeLatitudePrecision(length);

  let latVal = Math.floor(Math.round((lat + LATITUDE_MAX) * LAT_INTEGER_MULTIPLIER * 1e6) / 1e6);
  let lngVal = Math.floor(Math.round((lng + LONGITUDE_MAX) * LNG_INTEGER_MULTIPLIER * 1e6) / 1e6);

  let code = '';
  if (length > PAIR_CODE_LENGTH) {
    for (let i = 0; i < GRID_CODE_LENGTH; i++) {
      const latDigit = latVal % GRID_ROWS;
      const lngDigit = lngVal % GRID_COLUMNS;
      code = CODE_ALPHABET.charAt(latDigit * GRID_COLUMNS + lngDigit) + code;
      latVal = Math.floor(latVal / GRID_ROWS);
      lngVal = Math.floor(lngVal / GRID_COLUMNS);
    }
  } else {
    latVal = Math.floor(latVal / Math.pow(GRID_ROWS, GRID_CODE_LENGTH));
    lngVal = Math.floor(lngVal / Math.pow(GRID_COLUMNS, GRID_CODE_LENGTH));
  }
  for (let i = 0; i < PAIR_CODE_LENGTH / 2; i++) {
    code = CODE_ALPHABET.charAt(lngVal % ENCODING_BASE) + code;
    code = CODE_ALPHABET.charAt(latVal % ENCODING_BASE) + code;
    latVal = Math.floor(latVal / ENCODING_BASE);
    lngVal = Math.floor(lngVal / ENCODING_BASE);
  }
  code = code.substring(0, SEPARATOR_POSITION) + SEPARATOR + code.substring(SEPARATOR_POSITION);
  if (length >= SEPARATOR_POSITION) return code.substring(0, length + 1);
  // Short ("area") codes pad with '0' up to the separator.
  return code.substring(0, length) + '0'.repeat(SEPARATOR_POSITION - length) + SEPARATOR;
}

/**
 * A full code in running text: 8 digits, `+`, at least 2 more. Padded area codes
 * (`7FG49Q00+`) don't match, since a 5 km cell isn't a location anyone submits.
 */
export const FULL_PLUS_CODE = /(?<![0-9A-Za-z+])[23456789CFGHJMPQRVWX]{8}\+[23456789CFGHJMPQRVWX]{2,}(?![0-9A-Za-z+])/gi;

/**
 * The centre of a full code's cell, or null if it isn't a valid full code.
 * Counts in whole cells, as the reference does, so no float error builds up.
 */
export function decodePlusCode(code: string): { lat: number; lng: number } | null {
  const upper = code.trim().toUpperCase();
  if (upper.indexOf(SEPARATOR) !== SEPARATOR_POSITION) return null;
  const digits = upper.replace(SEPARATOR, '');
  if (digits.length < PAIR_CODE_LENGTH) return null;

  const values = [...digits].map((d) => CODE_ALPHABET.indexOf(d));
  if (values.includes(-1)) return null;
  // The first pair spans 20° cells: anything past these is beyond the poles or the antimeridian.
  if (values[0] >= LATITUDE_MAX / 10 || values[1] >= LONGITUDE_MAX / 10) return null;

  let latCells = 0;
  let lngCells = 0;
  let latCellsPerDegree = 8000; // 20³, after the five pairs below
  let lngCellsPerDegree = 8000;
  for (let i = 0; i < PAIR_CODE_LENGTH; i += 2) {
    latCells = latCells * ENCODING_BASE + values[i];
    lngCells = lngCells * ENCODING_BASE + values[i + 1];
  }
  for (const value of values.slice(PAIR_CODE_LENGTH, MAX_DIGIT_COUNT)) {
    latCells = latCells * GRID_ROWS + Math.floor(value / GRID_COLUMNS);
    lngCells = lngCells * GRID_COLUMNS + (value % GRID_COLUMNS);
    latCellsPerDegree *= GRID_ROWS;
    lngCellsPerDegree *= GRID_COLUMNS;
  }
  return {
    lat: (latCells + 0.5 - LATITUDE_MAX * latCellsPerDegree) / latCellsPerDegree,
    lng: (lngCells + 0.5 - LONGITUDE_MAX * lngCellsPerDegree) / lngCellsPerDegree,
  };
}

/** A clickable plus.codes URL for a coordinate. */
export function plusCodeUrl(latitude: number, longitude: number, codeLength = 11): string {
  return `https://plus.codes/${plusCode(latitude, longitude, codeLength)}`;
}
