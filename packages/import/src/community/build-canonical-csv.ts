// Canonical CSV builder for community uploads.
//
// Community CSVs have a strict shape:
// - Column 0 = lat (required, validated -90..90)
// - Column 1 = lng (required, validated -180..180)
// - Columns 2+ are user-defined and preserved verbatim
//
// This module parses an arbitrary user-supplied CSV string with a small,
// dependency-free RFC 4180 reader, validates the lat/lng columns, sanitizes
// every cell against CSV-injection, and re-emits the canonical form:
// LF line endings, no BOM, RFC 4180 quoted only when necessary, header
// row preserved if present (auto-synthesized as `lat,lng,col_3,col_4,…`
// otherwise).
//
// We deliberately do NOT use ../csv-parser.ts because it auto-detects
// column order — handy for the freeform Editor, dangerous for community
// uploads where we need to enforce the lat/lng-in-cols-0-and-1 contract.

import { sanitizeCell } from './sanitize-csv';

export interface BuildResult {
  canonicalCsv: string;
  rowCount: number;
  hasHeader: boolean;
}

export class CanonicalCsvError extends Error {
  constructor(
    message: string,
    public readonly line?: number,
  ) {
    super(message);
    this.name = 'CanonicalCsvError';
  }
}

/** Minimal RFC 4180 row parser. Returns one string[] per non-empty row. */
function parseRows(text: string): string[][] {
  const rows: string[][] = [];
  let row: string[] = [];
  let cell = '';
  let inQuote = false;
  let cellHasContent = false;

  const flushCell = () => {
    row.push(cell);
    cell = '';
    cellHasContent = false;
  };
  const flushRow = () => {
    flushCell();
    // Skip rows that are entirely empty (a single empty cell from a blank line).
    if (!(row.length === 1 && row[0] === '')) {
      rows.push(row);
    }
    row = [];
  };

  for (let i = 0; i < text.length; i++) {
    const ch = text.charCodeAt(i);

    if (inQuote) {
      // Inside a quoted cell. `""` becomes a literal `"`, a lone `"` ends the cell.
      if (ch === 34 /* " */) {
        if (text.charCodeAt(i + 1) === 34) {
          cell += '"';
          i++;
          continue;
        }
        inQuote = false;
        continue;
      }
      cell += text[i];
      continue;
    }

    if (ch === 34 /* " */ && !cellHasContent) {
      inQuote = true;
      cellHasContent = true;
      continue;
    }
    if (ch === 44 /* , */) {
      flushCell();
      continue;
    }
    if (ch === 10 /* \n */) {
      flushRow();
      continue;
    }
    if (ch === 13 /* \r */) {
      flushRow();
      // Swallow the LF half of a CRLF.
      if (text.charCodeAt(i + 1) === 10) i++;
      continue;
    }

    cell += text[i];
    cellHasContent = true;
  }

  // Flush any trailing partial row (file didn't end with a newline).
  if (cellHasContent || row.length > 0) {
    flushRow();
  }

  return rows;
}

/** True if `value` is a finite number when parsed loosely. */
function looksNumeric(value: string): boolean {
  if (value.trim().length === 0) return false;
  const n = Number(value);
  return Number.isFinite(n);
}

/** Quote a cell only if it contains a comma, quote, or newline. */
function emitCell(value: string): string {
  if (/[",\n\r]/.test(value)) {
    return '"' + value.replace(/"/g, '""') + '"';
  }
  return value;
}

/**
 * Parse and canonicalize a user-supplied CSV string.
 *
 * Throws CanonicalCsvError on any structural problem (no rows, missing
 * columns, lat/lng out of range, etc.).
 */
export function buildCanonicalCsv(input: string): BuildResult {
  // Strip BOM if present.
  const text = input.charCodeAt(0) === 0xfeff ? input.slice(1) : input;

  const rows = parseRows(text);
  if (rows.length === 0) {
    throw new CanonicalCsvError('CSV is empty');
  }

  // Header detection: if row 0 col 0 doesn't parse as a number, treat row 0
  // as a header. This is intentionally simple — community uploaders are
  // expected to use a clean shape.
  const firstRow = rows[0];
  if (firstRow.length < 2) {
    throw new CanonicalCsvError('First row must have at least 2 columns (lat, lng)', 1);
  }
  const hasHeader = !looksNumeric(firstRow[0]);

  // Build the output header. If the user provided one, sanitize and reuse it
  // (renaming col 0 → "lat" and col 1 → "lng" so downstream consumers can
  // rely on those names regardless of how the user labeled them). Otherwise
  // synthesize.
  let headerRow: string[];
  let dataStart: number;
  if (hasHeader) {
    headerRow = firstRow.map(sanitizeCell);
    headerRow[0] = 'lat';
    headerRow[1] = 'lng';
    dataStart = 1;
  } else {
    const width = firstRow.length;
    headerRow = new Array(width);
    headerRow[0] = 'lat';
    headerRow[1] = 'lng';
    for (let i = 2; i < width; i++) headerRow[i] = `col_${i + 1}`;
    dataStart = 0;
  }

  // Validate + sanitize each data row.
  const dataRows: string[][] = [];
  for (let i = dataStart; i < rows.length; i++) {
    const row = rows[i];
    if (row.length < 2) {
      throw new CanonicalCsvError(`Row ${i + 1} has fewer than 2 columns`, i + 1);
    }

    const lat = Number(row[0]);
    const lng = Number(row[1]);

    if (!Number.isFinite(lat)) {
      throw new CanonicalCsvError(`Row ${i + 1}: lat (column 1) is not a number: "${row[0]}"`, i + 1);
    }
    if (!Number.isFinite(lng)) {
      throw new CanonicalCsvError(`Row ${i + 1}: lng (column 2) is not a number: "${row[1]}"`, i + 1);
    }
    if (lat < -90 || lat > 90) {
      throw new CanonicalCsvError(`Row ${i + 1}: lat ${lat} is outside [-90, 90]`, i + 1);
    }
    if (lng < -180 || lng > 180) {
      throw new CanonicalCsvError(`Row ${i + 1}: lng ${lng} is outside [-180, 180]`, i + 1);
    }

    // Pad short rows with empty cells so columns line up with the header.
    const padded = row.slice();
    while (padded.length < headerRow.length) padded.push('');

    dataRows.push(padded.map(sanitizeCell));
  }

  // Emit. LF line endings, trailing newline.
  const lines: string[] = [headerRow.map(emitCell).join(',')];
  for (const r of dataRows) {
    lines.push(r.map(emitCell).join(','));
  }

  return {
    canonicalCsv: lines.join('\n') + '\n',
    rowCount: dataRows.length,
    hasHeader,
  };
}
