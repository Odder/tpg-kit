// ─── CSV plumbing ───

function parseCsv(text: string): string[][] {
  const rows: string[][] = [];
  let row: string[] = [];
  let field = '';
  let q = false;
  for (let i = 0; i < text.length; i++) {
    const c = text[i];
    if (q) {
      if (c === '"') {
        if (text[i + 1] === '"') {
          field += '"';
          i++;
        } else q = false;
      } else field += c;
    } else if (c === '"') q = true;
    else if (c === ',') {
      row.push(field);
      field = '';
    } else if (c === '\n') {
      row.push(field);
      rows.push(row);
      row = [];
      field = '';
    } else if (c !== '\r') field += c;
  }
  if (field.length || row.length) {
    row.push(field);
    rows.push(row);
  }
  return rows;
}

/** Parse a sheet number cell ("192,007.47") → number, or null if blank. */
function parseNum(s: string | undefined): number | null {
  const t = String(s ?? '')
    .replace(/,/g, '')
    .trim();
  if (t === '') return null;
  const n = Number(t);
  return Number.isFinite(n) ? n : null;
}

/** A header that's just a round number, possibly tagged with a 🌊 water emoji. */
function roundNumberOf(header: string): number | null {
  const ascii = header.replace(/[^\x00-\x7F]/g, '').trim(); // strip emoji
  return /^\d+$/.test(ascii) ? Number(ascii) : null;
}
// ─── Parsing a leaderboard tab ───

export interface SheetRow {
  place: number | null;
  name: string;
  total: number;
  /** round number → points that round. */
  perRound: Map<number, number>;
}

export interface ParsedSheet {
  rounds: number[];
  rows: SheetRow[];
}

/** Parse a "Points Leaderboard" tab. Columns are found by header, not index. */
export function parseLeaderboardCsv(text: string): ParsedSheet {
  const grid = parseCsv(text);
  const headerIdx = grid.findIndex((r) => (r[0] ?? '').trim().toLowerCase() === 'place');
  if (headerIdx === -1) return { rounds: [], rows: [] };
  const header = grid[headerIdx];

  const playerCol = header.findIndex((h) => h.toLowerCase().includes('player'));
  const totalCol = header.findIndex((h) => h.toLowerCase().includes('total points'));
  const roundCols: { round: number; col: number }[] = [];
  header.forEach((h, col) => {
    const rn = roundNumberOf(h);
    if (rn !== null) roundCols.push({ round: rn, col });
  });

  const rows: SheetRow[] = [];
  for (let i = headerIdx + 1; i < grid.length; i++) {
    const r = grid[i];
    const name = (r[playerCol] ?? '').trim();
    const total = parseNum(r[totalCol]);
    if (!name || total === null) continue; // footer / blank
    const perRound = new Map<number, number>();
    for (const { round, col } of roundCols) {
      const v = parseNum(r[col]);
      if (v !== null) perRound.set(round, v);
    }
    rows.push({ place: parseNum(r[0]), name, total, perRound });
  }

  return { rounds: roundCols.map((c) => c.round).sort((a, b) => a - b), rows };
}
