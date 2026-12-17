/**
 * File/paste → table. Delimited text goes through sniff → tokenize → detect;
 * KML and GeoJSON become the same table shape with their roles known.
 * Pure — runs in the parse worker (and on the main thread as a fallback).
 */
import { XMLParser } from 'fast-xml-parser';
import type { Point } from '@tpg-kit/geo';
import { parseCoordCell, parseNum } from './coords';
import { detect, headerKind } from './detect';
import { sniffDelimiter, stripBom, tokenize, cleanCell } from './tokenize';
import type { ParsedImport, Roles } from './types';

// ── positions ────────────────────────────────────────────────────────

/** Position of one row under the given roles, or null when it has none. */
export function positionOf(cols: string[][], roles: Roles, r: number): [number, number] | null {
  if (roles.coord !== null) return parseCoordCell(cols[roles.coord][r] ?? '');
  if (roles.lat === null || roles.lng === null) return null;
  const lat = parseNum(cols[roles.lat][r] ?? '');
  const lng = parseNum(cols[roles.lng][r] ?? '');
  if (lat !== lat || lng !== lng || lat < -90 || lat > 90 || lng < -180 || lng > 180) return null;
  return [lat, lng];
}

export interface Positions {
  lat: Float64Array;
  lng: Float64Array;
  placed: number;
}

/** Positions for every row (NaN where a row has none). */
export function derivePositions(cols: string[][], roles: Roles): Positions {
  const n = cols[0]?.length ?? 0;
  const lat = new Float64Array(n).fill(NaN);
  const lng = new Float64Array(n).fill(NaN);
  let placed = 0;
  for (let r = 0; r < n; r++) {
    const p = positionOf(cols, roles, r);
    if (p) {
      lat[r] = p[0];
      lng[r] = p[1];
      placed++;
    }
  }
  return { lat, lng, placed };
}

// ── delimited text ───────────────────────────────────────────────────

export function parseDelimited(text: string): ParsedImport {
  const t = stripBom(text);
  const delimiter = sniffDelimiter(t);
  const cols = tokenize(t, delimiter);
  const d = detect(cols);
  if (d.hasHeader) for (const c of cols) c.shift();
  return {
    headers: d.headers,
    cols,
    roles: d.roles,
    report: {
      format: 'csv',
      delimiter,
      hasHeader: d.hasHeader,
      confidence: d.confidence,
      reason: d.reason,
      orderAmbiguous: d.orderAmbiguous,
    },
  };
}

// ── records (KML, GeoJSON, points) → table ───────────────────────────

interface PlaceRecord {
  lat: number;
  lng: number;
  fields: Record<string, string>;
}

function tableFromRecords(records: PlaceRecord[], leading: string[]): { headers: string[]; cols: string[][]; roles: Roles } {
  const keys: string[] = [];
  const seen = new Set<string>();
  const add = (k: string) => {
    if (!seen.has(k)) {
      seen.add(k);
      keys.push(k);
    }
  };
  for (const k of leading) if (records.some((r) => r.fields[k])) add(k);
  for (const r of records) for (const k of Object.keys(r.fields)) add(k);
  // Name column: the best name-like key.
  let name: number | null = null;
  let nameScore = 0;
  keys.forEach((k, i) => {
    const s = headerKind(k).name;
    if (s > nameScore) {
      nameScore = s;
      name = i;
    }
  });
  const headers = [...keys, 'latitude', 'longitude'];
  const cols = headers.map(() => new Array<string>(records.length));
  records.forEach((rec, r) => {
    keys.forEach((k, c) => (cols[c][r] = cleanCell(rec.fields[k] ?? '')));
    // full precision, and rows without a usable position are kept (empty cells), not dropped
    const ok = Number.isFinite(rec.lat) && Number.isFinite(rec.lng) && Math.abs(rec.lat) <= 90 && Math.abs(rec.lng) <= 180;
    cols[keys.length][r] = ok ? String(rec.lat) : '';
    cols[keys.length + 1][r] = ok ? String(rec.lng) : '';
  });
  return { headers, cols, roles: { lat: keys.length, lng: keys.length + 1, coord: null, name } };
}

