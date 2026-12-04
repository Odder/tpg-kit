/**
 * Sheet-linked datasets — for people whose points live in a Google Sheet.
 *
 * Like a tracker link (player-link.ts), the sheet is a source the dataset
 * FOLLOWS, not a copy it mirrors: rows that came from the sheet carry their
 * key in a plain `sheet` column, your own rows don't, and a refresh reconciles
 * the two without ever undoing your work:
 *  - a new sheet row is added;
 *  - a sheet row follows the sheet's edits in every cell you haven't changed
 *    here — a cell you changed keeps your value;
 *  - a sheet row the sheet dropped goes too, unless you edited it (then it
 *    stays, as yours);
 *  - a sheet row you deleted here is never added back;
 *  - your own rows are never touched.
 * Sheet rows without a readable location are ignored — a stray note in an
 * empty row isn't a picture.
 *
 * "Changed here" is measured against what the sheet said last time (the
 * link's `base`), cell by cell. A row's key is its spot (lat/lng to 5 dp,
 * ~1 m), so reordering or re-sorting the sheet never shuffles anything.
 *
 * Everything runs in the browser. Google's CSV export answers cross-origin
 * requests, so nothing here touches our servers — the sheet just has to be
 * shared as "Anyone with the link can view".
 */
import { sheetCsvUrl } from '@tpg-kit/tracker';
import type { FetchLike, FetchResponseLike } from './fetch';
import { derivePositions, parseImport } from './import';
import type { ParsedImport, Roles, SheetSource } from './types';
import { addColumn, appendRows, deleteRows, popColumn, restoreRows, setCells, type CellChange, type Working } from './working';

/** The column that marks a row as coming from the sheet (its spot key). */
export const SHEET_KEY_HEADER = 'sheet';

/** Does this look like a Google Sheets link at all? */
export function isSheetUrl(url: string): boolean {
  return /docs\.google\.com\/spreadsheets\/d\/[a-zA-Z0-9_-]+/.test(url);
}

export const SHARE_HINT = 'In Google Sheets: Share → General access → Anyone with the link → Viewer.';

/** Read a sheet tab as CSV text (plus its title when Google says it), with errors a person can act on. */
export async function fetchSheet(url: string, fetch: FetchLike): Promise<{ text: string; title: string | null }> {
  if (!isSheetUrl(url)) throw new Error("That doesn't look like a Google Sheets link.");
  let res: FetchResponseLike;
  try {
    res = await fetch(sheetCsvUrl(url), { credentials: 'omit', cache: 'no-store' });
  } catch {
    // A sheet that isn't shared redirects to Google's sign-in page, which the
    // browser refuses to hand over — so it surfaces as a network error.
    throw new Error(`I couldn't open that sheet — it's probably not shared yet. ${SHARE_HINT}`);
  }
  if (res.status === 404) throw new Error('There is no sheet at that link — check it was copied whole.');
  // Google's 400 here means the link names a tab (#gid=…) the sheet no longer has.
  if (res.status === 400) {
    throw new Error("That link points at a tab the sheet doesn't have anymore — open the tab you want and copy the link from the address bar.");
  }
  if (!res.ok) throw new Error(`Google answered ${res.status} — try again in a moment.`);
  const type = res.headers.get('content-type') ?? '';
  if (type.includes('text/html')) throw new Error(`That sheet isn't shared publicly yet. ${SHARE_HINT}`);
  return { text: await res.text(), title: sheetTitleFrom(res.headers.get('content-disposition')) };
}

/**
 * The sheet's own title, from the export's Content-Disposition ("Title -
 * Tab.csv"; the UTF-8 form keeps the spaces the plain one drops). The tab adds
 * nothing when it's a default name ("Sheet1", or "Ark1" / "Tabelle1" in other
 * languages) or just repeats the title, so then it goes; a named tab stays.
 */
