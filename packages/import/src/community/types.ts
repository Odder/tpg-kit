// What validate-csv returns. The Worker's wire types are in @tpg-kit/client.

/** Outcome of validate-csv: either ready-to-upload or a list of human-readable errors. */
export type ValidationResult = { ok: true; canonicalCsv: string; rowCount: number } | { ok: false; errors: string[] };
