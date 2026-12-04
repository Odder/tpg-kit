// KML in Google My Maps' own dialect: the one writer behind every KML the app
// hands out (host round and competition exports, a published board's `.kml`,
// a season's tracker KML). The Tracker import (lib/tracker/kml.ts) reads these
// back like any hand-built My Maps game, so a change here reaches everyone's
// player data.
//
// Self-contained on purpose: the csv-share Worker bundles this file to serve
// season KMLs, and it can't resolve the app's `@/` imports. The types are
// structural, so the app's rows and targets fit them as they are. Keep it
// import-free.

/** Structurally the app's Coordinate. */
type Coordinate = { lat: number; lng: number };

/** One finisher's pin. A host leaderboard row fits as it is. */
export interface KmlFinisher {
  name: string;
  coord: Coordinate;
  distanceKm: number;
  rank: number;
  /** Submission screenshots, embedded only when the caller asks for images. */
  imageUrls?: string[];
  /** Extra ExtendedData columns (My Maps lists them in the layer's table). */
  data?: Record<string, string>;
}

/** A round's target: a point, or (Line TPG) a line from `coord` to `lineEnd`. */
export interface KmlTarget {
  coord: Coordinate;
  lineEnd?: Coordinate | null;
}

/** One round as a single top-level folder (→ one Google My Maps layer). */
export interface RoundKML {
  /** Folder/layer label, e.g. "Round 1 — Europe". */
  label: string;
  rows: KmlFinisher[];
  targets: KmlTarget[];
  /** The app's TargetMode: 'line' draws each target as a geodesic. */
  mode: 'point' | 'line' | 'circle';
  circleRadius?: number;
}

function xmlEscape(text: string): string {
  return text.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');
}

// Marker styling that mirrors Google My Maps' own KML so a re-imported file
// looks native: each icon is the stock teardrop pin (recolored via IconStyle)
// wired through a normal/highlight StyleMap. KML colors are aabbggrr (the
// reverse of #rrggbb). The label is hidden until hover (LabelStyle scale 0 → 1).
const MYMAPS_PIN = 'https://www.gstatic.com/mapspro/images/stock/503-wht-blank_maps.png';
const PIN_HOTSPOT = '<hotSpot x="32" xunits="pixels" y="64" yunits="insetPixels"/>';

/** The normal/highlight `StyleMap` My Maps wires every styled feature through. */
function styleMapPair(id: string): string {
  return `    <StyleMap id="${id}"><Pair><key>normal</key><styleUrl>#${id}-normal</styleUrl></Pair><Pair><key>highlight</key><styleUrl>#${id}-highlight</styleUrl></Pair></StyleMap>`;
}

/** A My Maps icon style: a normal + highlight pair joined by a StyleMap (by `id`). */
function mapsIconStyle(id: string, kmlColor: string, hotspot = true): string {
  const icon = `<Icon><href>${MYMAPS_PIN}</href></Icon>${hotspot ? PIN_HOTSPOT : ''}`;
  const style = (suffix: string, labelScale: number) =>
    `    <Style id="${id}-${suffix}"><IconStyle><color>${kmlColor}</color><scale>1</scale>${icon}</IconStyle><LabelStyle><scale>${labelScale}</scale></LabelStyle></Style>`;
  return [style('normal', 0), style('highlight', 1), styleMapPair(id)].join('\n');
}

/** A My Maps line style (for line targets): a normal + highlight LineStyle pair. */
function mapsLineStyle(id: string, kmlColor: string, width: number): string {
  const style = (suffix: string, w: number) => `    <Style id="${id}-${suffix}"><LineStyle><color>${kmlColor}</color><width>${w}</width></LineStyle></Style>`;
  return [style('normal', width), style('highlight', width * 1.5), styleMapPair(id)].join('\n');
}

// Location is a black pin; finishers use a gold / silver / bronze / blue podium.
// A line target is drawn as a black line to read as "the target" like the pin.
const LOCATION_STYLE = '#icon-1502-000000';
const LINE_TARGET_STYLE = '#line-1521-000000';
const KML_STYLES = [
  mapsIconStyle('icon-1502-000000', 'ff000000', false), // location — black
  mapsLineStyle('line-1521-000000', 'ff000000', 3), // line target — black line
  mapsIconStyle('icon-1899-FBC02D', 'ff2dc0fb'), // 1st — gold
  mapsIconStyle('icon-1899-757575', 'ff757575'), // 2nd — silver
  mapsIconStyle('icon-1899-795548', 'ff485579'), // 3rd — bronze
  mapsIconStyle('icon-1899-0288D1', 'ffd18802'), // 4th+ — blue
].join('\n');

