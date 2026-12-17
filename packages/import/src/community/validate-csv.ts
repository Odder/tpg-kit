// End-to-end validation pipeline for community CSV uploads.
//
// Wraps build-canonical-csv with the additional limits we enforce on the
// client (and re-enforce on the Worker as the trust boundary). Returns a
// flat result so the UI can either start uploading or surface a clear list
// of errors.

import { buildCanonicalCsv, CanonicalCsvError } from './build-canonical-csv';
import type { ValidationResult } from './types';

export const MAX_ROWS = 20_000;
export const MAX_BYTES = 1_048_576; // 1 MiB

/**
 * Run all client-side validation against a raw CSV string. Always returns
 * (does not throw); failed validation comes back as `{ ok: false, errors }`.
 */
export function validateCommunityCsv(input: string): ValidationResult {
  const errors: string[] = [];

  if (input.trim().length === 0) {
    return { ok: false, errors: ['CSV is empty.'] };
  }

  let canonical: { canonicalCsv: string; rowCount: number };
  try {
    const result = buildCanonicalCsv(input);
    canonical = result;
  } catch (e) {
    if (e instanceof CanonicalCsvError) {
      return { ok: false, errors: [e.message] };
    }
    return {
      ok: false,
      errors: [e instanceof Error ? e.message : 'Failed to parse CSV.'],
    };
  }

  if (canonical.rowCount === 0) {
    errors.push('CSV has no data rows.');
  }
  if (canonical.rowCount > MAX_ROWS) {
    errors.push(`CSV has ${canonical.rowCount.toLocaleString('en-US')} rows; the limit is ${MAX_ROWS.toLocaleString('en-US')}.`);
  }

  // Measure the canonical bytes (UTF-8) — this is what we'll actually upload.
  const bytes = new Blob([canonical.canonicalCsv]).size;
  if (bytes > MAX_BYTES) {
    errors.push(`Canonical CSV is ${(bytes / 1024).toFixed(0)} KB; the limit is ${(MAX_BYTES / 1024).toFixed(0)} KB.`);
  }

  if (errors.length > 0) {
    return { ok: false, errors };
  }

  return {
    ok: true,
    canonicalCsv: canonical.canonicalCsv,
    rowCount: canonical.rowCount,
  };
}
