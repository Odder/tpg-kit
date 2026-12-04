// Parses a Google My Maps KML export into guess/answer rows. The map layouts
// vary wildly across the ~40 games (folder-per-round, single-folder with
// sequential "Round N" markers, team/midpoint maps with a separate "Individual"
// folder, polygon overlays to ignore, tied-player labels, …), so this carries a
// fair amount of heuristics. Uses fast-xml-parser to match the object shape the
// heuristics were written against.

import { XMLParser } from 'fast-xml-parser';

export interface KmlRow {
  type: 'guess' | 'answer';
  username: string;
  lat: number;
  lng: number;
  distance: string;
  rank: string;
  round: number | null;
}

// Made on first use, so a page that never reads KML doesn't bundle the parser.
let parser: XMLParser | undefined;
const xml = (): XMLParser =>
  (parser ??= new XMLParser({
    ignoreAttributes: false,
    attributeNamePrefix: '@_',
    cdataPropName: '__cdata',
    trimValues: true,
  }));

const asArray = <T>(v: T | T[] | null | undefined): T[] => (v == null ? [] : Array.isArray(v) ? v : [v]);

// fast-xml-parser may return a string, a CDATA-wrapped object, a number, or ''
// for empty self-closing tags. Coalesce all of those to a trimmed string.
function text(v: unknown): string {
  if (v == null) return '';
  if (typeof v === 'string') return v.trim();
  if (typeof v === 'number') return String(v);
  if (typeof v === 'object') {
    const o = v as Record<string, unknown>;
    if (typeof o.__cdata === 'string') return o.__cdata.trim();
    if ('#text' in o) return text(o['#text']);
  }
  return '';
}

function extendedData(placemark: any): Record<string, string> {
  const out: Record<string, string> = {};
  const ed = placemark.ExtendedData;
  if (!ed) return out;
  for (const d of asArray<any>(ed.Data)) {
    const key = d?.['@_name'];
    if (key) out[key] = text(d.value);
  }
  return out;
}

// Returns { lat, lng } for a Point placemark, or null for anything else
// (Polygon / LineString overlays are not user→coordinate data).
function pointLatLng(placemark: any): { lat: number; lng: number } | null {
  const coords = placemark?.Point?.coordinates;
  if (coords == null) return null;
  const [lng, lat] = text(coords).split(/\s+/)[0].split(',').map(Number);
  if (!Number.isFinite(lat) || !Number.isFinite(lng)) return null;
  return { lat, lng };
}

const ANSWER_NAME = /^(location|answer|target|the answer|correct|actual|round\s*\d+|r\s*\d+)$/i;
// A folder that is a *set* of answers (incl. multi-answer "Ambiguous" decoys):
// "Location(s)", "Locations", "Answers". NOT a numbered round folder like
// "Location 1" (TPG League) or a mixed "Submission/Locations" (Chain TPG).
const ANSWER_FOLDER = /^(answer|location)s?(\(s\))?$/i;
// A placemark named like a coordinate pair ("40.6658, -74.1913") is a location.
const COORD_NAME = /^\s*-?\d{1,3}\.\d+\s*,\s*-?\d{1,3}\.\d+\s*$/;
// A structural marker named "Point 53", "Line 4 Start", "Location 2" etc. is a
// target/geometry label from the Increasing/Decreasing line games, not a player.
const MARKER_NAME = /^(point|line|location|loc|node|leg|segment)\s*\d/i;
// High-precision markers of a derived/combined guess (a team or midpoint of
// two players' submissions) rather than one person's real submission.
const DERIVED_GUESS = /\/|\bmidpoint\b| vs\.? /i;
// Leading rank on a tie label: "20-22. ", "3. ", "5) ". The trailing space is
// required so we don't strip a coordinate's leading digits (e.g. "0.061161").
const RANK_RANGE_PREFIX = /^\s*\d+(?:\s*[-–]\s*\d+)?[.)]\s+/;
// Same shape, but capturing the rank itself ("20-22", "3") so we can keep it.
const RANK_PREFIX_CAPTURE = /^\s*(\d+(?:\s*[-–]\s*\d+)?)[.)]\s+/;
const ROUND_IN_NAME = /round\s*(\d+)|^r\s*(\d+)$/i;

/** The leading "N." / "N-M." rank on a (possibly tied) guess label, or ''. */
function rankPrefix(name: string): string {
  const m = name.match(RANK_PREFIX_CAPTURE);
  return m ? m[1].replace(/\s+/g, '') : '';
}

function roundFromText(s: string): number | null {
  const m = s.match(ROUND_IN_NAME);
  if (!m) return null;
  return Number(m[1] ?? m[2]);
}

// A guess label may name several tied players who all submitted the same point,
// joined by commas ("20-22. player-f, Player G, 4player-h") or " and "
// ("PlayerI528 and 5. player-j and 37. player-l"), with inline rank markers. Split
// into the individual usernames.
function splitTie(name: string): string[] {
  return name
    .split(/\s*,\s*|\s+and\s+|\s*&\s*/i)
    .map((s) =>
      s
        .replace(/^and\s+/i, '')
        .replace(RANK_RANGE_PREFIX, '')
        .trim(),
    )
    .filter(Boolean);
}