/** Guard CDATA content — the only thing that can break it is a literal "]]>". */
function cdataEscape(text: string): string {
  return text.replace(/\]\]>/g, ']]&gt;');
}

/**
 * ExtendedData block: plain Data columns plus the gx_media_links photo field.
 * Google My Maps surfaces each Data column in the layer table and lets you
 * "group places by" it — that's how we recover the Target/Submissions (and,
 * across rounds, the Round) grouping after My Maps flattens folders.
 */
function extendedData(data: Record<string, string>, mediaLinks: string[] = []): string {
  const cols = Object.entries(data).map(([k, v]) => `<Data name="${xmlEscape(k)}"><value>${xmlEscape(v)}</value></Data>`);
  if (mediaLinks.length > 0) {
    cols.push(`<Data name="gx_media_links"><value>${xmlEscape(mediaLinks.join(' '))}</value></Data>`);
  }
  return cols.length ? `      <ExtendedData>${cols.join('')}</ExtendedData>` : '';
}

/** A `<description>` tag (CDATA, with optional image HTML), or '' when empty. */
function descriptionTag(description: string, imageUrls: string[] = []): string {
  if (!description && imageUrls.length === 0) return '';
  // Images go in twice: as balloon HTML for Google Earth, and as the
  // gx_media_links field Google My Maps uses for placemark photos.
  const html = cdataEscape(description) + imageUrls.map((url) => `<br/><img src="${cdataEscape(url)}" width="400"/>`).join('');
  return `      <description><![CDATA[${html}]]></description>`;
}

function kmlPoint(name: string, description: string, coord: Coordinate, styleUrl: string, imageUrls: string[] = [], data: Record<string, string> = {}): string {
  return [
    '    <Placemark>',
    `      <name>${xmlEscape(name)}</name>`,
    descriptionTag(description, imageUrls),
    extendedData(data, imageUrls),
    `      <styleUrl>${styleUrl}</styleUrl>`,
    `      <Point><coordinates>${coord.lng},${coord.lat},0</coordinates></Point>`,
    '    </Placemark>',
  ]
    .filter(Boolean)
    .join('\n');
}

/**
 * Densify a great-circle path a→b into points (spherical interpolation), so the
 * exported line follows the same geodesic the app draws rather than a straight
 * segment in the projection. Returns one or more segments, split where the path
 * crosses the ±180° antimeridian so a viewer doesn't draw a line across the map.
 */
function greatCircleSegments(a: Coordinate, b: Coordinate): Coordinate[][] {
  const toR = (d: number) => (d * Math.PI) / 180;
  const toD = (r: number) => (r * 180) / Math.PI;
  const v = (c: Coordinate) => {
    const lat = toR(c.lat),
      lng = toR(c.lng);
    return [Math.cos(lat) * Math.cos(lng), Math.cos(lat) * Math.sin(lng), Math.sin(lat)];
  };
  const [x1, y1, z1] = v(a);
  const [x2, y2, z2] = v(b);
  const delta = Math.acos(Math.max(-1, Math.min(1, x1 * x2 + y1 * y2 + z1 * z2)));
  if (delta < 1e-9) return [[a, b]]; // coincident ends — nothing to interpolate
  // ~1 vertex per 100 km of arc, clamped, so short lines stay light and long ones stay smooth.
  const n = Math.min(128, Math.max(16, Math.round((delta * 6371) / 100)));
  const segments: Coordinate[][] = [[]];
  let prevLng = NaN;
  for (let i = 0; i <= n; i++) {
    const f = i / n;
    const A = Math.sin((1 - f) * delta) / Math.sin(delta);
    const B = Math.sin(f * delta) / Math.sin(delta);
    const x = A * x1 + B * x2,
      y = A * y1 + B * y2,
      z = A * z1 + B * z2;
    const lat = toD(Math.atan2(z, Math.hypot(x, y)));
    const lng = toD(Math.atan2(y, x));
    if (!Number.isNaN(prevLng) && Math.abs(lng - prevLng) > 180) segments.push([]); // antimeridian wrap
    segments[segments.length - 1].push({ lat, lng });
    prevLng = lng;
  }
  return segments;
}

