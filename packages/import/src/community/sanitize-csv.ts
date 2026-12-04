// CSV-injection sanitization for community uploads.
//
// When a CSV file is opened in Excel/Sheets, cells starting with `=`, `+`, `-`,
// `@`, tab, or CR can be interpreted as formulas and execute arbitrary
// behavior — the OWASP "CSV injection" / "formula injection" class.
//
// The standard mitigation is to prefix dangerous cells with a single quote
// (`'`), which Excel treats as a literal-text marker.
//
// Critically, we must NOT mangle legitimate negative numbers (most lat values
// are negative half the time). The rule: if a cell starting with a dangerous
// character parses cleanly as a finite number, it's a number — leave it alone.
// Otherwise, prefix.

const DANGEROUS_PREFIXES = new Set(['=', '+', '-', '@', '\t', '\r']);

/**
 * Returns a sanitized version of `value` that is safe to write into a CSV
 * without risk of formula execution when the file is opened in a spreadsheet.
 */
export function sanitizeCell(value: string): string {
  if (value.length === 0) return value;
  const first = value.charAt(0);
  if (!DANGEROUS_PREFIXES.has(first)) return value;

  // Numbers are safe — Excel won't try to evaluate "-12.34" as a formula.
  // Number() returns NaN for non-numeric strings and respects whitespace,
  // so we trim before testing to be conservative.
  const trimmed = value.trim();
  if (trimmed.length > 0) {
    const num = Number(trimmed);
    if (Number.isFinite(num)) return value;
  }

  return "'" + value;
}

/** Sanitize every cell in a row. */
export function sanitizeRow(row: string[]): string[] {
  return row.map(sanitizeCell);
}
