/**
 * Structured-paste parsing for the Host → Submissions tool.
 *
 * Some rounds collect results in a spreadsheet instead of a Discord thread:
 * one column is the player, the others hold their coordinate — either a full
 * "lat, lng" pair in one cell, or latitude and longitude split across two.
 *
 * We don't know which column is which, so we infer it: detect the delimiter,
 * sniff a header row, classify each column (name / latitude / longitude / full
 * coordinate), and turn every row into a `ParsedThreadMessage` so it flows into
 * the exact same review → scoring → export pipeline as a Discord paste. The
 * inference is exposed (and overridable in the UI) because nobody's spreadsheet
 * is quite like anyone else's.
 */

import { parseCoordinate } from '@tpg-kit/geo';
import { messageFingerprint } from './discord-thread';
import { uid } from '@tpg-kit/base';
import type { Coordinate } from '@tpg-kit/base';
import type { ParsedThreadMessage, SubmissionEntry } from './thread-types';

export type ColumnRole = 'name' | 'lat' | 'lng' | 'coord' | 'ignore';
export type Delimiter = '\t' | ',' | ';' | '|';

export interface DelimitedTable {
  delimiter: Delimiter;
  /** Header cells if the first row looked like labels, else null. */
  headers: string[] | null;
  /** Data rows (header excluded), padded to a uniform column count. */
  rows: string[][];
  ncols: number;
}

export interface CsvSubmissionResult {
  messages: ParsedThreadMessage[];
  /** Rows that yielded a usable coordinate. */
  imported: number;
  /** Rows skipped because no coordinate could be read. */
  skipped: number;
}

// ─── Delimiter + row splitting ───────────────────────────────

const HEADER_NAME = /\b(name|user(name)?|player|team|handle|discord|who)\b/i;
const HEADER_LAT = /\b(lat(itude)?|y)\b/i;
const HEADER_LNG = /\b(lon(g(itude)?)?|lng|x)\b/i;
const HEADER_COORD = /\b(coord(inate)?s?|location|position|pos|latlng|latlong|point|gps)\b/i;
const PURE_NUMBER = /^[-+]?\d+(?:[.,]\d+)?$/;

/**
 * Pick the delimiter. A literal tab almost always means a spreadsheet paste, so
 * it wins whenever it appears consistently — even though a "lat, lng" cell puts
 * stray commas on every line. Otherwise score comma/semicolon/pipe by how
 * consistently they split the lines into the same number of columns.
 */
function detectDelimiter(lines: string[]): Delimiter | null {
  const nonEmpty = lines.filter((l) => l.trim());
  if (nonEmpty.length === 0) return null;

  const tabLines = nonEmpty.filter((l) => l.includes('\t')).length;
  if (tabLines >= Math.ceil(nonEmpty.length / 2)) return '\t';

  let best: Delimiter | null = null;
  let bestScore = 0;
  for (const d of [',', ';', '|'] as const) {
    const counts = nonEmpty.map((l) => l.split(d).length - 1).filter((c) => c > 0);
    if (counts.length === 0) continue;
    // Mode of the per-line column counts, and how many lines agree on it.
    const freq = new Map<number, number>();
    for (const c of counts) freq.set(c, (freq.get(c) ?? 0) + 1);
    let modeCols = 0;
    let modeLines = 0;
    for (const [cols, n] of freq) {
      if (n > modeLines || (n === modeLines && cols > modeCols)) {
        modeLines = n;
        modeCols = cols;
      }
    }
    const score = modeLines * modeCols;
    if (score > bestScore) {
      bestScore = score;
      best = d;
    }
  }
  return best;
}

/** Split one line on the delimiter, honoring "quoted, fields" (CSV-style). */
function splitRow(line: string, delim: Delimiter): string[] {
  const cells: string[] = [];
  let cur = '';
  let quoted = false;
  for (let i = 0; i < line.length; i++) {
    const ch = line[i];
    if (quoted) {
      if (ch === '"') {
        if (line[i + 1] === '"') {
          cur += '"';
          i++;
        } else quoted = false;
      } else cur += ch;
    } else if (ch === '"') {
      quoted = true;
    } else if (ch === delim) {
      cells.push(cur);
      cur = '';
    } else cur += ch;
  }
  cells.push(cur);
  return cells.map((c) => c.trim());
}

