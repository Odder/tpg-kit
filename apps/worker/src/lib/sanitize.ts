// CSV-injection sanitization. Mirrors src/lib/community/sanitize-csv.ts on the
// SPA side. Kept duplicated rather than imported because the Worker has its
// own bundling/runtime and shared code adds friction for marginal benefit.
//
// See the SPA file for the full reasoning. Short version: cells starting
// with `=`, `+`, `-`, `@`, tab or CR can be interpreted as formulas when the
// CSV is opened in Excel/Sheets. We prefix dangerous cells with a single
// quote unless they parse cleanly as a finite number (so legitimate negative
// coordinates aren't mangled).

const DANGEROUS_PREFIXES = new Set(['=', '+', '-', '@', '\t', '\r']);

export function sanitizeCell(value: string): string {
  if (value.length === 0) return value;
  const first = value.charAt(0);
  if (!DANGEROUS_PREFIXES.has(first)) return value;

  const trimmed = value.trim();
  if (trimmed.length > 0) {
    const num = Number(trimmed);
    if (Number.isFinite(num)) return value;
  }

  return "'" + value;
}
