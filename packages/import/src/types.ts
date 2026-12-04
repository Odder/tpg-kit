/**
 * Datasets — the CSV editor's data model.
 *
 * A dataset is the table as it came in: every column, verbatim. Which column
 * is the position and which is the name is a *role*, not a conversion — so a
 * wrong guess costs a relabel, never a re-import, and export writes the file
 * back out unchanged.
 */

/**
 * Column roles. Position is EITHER `lat` + `lng` OR a single `coord` column
 * ("48.85, 2.29", a Maps link, WKT, DMS). Indices into `headers`/`cols`.
 */
export interface Roles {
  lat: number | null;
  lng: number | null;
  coord: number | null;
  name: number | null;
}

export const NO_ROLES: Roles = { lat: null, lng: null, coord: null, name: null };

export interface Dataset {
  id: string;
  name: string;
  headers: string[];
  /** cols[column][row]. Always at least one column; every column has the same length. */
  cols: string[][];
  roles: Roles;
  createdAt: number;
  modifiedAt: number;
  /** Kept in sync with a player's tracker submissions (see player-link.ts). */
  link?: PlayerLink;
  /** Follows a Google Sheet: a refresh brings its changes in, yours stay (see sheet-link.ts). */
  sheet?: SheetSource;
}

/**
 * A dataset following a Google Sheet (see sheet-link.ts): rows from the sheet
 * carry their key in a `sheet` column, your own rows don't, and a refresh
 * reconciles the two without undoing your edits.
 */
export interface SheetSource {
  /** The link the user pasted (any Google Sheets URL; the tab comes from its gid). */
  url: string;
  /** When the sheet was last read. */
  readAt: number;
  /** Sheet rows you deleted here — never added back. */
  hidden: string[];
  /**
   * The sheet as last read (row cells by key, in `headers` order) — what
   * "you changed this cell here" is measured against.
   */
  base: { headers: string[]; rows: Record<string, string[]> };
}

/**
 * A dataset merged with a player's tracker points: the tracker is the base,
 * the user's own rows sit on top, and the same spot is one row.
 */
export interface PlayerLink {
  playerId: string;
  playerName: string;
  /** When the last sync ran (compared against the tracker's import time). */
  syncedAt: number;
  /** Tracker spots the user deleted — never re-added. */
  hidden: string[];
}

/** Small per-dataset summary kept in localStorage so lists render instantly. */
export interface DatasetMeta {
  id: string;
  name: string;
  rows: number;
  placed: number;
  columns: number;
  createdAt: number;
  modifiedAt: number;
  /** Set when the dataset follows a tracker player. */
  link?: { playerName: string; syncedAt: number };
  /** Set when the dataset follows a Google Sheet. */
  sheet?: { readAt: number };
}

export type ImportFormat = 'csv' | 'kml' | 'geojson';

/** What the importer found and how sure it is. */
export interface ImportReport {
  format: ImportFormat;
  /** ',' ';' '\t' '|' for delimited text, '' for a single column. */
  delimiter?: string;
  hasHeader: boolean;
  /** 'unsure' is the only case where the import stops to ask. */
  confidence: 'sure' | 'unsure';
  /** Plain-language reason when unsure. */
  reason?: string;
  /** lat/lng could be either way round — settled afterwards by where points land. */
  orderAmbiguous: boolean;
  /** Features that aren't points (KML lines, GeoJSON polygons) and were left out. */
  skipped?: number;
}

/** A parsed file, ready to become a dataset. */
export interface ParsedImport {
  headers: string[];
  cols: string[][];
  roles: Roles;
  report: ImportReport;
}