const isNumberCell = (s: string) => PURE_NUMBER.test(s.trim());

/** A real coordinate but not a bare number — a pair or a maps URL in one cell. */
function isCoordCell(s: string): boolean {
  const t = s.trim();
  if (!t || isNumberCell(t)) return false;
  return parseCoordinate(t) !== null;
}

/** Detect a header row by keyword hits, or by row 0 being labels over numeric data. */
function looksLikeHeader(first: string[], rest: string[][]): boolean {
  const keyworded = first.some((c) => HEADER_NAME.test(c) || HEADER_LAT.test(c) || HEADER_LNG.test(c) || HEADER_COORD.test(c));
  if (keyworded && !first.some(isCoordCell)) return true;

  // Row 0 is non-numeric where the column below is mostly numeric → it's a label row.
  if (rest.length === 0) return false;
  for (let c = 0; c < first.length; c++) {
    if (isNumberCell(first[c]) || isCoordCell(first[c])) continue;
    const below = rest.map((r) => r[c]).filter((v) => v && v.trim());
    if (below.length >= 2 && below.every((v) => isNumberCell(v) || isCoordCell(v))) return true;
  }
  return false;
}

export function parseDelimited(text: string): DelimitedTable | null {
  const lines = text
    .replace(/\r\n?/g, '\n')
    .split('\n')
    .filter((l) => l.trim());
  if (lines.length === 0) return null;

  const delimiter = detectDelimiter(lines);
  if (!delimiter) return null;

  const all = lines.map((l) => splitRow(l, delimiter));
  const ncols = Math.max(...all.map((r) => r.length));
  if (ncols < 2) return null;
  const padded = all.map((r) => {
    const c = r.slice();
    while (c.length < ncols) c.push('');
    return c;
  });

  const hasHeader = looksLikeHeader(padded[0], padded.slice(1));
  return {
    delimiter,
    headers: hasHeader ? padded[0] : null,
    rows: hasHeader ? padded.slice(1) : padded,
    ncols,
  };
}

// ─── Column role inference ───────────────────────────────────

interface ColStat {
  nonEmpty: number;
  numeric: number;
  coord: number;
  text: number;
  /** Max |value| among numeric cells — tells latitude (≤90) from longitude. */
  maxAbs: number;
}

function columnStats(rows: string[][], col: number): ColStat {
  const s: ColStat = { nonEmpty: 0, numeric: 0, coord: 0, text: 0, maxAbs: 0 };
  for (const row of rows) {
    const cell = (row[col] ?? '').trim();
    if (!cell) continue;
    s.nonEmpty++;
    if (isNumberCell(cell)) {
      s.numeric++;
      s.maxAbs = Math.max(s.maxAbs, Math.abs(parseFloat(cell.replace(',', '.'))));
    } else if (isCoordCell(cell)) {
      s.coord++;
    } else {
      s.text++;
    }
  }
  return s;
}

/**
 * Best guess at each column's role. Prefers a single full-coordinate column;
 * otherwise pairs a latitude column (values ≤90) with a longitude column. The
 * name column is the header-named or most-textual leftover.
 */