export function sheetTitleFrom(disposition: string | null): string | null {
  if (!disposition) return null;
  let raw = disposition.match(/filename\*=UTF-8''([^;]+)/i)?.[1];
  if (raw) {
    try {
      raw = decodeURIComponent(raw);
    } catch {}
  } else raw = disposition.match(/filename="([^"]+)"/i)?.[1];
  if (!raw) return null;
  const full = raw.replace(/\.csv$/i, '').trim();
  const [, title, tab] = full.match(/^(.*) - ([^-]+)$/) ?? [];
  if (title && (tab === title || /^\p{L}+\d+$/u.test(tab))) return title.trim() || null;
  return full || null;
}

/**
 * Carry column roles across a refresh by header NAME: a role whose column
 * still exists keeps pointing at it wherever it moved. A role whose column is
 * gone falls back to what the importer detected in the new table — so a
 * renamed latitude column still lands somewhere sensible.
 */
export function carryRoles(oldHeaders: string[], oldRoles: Roles, next: ParsedImport): Roles {
  const find = (c: number | null): number | null | undefined => {
    if (c === null) return null; // the user chose "none" — keep it that way
    const name = oldHeaders[c]?.trim().toLowerCase();
    if (!name) return undefined;
    const i = next.headers.findIndex((h) => h.trim().toLowerCase() === name);
    return i === -1 ? undefined : i;
  };
  const out = { ...next.roles };
  for (const key of ['lat', 'lng', 'coord', 'name'] as const) {
    const carried = find(oldRoles[key]);
    if (carried !== undefined) out[key] = carried;
  }
  // A position is EITHER lat+lng OR coord — never both, never half a pair.
  const pair = out.lat !== null && out.lng !== null;
  if (out.coord !== null && pair) {
    if (oldRoles.coord !== null) out.lat = out.lng = null;
    else out.coord = null;
  } else if (out.coord === null && !pair) {
    // The carry left no whole position: trust the importer's read of the new table.
    out.lat = next.roles.lat;
    out.lng = next.roles.lng;
    out.coord = next.roles.coord;
  }
  return out;
}

/**
 * Parse a fresh read and line it up with the dataset. A sheet with a header
 * row matches by column name. One without matches by POSITION: its columns
 * only have names the importer made up (and may have swapped when it settled
 * which column is latitude), so they take the dataset's names and roles.
 */
export function prepareRefresh(text: string, oldHeaders: string[], oldRoles: Roles): ParsedImport {
  const parsed = parseImport(text, 'sheet.csv');
  if (parsed.report.hasHeader || oldHeaders.length === 0) {
    return { ...parsed, roles: carryRoles(oldHeaders, oldRoles, parsed) };
  }
  const headers = parsed.headers.map((h, j) => oldHeaders[j] ?? h);
  const inRange = (c: number | null) => (c !== null && c < headers.length ? c : null);
  const roles: Roles = { lat: inRange(oldRoles.lat), lng: inRange(oldRoles.lng), coord: inRange(oldRoles.coord), name: inRange(oldRoles.name) };
  return { ...parsed, headers, roles };
}

/** A link with nothing read yet — what a fresh sheet import starts from. */
export function newSheetSource(url: string): SheetSource {
  return { url, readAt: 0, hidden: [], base: { headers: [], rows: {} } };
}

/** Older links (and hand-made ones) may lack the merge state. */
function ensureState(sheet: SheetSource): void {
  sheet.hidden ??= [];
  sheet.base ??= { headers: [], rows: {} };
}

const spotKey = (lat: number, lng: number) => `${lat.toFixed(5)},${lng.toFixed(5)}`;

interface SheetRow {
  key: string;
  /** The row's cells, in the read's column order. */
  cells: string[];
}

/**
 * The read's rows that are pictures: those with a location, keyed by spot.
 * Two rows on the same spot stay two rows (#2, #3… in sheet order).
 */