/** A line placemark following the great circle a→b (split at the antimeridian). */
function kmlLine(name: string, description: string, a: Coordinate, b: Coordinate, styleUrl: string): string {
  const segments = greatCircleSegments(a, b);
  const lineString = (coords: Coordinate[]) =>
    `<LineString><tessellate>1</tessellate><coordinates>${coords.map((c) => `${c.lng},${c.lat},0`).join(' ')}</coordinates></LineString>`;
  const geometry = segments.length === 1 ? `      ${lineString(segments[0])}` : `      <MultiGeometry>${segments.map(lineString).join('')}</MultiGeometry>`;
  return [
    '    <Placemark>',
    `      <name>${xmlEscape(name)}</name>`,
    descriptionTag(description),
    `      <styleUrl>${styleUrl}</styleUrl>`,
    geometry,
    '    </Placemark>',
  ]
    .filter(Boolean)
    .join('\n');
}

/** Podium-colored My Maps pin for a finishing rank (gold/silver/bronze/blue). */
function podiumStyle(rank: number): string {
  if (rank === 1) return '#icon-1899-FBC02D';
  if (rank === 2) return '#icon-1899-757575';
  if (rank === 3) return '#icon-1899-795548';
  return '#icon-1899-0288D1';
}

/** "lat, lng" at a fixed precision — used for location names and submission descriptions. */
function coordLabel(c: Coordinate, precision: number): string {
  return `${c.lat.toFixed(precision)}, ${c.lng.toFixed(precision)}`;
}

/** Wrap folder XML in a KML Document with our shared styles. */
function kmlDocument(name: string, body: string): string {
  return [
    '<?xml version="1.0" encoding="UTF-8"?>',
    '<kml xmlns="http://www.opengis.net/kml/2.2">',
    '  <Document>',
    `    <name>${xmlEscape(name)}</name>`,
    KML_STYLES,
    body,
    '  </Document>',
    '</kml>',
  ].join('\n');
}

/**
 * Build one round as a single flat `Folder` (→ one My Maps layer), styled to
 * mirror a hand-built My Maps round:
 *   • Location  — a black pin named by its coordinates; for Line TPG, a black
 *                 great-circle line between the two ends instead.
 *   • Finishers — one podium-colored pin per entry in rank order, named by the
 *                 player, described as "lat, lng | <dist> km".
 * No connector lines, circle rings, or sub-folders. Folder order carries the
 * ranking, so the names stay clean (no "1." prefix).
 */
function roundFolderKML(round: RoundKML, includeImages: boolean): string {
  const { label, rows, targets, mode } = round;
  const parts: string[] = [];
  parts.push(`    <Folder><name>${xmlEscape(label)}</name>`);

  // ── Target(s) — a coordinate-named black pin, or (Line TPG) a black line ──
  targets.forEach((target) => {
    if (mode === 'line' && target.lineEnd) {
      const name = `${coordLabel(target.coord, 5)} → ${coordLabel(target.lineEnd, 5)}`;
      parts.push(kmlLine(name, name, target.coord, target.lineEnd, LINE_TARGET_STYLE));
    } else {
      const name = coordLabel(target.coord, 5);
      parts.push(kmlPoint(name, name, target.coord, LOCATION_STYLE));
    }
  });

  // ── Finishers — one podium pin per entry, in rank order ──
  for (const row of rows) {
    const desc = `${coordLabel(row.coord, 6)} | ${Math.round(row.distanceKm)} km`;
    parts.push(kmlPoint(row.name, desc, row.coord, podiumStyle(row.rank), includeImages ? (row.imageUrls ?? []) : [], row.data));
  }

  parts.push('    </Folder>');
  return parts.join('\n');
}

/**
 * Whole competition as KML: one top-level folder per round → one My Maps layer
 * per round, each styled identically to the single-round export.
 */
export function competitionKML(name: string, rounds: RoundKML[], includeImages = false): string {
  const body = rounds.map((r) => roundFolderKML(r, includeImages)).join('\n');
  return kmlDocument(name, body);
}