export function inferColumnRoles(table: DelimitedTable): ColumnRole[] {
  const { rows, headers, ncols } = table;
  const stats = Array.from({ length: ncols }, (_, c) => columnStats(rows, c));
  const roles: ColumnRole[] = Array(ncols).fill('ignore');
  const ratio = (c: number, k: 'numeric' | 'coord' | 'text') => (stats[c].nonEmpty === 0 ? 0 : stats[c][k] / stats[c].nonEmpty);
  const header = (c: number) => headers?.[c] ?? '';

  // 1. Full-coordinate column (a "lat, lng" pair or a maps URL in one cell).
  let coordCol = -1;
  let coordBest = 0.5;
  for (let c = 0; c < ncols; c++) {
    const r = ratio(c, 'coord');
    if (r >= coordBest) {
      coordBest = r;
      coordCol = c;
    }
  }

  const numericCols = () => Array.from({ length: ncols }, (_, c) => c).filter((c) => c !== coordCol && ratio(c, 'numeric') >= 0.6);

  let latCol = -1;
  let lngCol = -1;
  if (coordCol >= 0) {
    roles[coordCol] = 'coord';
  } else {
    // Trust explicit lat/lng headers even if a stray "n/a" dents the numeric ratio.
    if (headers) {
      latCol = headers.findIndex((h) => HEADER_LAT.test(h));
      lngCol = headers.findIndex((h, c) => c !== latCol && HEADER_LNG.test(h));
    }
    if (latCol < 0 || lngCol < 0) {
      const nums = numericCols();
      const rest = nums.filter((c) => c !== latCol && c !== lngCol);
      // Longitude is the only one that can exceed 90°; latitude stays within it.
      if (latCol < 0) latCol = rest.find((c) => stats[c].maxAbs <= 90) ?? rest[0] ?? -1;
      const left = rest.filter((c) => c !== latCol);
      if (lngCol < 0) lngCol = left.find((c) => stats[c].maxAbs > 90) ?? left[0] ?? -1;
    }
    if (latCol >= 0) roles[latCol] = 'lat';
    if (lngCol >= 0) roles[lngCol] = 'lng';
  }

  // 2. Name column: header match, else the most textual unassigned column.
  let nameCol = -1;
  for (let c = 0; c < ncols; c++) {
    if (roles[c] === 'ignore' && HEADER_NAME.test(header(c))) {
      nameCol = c;
      break;
    }
  }
  if (nameCol < 0) {
    let bestText = 0;
    for (let c = 0; c < ncols; c++) {
      if (roles[c] !== 'ignore') continue;
      const t = ratio(c, 'text');
      if (t > bestText) {
        bestText = t;
        nameCol = c;
      }
    }
  }
  if (nameCol >= 0) roles[nameCol] = 'name';

  return roles;
}

// ─── Building submissions ────────────────────────────────────

function rowCoord(row: string[], roles: ColumnRole[]): Coordinate | null {
  const coordIdx = roles.indexOf('coord');
  if (coordIdx >= 0) return parseCoordinate(row[coordIdx] ?? '');
  const latIdx = roles.indexOf('lat');
  const lngIdx = roles.indexOf('lng');
  if (latIdx >= 0 && lngIdx >= 0) {
    return parseCoordinate(`${(row[latIdx] ?? '').trim()}, ${(row[lngIdx] ?? '').trim()}`);
  }
  return null;
}

function coordText(row: string[], roles: ColumnRole[]): string {
  const coordIdx = roles.indexOf('coord');
  if (coordIdx >= 0) return (row[coordIdx] ?? '').trim();
  const latIdx = roles.indexOf('lat');
  const lngIdx = roles.indexOf('lng');
  return `${(row[latIdx] ?? '').trim()}, ${(row[lngIdx] ?? '').trim()}`;
}

/** Turn a parsed table + column plan into reviewable CSV submissions. */
export function buildCsvMessages(table: DelimitedTable, roles: ColumnRole[]): CsvSubmissionResult {
  const nameIdx = roles.indexOf('name');
  const messages: ParsedThreadMessage[] = [];
  let skipped = 0;

  table.rows.forEach((row, i) => {
    const coord = rowCoord(row, roles);
    if (!coord) {
      skipped++;
      return;
    }

    const name = (nameIdx >= 0 ? row[nameIdx] : '').trim() || `Player ${i + 1}`;
    const line = coordText(row, roles);
    const body = `${name} ${line}`.trim();
    const entry: SubmissionEntry = { playerId: '', player: name, coord, sourceLine: line, viaMention: false };

    messages.push({
      username: name,
      timestamp: '',
      body,
      imageUrls: [],
      hasImageIndicator: false,
      source: 'csv',
      id: uid(),
      fingerprint: messageFingerprint(name, body),
      entries: [entry],
      excluded: false,
      reviewed: false,
    });
  });

  return { messages, imported: messages.length, skipped };
}

/** One-shot: raw paste → submissions, with the inferred plan applied. */
export function csvToMessages(text: string): (CsvSubmissionResult & { table: DelimitedTable; roles: ColumnRole[] }) | null {
  const table = parseDelimited(text);
  if (!table) return null;
  const roles = inferColumnRoles(table);
  return { ...buildCsvMessages(table, roles), table, roles };
}