interface RawRow extends KmlRow {
  _isRoundMarker?: boolean;
  _markerRound?: number | null;
}

// Classify a single Point placemark into a row (without game/season/source).
function classify(placemark: any, folderRound: number | null, currentRound: number | null, inAnswerFolder: boolean): RawRow | null {
  const name = text(placemark.name);
  const styleUrl = text(placemark.styleUrl);
  const ed = extendedData(placemark);
  const pt = pointLatLng(placemark);
  if (!pt) return null;

  // icon-1502-* is My Maps' default "answer pin" style across many of these games.
  const isAnswer =
    inAnswerFolder ||
    COORD_NAME.test(name) ||
    MARKER_NAME.test(name) ||
    /icon-1502/.test(styleUrl) ||
    ANSWER_NAME.test(name) ||
    ('Username' in ed && ed.Username.trim() === '');

  let username = '';
  if (!isAnswer) {
    username = (ed.Username || '').trim() || name;
  }

  // Derived "combined" guesses (team midpoints, e.g. "Player-a/Player-d" or
  // "player-m/player-n Midpoint", "Player-o vs Player-a") are not a real person's
  // submission — drop them. Individual submissions, when the map records them,
  // live in a separate folder (see parseKml) and are kept.
  if (!isAnswer && DERIVED_GUESS.test(username)) return null;

  const round = folderRound ?? roundFromText(name) ?? currentRound ?? null;

  return {
    type: isAnswer ? 'answer' : 'guess',
    username,
    lat: pt.lat,
    lng: pt.lng,
    distance: ed.Distance || ed.Dist || '',
    rank: ed.Rank || '',
    round,
    _isRoundMarker: isAnswer && roundFromText(name) != null,
    _markerRound: roundFromText(name),
  };
}

// Walk a list of placemarks in document order, tracking the "current round"
// established by sequential "Round N" answer markers (single-folder maps).
function rowsFromPlacemarks(placemarks: any, folderRound: number | null, inAnswerFolder: boolean): KmlRow[] {
  const out: KmlRow[] = [];
  let currentRound = folderRound ?? null;
  for (const pm of asArray<any>(placemarks)) {
    const row = classify(pm, folderRound, currentRound, inAnswerFolder);
    if (!row) continue;
    if (row._isRoundMarker) currentRound = row._markerRound ?? currentRound;
    else if (folderRound == null && currentRound != null) row.round = currentRound;
    delete row._isRoundMarker;
    delete row._markerRound;
    // A guess label can name several tied players sharing one point. Skip
    // purely-numeric tokens — those are map labels (Darts dartboard numbers,
    // route node IDs), not players.
    if (row.type === 'guess') {
      // Rank comes from ExtendedData first, else the numeric name prefix
      // ("1. Alice", "20-22. a, b") — tied players share the prefix rank.
      const prefixRank = rankPrefix(row.username);
      for (const username of splitTie(row.username)) {
        if (/^\d+$/.test(username)) continue;
        out.push({ ...row, username, rank: row.rank || prefixRank });
      }
    } else {
      out.push(row);
    }
  }
  return out;
}

const INDIVIDUAL_FOLDER = /individual/i;

export function parseKml(kmlText: string): KmlRow[] {
  const doc = xml().parse(kmlText)?.kml?.Document;
  if (!doc) return [];
  const folders = asArray<any>(doc.Folder);

  // Team / midpoint maps store a derived "combined" guess per team (e.g.
  // "Player-a/Player-d" = the midpoint of two players' guesses) in one folder, and
  // the real per-player submissions in a separate "Individual …" folder. When
  // that individual folder exists, keep guesses only from it and drop the
  // derived combined guesses — but still keep the answer from the other folder.
  const hasIndividual = folders.some((f) => INDIVIDUAL_FOLDER.test(text(f.name)));

  const rows: KmlRow[] = [];
  rows.push(...rowsFromPlacemarks(doc.Placemark, null, false));
  for (const folder of folders) {
    const folderName = text(folder.name);
    const folderRound = roundFromText(folderName);
    const folderRows = rowsFromPlacemarks(folder.Placemark, folderRound, ANSWER_FOLDER.test(folderName));
    if (!hasIndividual || INDIVIDUAL_FOLDER.test(folderName)) {
      rows.push(...folderRows);
    } else {
      rows.push(...folderRows.filter((r) => r.type === 'answer'));
    }
  }

  // Community maps usually list a round's submissions in finishing order, so
  // where a round carries no explicit rank, fall back to that document order.
  // Skipped for team maps, whose kept guesses come from the unordered
  // "Individual" folder rather than the ranked combined list.
  if (!hasIndividual) assignOrderRanks(rows);

  return rows;
}

/** Fill in rank from document order for any round that has no explicit ranks. */
function assignOrderRanks(rows: KmlRow[]): void {
  const byRound = new Map<string, KmlRow[]>();
  for (const r of rows) {
    if (r.type !== 'guess') continue;
    const key = String(r.round ?? '');
    const list = byRound.get(key);
    if (list) list.push(r);
    else byRound.set(key, [r]);
  }
  for (const list of byRound.values()) {
    if (list.some((r) => r.rank)) continue; // trust explicit ranks when present
    list.forEach((r, i) => {
      r.rank = String(i + 1);
    });
  }
}