function recordsImport(records: PlaceRecord[], leading: string[], format: 'kml' | 'geojson', skipped: number): ParsedImport {
  const t = tableFromRecords(records, leading);
  const none = records.length === 0;
  return {
    ...t,
    report: {
      format,
      hasHeader: true,
      confidence: none ? 'unsure' : 'sure',
      reason: none ? "I couldn't find any points in this file." : undefined,
      orderAmbiguous: false,
      skipped,
    },
  };
}

const stringify = (v: unknown): string => (v == null ? '' : typeof v === 'object' ? JSON.stringify(v) : String(v));

export function parseGeoJson(text: string): ParsedImport {
  const json = JSON.parse(stripBom(text));
  const features: unknown[] = json?.type === 'FeatureCollection' ? (json.features ?? []) : json?.type === 'Feature' ? [json] : Array.isArray(json) ? json : [];
  const records: PlaceRecord[] = [];
  let skipped = 0;
  for (const f of features as Array<{ geometry?: { type?: string; coordinates?: unknown }; properties?: Record<string, unknown> }>) {
    const g = f?.geometry;
    const fields: Record<string, string> = {};
    for (const [k, v] of Object.entries(f?.properties ?? {})) fields[k] = stringify(v);
    const pts: unknown[] = g?.type === 'Point' ? [g.coordinates] : g?.type === 'MultiPoint' ? ((g.coordinates as unknown[]) ?? []) : [];
    if (pts.length === 0) skipped++;
    for (const c of pts as number[][]) {
      const [lng, lat] = c ?? [];
      if (typeof lat === 'number' && typeof lng === 'number' && Math.abs(lat) <= 90 && Math.abs(lng) <= 180) {
        records.push({ lat, lng, fields });
      }
    }
  }
  return recordsImport(records, ['name', 'title'], 'geojson', skipped);
}

// Made on first use, so a page that never reads KML doesn't bundle the parser.
let parser: XMLParser | undefined;
const xml = (): XMLParser => (parser ??= new XMLParser({ ignoreAttributes: false, attributeNamePrefix: '@_', removeNSPrefix: true, trimValues: true }));
const asArray = <T>(v: T | T[] | null | undefined): T[] => (v == null ? [] : Array.isArray(v) ? v : [v]);

function xmlText(v: unknown): string {
  if (v == null) return '';
  if (typeof v === 'string' || typeof v === 'number') return String(v).trim();
  if (typeof v === 'object') {
    const o = v as Record<string, unknown>;
    if ('#text' in o) return xmlText(o['#text']);
    if ('__cdata' in o) return xmlText(o.__cdata);
  }
  return '';
}