export function sheetRows(parsed: ParsedImport): SheetRow[] {
  const { lat, lng } = derivePositions(parsed.cols, parsed.roles);
  const n = parsed.cols[0]?.length ?? 0;
  const seen = new Map<string, number>();
  const out: SheetRow[] = [];
  for (let r = 0; r < n; r++) {
    if (lat[r] !== lat[r]) continue; // no location: not a picture
    const spot = spotKey(lat[r], lng[r]);
    const k = (seen.get(spot) ?? 0) + 1;
    seen.set(spot, k);
    out.push({ key: k === 1 ? spot : `${spot}#${k}`, cells: parsed.cols.map((col) => col[r] ?? '') });
  }
  return out;
}

export interface SheetMergeOutcome {
  /** Sheet rows added as new rows. */
  added: number;
  /** Rows that took at least one cell from the sheet. */
  updated: number;
  /** Untouched rows removed because the sheet dropped them. */
  removed: number;
  /** Rows the sheet dropped that you'd edited — kept, now yours. */
  released: number;
  /** Your rows a new sheet row landed on — now marked as from the sheet. */
  adopted: number;
  /** Anything in the table changed (a pure re-read of the same sheet is false). */
  changed: boolean;
  /** Puts the table and the link back exactly as they were. Redraw the map afterwards. */
  undo: () => void;
}

const norm = (h: string) => h.trim().toLowerCase();

/**
 * Reconcile the dataset with a fresh read of its sheet (see the header for the
 * rules). Updates `sheet.base` and `readAt`; the undo restores them too.
 */
