// The selection as a spreadsheet: one line per submission the query matches,
// whatever the query is (a player, a round, a few players across a season, an
// area, or everything). Pure: the page turns it into a file.
//
// Latitude/longitude come before the target's, so the CSV editor reads the
// submission as each line's position when the file is imported back.

import { compareLabel, type Table } from './table';
import type { Places } from './places';
import type { Selection } from './query';

export const CSV_HEADERS = [
  'Player',
  'Server',
  'Game',
  'Season',
  'Round',
  'Latitude',
  'Longitude',
  'Country',
  'Distance (km)',
  'Placing',
  'Target latitude',
  'Target longitude',
  'Host',
];

/** A position for every value of `labels`, in label order (numbers read as numbers). */
function orderOf(labels: string[]): Uint32Array {
  const idx = labels.map((_, i) => i).sort((a, b) => compareLabel(labels[a], labels[b]));
  const out = new Uint32Array(labels.length);
  idx.forEach((i, pos) => {
    out[i] = pos;
  });
  return out;
}

/**
 * The selection's submissions as CSV columns: game by game, season by season,
 * round by round (in their natural order), and within a round by placing, then
 * distance. A round only shows a distance and a target when it has exactly one
 * target on file; the country waits for the countries to be worked out.
 */
export function selectionCsv(t: Table, sel: Selection, places: Places | null): { headers: string[]; cols: string[][] } {
  // Sort keys worked out once per round and person, so the row sort compares numbers.
  const gameOrder = orderOf(t.games);
  const roundIds = t.rounds.map((_, r) => r);
  roundIds.sort((a, b) => {
    const A = t.rounds[a],
      B = t.rounds[b];
    return gameOrder[A.game] - gameOrder[B.game] || compareLabel(A.season, B.season) || compareLabel(A.round, B.round);
  });
  const roundOrder = new Uint32Array(t.rounds.length);
  roundIds.forEach((r, pos) => {
    roundOrder[r] = pos;
  });
  const personOrder = orderOf(t.persons.map((p) => p.name));
  const known = (x: number) => (Number.isNaN(x) ? Infinity : x);

  const rows = Array.from(sel.rows);
  rows.sort(
    (a, b) =>
      roundOrder[t.round[a]] - roundOrder[t.round[b]] ||
      known(t.placing[a]) - known(t.placing[b]) ||
      known(t.dist[a]) - known(t.dist[b]) ||
      personOrder[t.person[a]] - personOrder[t.person[b]],
  );

  const cols = CSV_HEADERS.map(() => new Array<string>(rows.length));
  rows.forEach((row, i) => {
    const R = t.rounds[t.round[row]];
    const country = places ? places.loc[t.loc[row]] : -1;
    const target = R.scored ? R.target : null;
    const values = [
      t.persons[t.person[row]].name,
      t.servers[t.server[row]] ?? '',
      t.games[R.game] ?? '',
      R.season,
      R.round,
      String(t.lat[row]),
      String(t.lng[row]),
      country >= 0 ? places!.names[country] : '',
      Number.isNaN(t.dist[row]) ? '' : t.dist[row].toFixed(3),
      Number.isNaN(t.placing[row]) ? '' : String(t.placing[row]),
      target ? String(target.lat) : '',
      target ? String(target.lng) : '',
      R.host,
    ];
    for (let c = 0; c < values.length; c++) cols[c][i] = values[c];
  });
  return { headers: CSV_HEADERS, cols };
}

/** A file name from the query's words: "Player A · TPG Gauntlet › S3" → "tpg-player-a-tpg-gauntlet-s3.csv". */
export function csvFileName(words: string): string {
  const slug = words
    .normalize('NFKD')
    .replace(/[̀-ͯ]/g, '')
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '')
    .slice(0, 80)
    .replace(/-+$/, '');
  return `tpg-${slug || 'submissions'}.csv`;
}
