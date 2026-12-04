// Display wording for "score as" rulings (see `ScoreAs` in types/host.ts) —
// shared by the host tool and the public board so a ruling reads the same
// everywhere it shows.

/** Just the display bits of a ruled row — host rows and snapshot rows both fit. */
interface RuledRow {
  scoredAt?: unknown;
  scoreAs?: { note?: string };
}

function joinNames(names: string[]): string {
  if (names.length <= 1) return names[0] ?? '';
  return `${names.slice(0, -1).join(', ')} & ${names[names.length - 1]}`;
}

/**
 * Map context-menu lines for a ruled row (empty for ordinary rows): "Scored
 * as — tie with Bob" / "a host-set spot", plus the note. Keys render as the
 * menu's labels.
 */
export function scoreAsMenuMetadata(row: RuledRow, tiedNames: string[] = []): Record<string, string> {
  if (!row.scoreAs) return {};
  return {
    'scored as': tiedNames.length > 0 ? `tie with ${joinNames(tiedNames)}` : row.scoredAt ? 'a host-set spot' : 'host ruling',
    ...(row.scoreAs.note ? { note: row.scoreAs.note } : {}),
  };
}

/**
 * One line explaining a row's ruling, for tooltips and menus. `tiedNames` are
 * the display names of the competitors it was linked into a tie with.
 */
export function describeScoreAs(row: RuledRow, tiedNames: string[] = []): string {
  const parts: string[] = [];
  if (tiedNames.length > 0) parts.push(`Tied with ${joinNames(tiedNames)} by host ruling — scored from the same spot`);
  else if (row.scoredAt) parts.push('Scored from a host-set spot, not where it was submitted');
  else parts.push('Host ruling on how this was scored');
  if (row.scoreAs?.note) parts.push(`“${row.scoreAs.note}”`);
  return parts.join(' · ');
}