export function mergeSheet(w: Working, parsed: ParsedImport, sheet: SheetSource): SheetMergeOutcome {
  ensureState(sheet);
  const headerCount = w.ds.headers.length;
  const rolesBefore: Roles = { ...w.ds.roles };
  const baseBefore = sheet.base;
  const readBefore = sheet.readAt;
  const rows = sheetRows(parsed);
  const byKey = new Map(rows.map((r) => [r.key, r]));
  const hidden = new Set(sheet.hidden);

  const find = (header: string) => w.ds.headers.findIndex((h) => norm(h) === norm(header));
  let keyCol = find(SHEET_KEY_HEADER);
  // The first merge after an import: every row in the table came from the
  // sheet, so the ones without a location are the sheet's stray cells — drop
  // them. (Only when the read placed something: if nothing has a location,
  // the columns are wrong, and the rows are what the user fixes them with.)
  const firstLink = keyCol === -1 && rows.length > 0;
  if (keyCol === -1 && rows.length) keyCol = addColumn(w, SHEET_KEY_HEADER);

  // Where each of the read's columns lives in the dataset (added if new).
  // The sheet can't write the key column, even if it has one of that name.
  const toDs = parsed.headers.map((h) => {
    if (norm(h) === SHEET_KEY_HEADER) return -1;
    const c = find(h);
    return c !== -1 ? c : addColumn(w, h);
  });
  const baseCol = new Map(baseBefore.headers.map((h, i) => [norm(h), i]));
  /** What the sheet said last time — '' for a column it has only now; undefined if the row is new to the base. */
  const baseCell = (key: string, j: number): string | undefined => {
    const row = baseBefore.rows[key];
    if (!row) return undefined;
    const i = baseCol.get(norm(parsed.headers[j]));
    return i === undefined ? '' : (row[i] ?? '');
  };
  const cell = (c: number, r: number) => (c === -1 ? '' : (w.ds.cols[c][r] ?? ''));
  /** Every sheet cell of row r still what the sheet said last time? */
  const untouched = (key: string, r: number) => {
    const row = baseBefore.rows[key];
    if (!row) return false;
    for (const [h, i] of baseCol) {
      const c = find(h);
      if (c !== -1 && c !== keyCol && cell(c, r) !== (row[i] ?? '')) return false;
    }
    return true;
  };

  const changes: CellChange[] = [];
  const claimed = new Set<string>();
  const removeIds: number[] = [];
  let updated = 0;
  let released = 0;
  const free: number[] = []; // your placed rows, which a new sheet row may land on

  // 1. Rows from the sheet: follow it, go with it, or become yours.
  for (let r = 0; r < w.ids.length; r++) {
    const key = cell(keyCol, r);
    const row = key ? byKey.get(key) : undefined;
    if (row && !claimed.has(key)) {
      claimed.add(key);
      let touched = false;
      row.cells.forEach((value, j) => {
        const c = toDs[j];
        if (c === -1) return;
        const mine = cell(c, r);
        // Only a cell you haven't changed here follows the sheet.
        if (mine === baseCell(key, j) && mine !== value) {
          changes.push({ id: w.ids[r], c, value });
          touched = true;
        }
      });
      if (touched) updated++;
      continue;
    }
    if (key) {
      if (untouched(key, r)) removeIds.push(w.ids[r]);
      else {
        changes.push({ id: w.ids[r], c: keyCol, value: '' });
        released++;
      }
      continue;
    }
    if (w.lat[r] === w.lat[r]) free.push(r);
    else if (firstLink) removeIds.push(w.ids[r]);
  }

  // 2. A new sheet row on one of your rows' spots: that row is now the sheet's.
  //    Your cells stay; blanks fill in from the sheet.
  const freeBySpot = new Map<string, number[]>();
  for (const r of free) {
    const s = spotKey(w.lat[r], w.lng[r]);
    const list = freeBySpot.get(s);
    if (list) list.push(r);
    else freeBySpot.set(s, [r]);
  }
  let adopted = 0;
  const fresh: SheetRow[] = [];
  for (const row of rows) {
    if (claimed.has(row.key) || hidden.has(row.key)) continue;
    const r = freeBySpot.get(row.key.split('#')[0])?.shift();
    if (r === undefined) {
      fresh.push(row);
      continue;
    }
    claimed.add(row.key);
    adopted++;
    changes.push({ id: w.ids[r], c: keyCol, value: row.key });
    row.cells.forEach((value, j) => {
      const c = toDs[j];
      if (c !== -1 && value && !cell(c, r)) changes.push({ id: w.ids[r], c, value });
    });
  }

  // Apply: edits to existing rows, then removals, then the new rows.
  const { before } = setCells(w, changes);
  const { removed } = deleteRows(w, removeIds);
  const addedIds = fresh.length ? appendRows(w, fresh.length) : [];
  const additions: CellChange[] = [];
  fresh.forEach((row, k) => {
    additions.push({ id: addedIds[k], c: keyCol, value: row.key });
    row.cells.forEach((value, j) => {
      if (toDs[j] !== -1 && value) additions.push({ id: addedIds[k], c: toDs[j], value });
    });
  });
  setCells(w, additions);

  sheet.base = {
    headers: [...parsed.headers],
    rows: Object.fromEntries(rows.map((r) => [r.key, r.cells])),
  };
  sheet.readAt = Date.now();

  return {
    added: addedIds.length,
    updated,
    removed: removeIds.length,
    released,
    adopted,
    changed: changes.length > 0 || removeIds.length > 0 || addedIds.length > 0 || w.ds.headers.length > headerCount,
    undo: () => {
      deleteRows(w, addedIds);
      restoreRows(w, removed);
      setCells(w, before);
      while (w.ds.headers.length > headerCount) popColumn(w);
      w.ds.roles = rolesBefore;
      sheet.base = baseBefore;
      sheet.readAt = readBefore;
    },
  };
}

/** The sheet key of a row ('' for your own rows). */
export function rowSheetKey(w: Working, r: number): string {
  const c = sheetKeyColumn(w);
  return c === -1 ? '' : (w.ds.cols[c][r] ?? '');
}

/** The `sheet` marker column, or -1. */
export function sheetKeyColumn(w: Working): number {
  return w.ds.headers.findIndex((h) => norm(h) === SHEET_KEY_HEADER);
}
