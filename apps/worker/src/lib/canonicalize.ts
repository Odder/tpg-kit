// Server-side canonical CSV builder. Mirrors src/lib/community/build-canonical-csv.ts
// on the SPA side. Intentional duplication: the Worker is the trust boundary,
// so it must independently validate and re-emit the canonical form regardless
// of what the client sent.
//
// Output guarantees:
// - LF line endings (no CRLF, no CR)
// - No BOM
// - Column 0 is named "lat", column 1 is named "lng" in the header
// - Every cell sanitized against CSV injection
// - RFC 4180 quoting only when needed
// - Trailing newline

import { sanitizeCell } from './sanitize';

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
    if (!(row.length === 1 && row[0] === '')) {
      rows.push(row);
    }
    row = [];
  };

  for (let i = 0; i < text.length; i++) {
    const ch = text.charCodeAt(i);

    if (inQuote) {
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
      if (text.charCodeAt(i + 1) === 10) i++;
      continue;
    }

    cell += text[i];
    cellHasContent = true;
  }

  if (cellHasContent || row.length > 0) {
    flushRow();
  }

  return rows;
}

function looksNumeric(value: string): boolean {
  if (value.trim().length === 0) return false;
  const n = Number(value);
  return Number.isFinite(n);
}

function emitCell(value: string): string {
  if (/[",\n\r]/.test(value)) {
    return '"' + value.replace(/"/g, '""') + '"';
  }
  return value;
}

export function buildCanonicalCsv(input: string): BuildResult {
  const text = input.charCodeAt(0) === 0xfeff ? input.slice(1) : input;

  const rows = parseRows(text);
  if (rows.length === 0) {
    throw new CanonicalCsvError('CSV is empty');
  }

  const firstRow = rows[0];
  if (firstRow.length < 2) {
    throw new CanonicalCsvError('First row must have at least 2 columns (lat, lng)', 1);
  }
  const hasHeader = !looksNumeric(firstRow[0]);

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

    const padded = row.slice();
    while (padded.length < headerRow.length) padded.push('');

    dataRows.push(padded.map(sanitizeCell));
  }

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