function htmlToText(s: string): string {
  return s
    .replace(/<br\s*\/?>/gi, ' · ')
    .replace(/<[^>]+>/g, '')
    .replace(/&nbsp;/g, ' ')
    .replace(/&lt;/g, '<')
    .replace(/&gt;/g, '>')
    .replace(/&quot;/g, '"')
    .replace(/&#39;/g, "'")
    .replace(/&amp;/g, '&')
    .replace(/\s+/g, ' ')
    .trim();
}

export function parseKml(text: string): ParsedImport {
  const doc = xml().parse(stripBom(text)) as Record<string, unknown>;
  const records: PlaceRecord[] = [];
  let skipped = 0;
  type Node = Record<string, unknown>;
  const walk = (node: Node | undefined, folder: string) => {
    if (!node || typeof node !== 'object') return;
    for (const pm of asArray(node.Placemark as Node | Node[])) {
      const fields: Record<string, string> = {
        name: xmlText(pm.name),
        description: htmlToText(xmlText(pm.description)),
        folder,
      };
      for (const d of asArray((pm.ExtendedData as Node | undefined)?.Data as Node | Node[])) {
        const key = String(d['@_name'] ?? '').trim();
        if (key && !(key in fields)) fields[key] = xmlText(d.value);
      }
      const points = [...asArray(pm.Point as Node | Node[]), ...asArray((pm.MultiGeometry as Node | undefined)?.Point as Node | Node[])];
      if (points.length === 0) skipped++;
      for (const p of points) {
        const [lng, lat] = xmlText(p.coordinates).split(',').map(Number);
        if (Math.abs(lat) <= 90 && Math.abs(lng) <= 180) records.push({ lat, lng, fields });
      }
    }
    for (const f of asArray(node.Folder as Node | Node[])) walk(f, xmlText(f.name) || folder);
    for (const d of asArray(node.Document as Node | Node[])) walk(d, folder);
  };
  walk((doc.kml as Node) ?? doc, '');
  return recordsImport(records, ['name', 'description', 'folder'], 'kml', skipped);
}

const DEFAULT_RADIUS_KM = 10;

/**
 * Points from elsewhere in the app (players, community CSVs, the old editor)
 * as a table — nothing dropped:
 *  - every metadata key becomes a column. The old importer could file the real
 *    name in metadata (e.g. `name`) and a weaker column (`country`) as the
 *    description; when metadata holds a stronger name-like key, the
 *    description is labelled `description` so that key becomes the name;
 *  - `radius` is kept when it carries information (anything but the old
 *    parser's blanket default of 10 km);
 *  - coordinates keep full precision.
 */
export function tableFromPoints(points: Point[]): { headers: string[]; cols: string[][]; roles: Roles } {
  const metaKeys = new Set<string>();
  let keepRadius = false;
  for (const p of points) {
    if (p.metadata) for (const k in p.metadata) metaKeys.add(k);
    if (p.radius != null && p.radius !== DEFAULT_RADIUS_KM) keepRadius = true;
  }
  const descScore = headerKind('description').name;
  const strongerName = [...metaKeys].some((k) => headerKind(k).name > descScore);
  let descKey = strongerName ? 'description' : 'name';
  if (metaKeys.has(descKey)) descKey = `${descKey} 2`;
  const radiusKey = metaKeys.has('radius') ? 'radius 2' : 'radius';
  return tableFromRecords(
    points.map((p) => {
      const fields: Record<string, string> = { [descKey]: p.description ?? '' };
      for (const [k, v] of Object.entries(p.metadata ?? {})) fields[k] = stringify(v);
      if (keepRadius) fields[radiusKey] = p.radius == null ? '' : String(p.radius);
      return { lat: p.lat, lng: p.lng, fields };
    }),
    [descKey],
  );
}

// ── entry point ──────────────────────────────────────────────────────

export function parseImport(text: string, filename = ''): ParsedImport & { positions: Positions } {
  const lower = filename.toLowerCase();
  const head = stripBom(text).trimStart().slice(0, 400);
  let parsed: ParsedImport | null = null;
  if (lower.endsWith('.kml') || head.startsWith('<')) {
    try {
      parsed = parseKml(text);
    } catch {
      parsed = null;
    }
  } else if (lower.endsWith('.geojson') || lower.endsWith('.json') || (head.startsWith('{') && /"type"\s*:/.test(head))) {
    try {
      parsed = parseGeoJson(text);
    } catch {
      parsed = null;
    }
  }
  parsed ??= parseDelimited(text);

  const positions = derivePositions(parsed.cols, parsed.roles);
  // Too many rows without a location is its own reason to ask.
  const rows = parsed.cols[0]?.length ?? 0;
  if (parsed.report.confidence === 'sure' && rows > 0 && positions.placed / rows < 0.95) {
    parsed.report.confidence = 'unsure';
    parsed.report.reason = `${(rows - positions.placed).toLocaleString('en-US')} of ${rows.toLocaleString('en-US')} rows don't have a location I can read.`;
  }
  return { ...parsed, positions };
}

// ── export ───────────────────────────────────────────────────────────

function quote(v: string): string {
  return /[",\n\r]|^\s|\s$/.test(v) ? `"${v.replace(/"/g, '""')}"` : v;
}

/** The dataset as CSV: its own headers and every column, unchanged. */
export function toCsv(headers: string[], cols: string[][]): string {
  const n = cols[0]?.length ?? 0;
  const lines = new Array<string>(n + 1);
  lines[0] = headers.map(quote).join(',');
  for (let r = 0; r < n; r++) {
    let line = '';
    for (let c = 0; c < cols.length; c++) line += (c ? ',' : '') + quote(cols[c][r] ?? '');
    lines[r + 1] = line;
  }
  return lines.join('\n') + '\n';
}
