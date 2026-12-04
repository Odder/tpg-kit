// Characterisation tests: they pin what the community CSV checks (sanitize-csv,
// build-canonical-csv, validate-csv) do today. The Worker re-runs the same checks on upload, so
// these are the texts a person publishing a CSV sees.
import { describe, expect, it } from 'vitest';
import { buildCanonicalCsv, CanonicalCsvError } from './build-canonical-csv';
import { sanitizeCell, sanitizeRow } from './sanitize-csv';
import { MAX_BYTES, MAX_ROWS, validateCommunityCsv } from './validate-csv';

const thrown = (input: string) => {
  try {
    buildCanonicalCsv(input);
  } catch (e) {
    return { cls: e instanceof CanonicalCsvError, name: (e as Error).name, message: (e as Error).message, line: (e as CanonicalCsvError).line };
  }
  return null;
};

describe('sanitizeCell', () => {
  it('marks a cell a spreadsheet would run as a formula', () => {
    expect(['=SUM(A1)', '@x', '\tx', '\rx', '-', '- 5', '+0x10'].map(sanitizeCell)).toEqual(["'=SUM(A1)", "'@x", "'\tx", "'\rx", "'-", "'- 5", "'+0x10"]);
  });

  it('leaves numbers, plain text and empty cells alone', () => {
    expect(['-12.5', '+1', ' -3 ', 'ok', ''].map(sanitizeCell)).toEqual(['-12.5', '+1', ' -3 ', 'ok', '']);
    expect(sanitizeRow(['-1', '=x', 'y'])).toEqual(['-1', "'=x", 'y']);
  });
});

describe('buildCanonicalCsv', () => {
  it('keeps a header, naming its first two columns lat and lng, and drops a BOM', () => {
    expect(buildCanonicalCsv('﻿name,lat,x\n1,2,3')).toEqual({ canonicalCsv: 'lat,lng,x\n1,2,3\n', rowCount: 1, hasHeader: true });
  });

  it('writes LF line endings, quotes only what needs it, and guards every cell', () => {
    expect(buildCanonicalCsv('lat,lng,name\r\n1,2,"a, b"\r\n-3,4,=cmd\n\n').canonicalCsv).toBe('lat,lng,name\n1,2,"a, b"\n-3,4,\'=cmd\n');
    expect(buildCanonicalCsv('lat,lng,"q""t"\n1,2,"multi\nline"').canonicalCsv).toBe('lat,lng,"q""t"\n1,2,"multi\nline"\n');
  });

  it('makes up a header when the first row is data, and pads short rows', () => {
    expect(buildCanonicalCsv('1,2\n3,4')).toEqual({ canonicalCsv: 'lat,lng\n1,2\n3,4\n', rowCount: 2, hasHeader: false });
    expect(buildCanonicalCsv('1,2,x\n3,4').canonicalCsv).toBe('lat,lng,col_3\n1,2,x\n3,4,\n');
  });

  it('says what is wrong, and on which line', () => {
    const e = (message: string, line?: number) => ({ cls: true, name: 'CanonicalCsvError', message, line });
    expect(thrown('')).toEqual(e('CSV is empty'));
    expect(thrown('lat\n1')).toEqual(e('First row must have at least 2 columns (lat, lng)', 1));
    expect(thrown('lat,lng\n1')).toEqual(e('Row 2 has fewer than 2 columns', 2));
    expect(thrown('lat,lng\nx,2')).toEqual(e('Row 2: lat (column 1) is not a number: "x"', 2));
    expect(thrown('lat,lng\n1,y')).toEqual(e('Row 2: lng (column 2) is not a number: "y"', 2));
    expect(thrown('lat,lng\n91,0')).toEqual(e('Row 2: lat 91 is outside [-90, 90]', 2));
    expect(thrown('lat,lng\n0,-181')).toEqual(e('Row 2: lng -181 is outside [-180, 180]', 2));
  });
});

describe('validateCommunityCsv', () => {
  it('gives the canonical CSV when it passes', () => {
    expect(validateCommunityCsv('lat,lng\n1,2')).toEqual({ ok: true, canonicalCsv: 'lat,lng\n1,2\n', rowCount: 1 });
  });

  it('turns every problem into an error to show', () => {
    expect(validateCommunityCsv('')).toEqual({ ok: false, errors: ['CSV is empty.'] });
    expect(validateCommunityCsv('   ')).toEqual({ ok: false, errors: ['CSV is empty.'] });
    expect(validateCommunityCsv('lat,lng')).toEqual({ ok: false, errors: ['CSV has no data rows.'] });
    expect(validateCommunityCsv('lat,lng\nx,2')).toEqual({ ok: false, errors: ['Row 2: lat (column 1) is not a number: "x"'] });
  });

  it('holds the row and size limits', () => {
    expect([MAX_ROWS, MAX_BYTES]).toEqual([20_000, 1_048_576]);
    const rows = MAX_ROWS + 1;
    const many = `lat,lng\n${Array.from({ length: rows }, () => '1,2').join('\n')}`;
    // the counts are written in the runtime's locale, as the page shows them
    expect(validateCommunityCsv(many)).toEqual({ ok: false, errors: [`CSV has ${rows.toLocaleString()} rows; the limit is ${MAX_ROWS.toLocaleString()}.`] });
    const wide = `lat,lng,pad\n${Array.from({ length: 1000 }, () => `1,2,${'x'.repeat(1100)}`).join('\n')}`;
    expect(validateCommunityCsv(wide)).toEqual({ ok: false, errors: ['Canonical CSV is 1079 KB; the limit is 1024 KB.'] });
  });
});
