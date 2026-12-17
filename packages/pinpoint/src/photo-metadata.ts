/**
 * Everything a photo says about itself — EXIF, GPS, XMP, IPTC, ICC, … — read
 * for the person looking at it (Pinpoint's "Photo info"), not for the solver.
 *
 * Reads through the same `exifSource()` routing as `readPhotoExif`, so the
 * containers exifr mishandles (iOS 18+ HEIC, AVIF, JXL, WebP, CR3) work here
 * too. Values come back translated and formatted as strings; maker notes
 * (undocumented, per-brand binary) are left out.
 */

import exifr, { tagKeys, tagValues } from 'exifr';
import { exifSource } from './exif';

export interface MetadataEntry {
  /** The tag's standard name (exifr's dictionary), or its hex id when unnamed. */
  tag: string;
  value: string;
  /** Pinpoint reads this tag (field of view, orientation, camera lookup). */
  used?: boolean;
}

export interface MetadataGroup {
  id: string;
  label: string;
  entries: MetadataEntry[];
  /** Secondary blocks start collapsed. */
  collapsed?: boolean;
  note?: string;
}

const DUMP_OPTIONS = {
  tiff: true,
  ifd1: true,
  exif: true,
  gps: true,
  interop: true,
  xmp: true,
  icc: true,
  iptc: true,
  jfif: true,
  ihdr: true,
  userComment: true,
  makerNote: false,
  translateKeys: true,
  translateValues: true,
  reviveValues: true,
  mergeOutput: false,
  sanitize: true,
};

const BLOCKS: Record<string, Omit<MetadataGroup, 'id' | 'entries'>> = {
  ifd0: { label: 'Camera & image' },
  exif: { label: 'Exposure & lens' },
  gps: {
    label: 'Location (GPS)',
    note: 'Never used in the solve — Pinpoint finds the spot from your landmarks. The position and compass heading only draw a rough green starting guess on the map until your landmarks give the real view.',
  },
  iptc: { label: 'IPTC (captions & credits)' },
  ifd1: { label: 'Embedded thumbnail', collapsed: true },
  interop: { label: 'Interoperability', collapsed: true },
  icc: { label: 'Colour profile (ICC)', collapsed: true },
  jfif: { label: 'JFIF header', collapsed: true },
  ihdr: { label: 'PNG header', collapsed: true },
};
/** Display order; XMP namespaces (any other block) slot in before ifd1. */
const ORDER = ['ifd0', 'exif', 'gps', 'iptc'];
const TRAILING = ['ifd1', 'interop', 'icc', 'jfif', 'ihdr'];
/** exifr bookkeeping, not metadata. */
const SKIP_BLOCKS = new Set(['xmlns', 'makerNote', 'errors']);

/** Tags `readPhotoExif`/`estimateHfov` consume — mirrors buildPhotoExif. */
const USED_TAGS = new Set([
  'Make',
  'Model',
  'LensModel',
  'Orientation',
  'FocalLength',
  'FocalLengthIn35mmFormat',
  'FocalLengthIn35mmFilm',
  'DigitalZoomRatio',
  'FocalPlaneXResolution',
  'FocalPlaneYResolution',
  'FocalPlaneResolutionUnit',
  'ExifImageWidth',
  'ExifImageHeight',
  'ImageWidth',
  'ImageHeight',
  'PosePitchDegrees',
  'PoseRollDegrees',
  'HasCrop',
  'CropLeft',
  'CropTop',
  'CropRight',
  'CropBottom',
  'CropAngle',
]);
/** Blocks whose tags feed Pinpoint (not the thumbnail's, the PNG header's, …). */
const USED_BLOCKS = new Set(['ifd0', 'exif']);

/**
 * All metadata in `file`, grouped by block. When the file itself has none
 * (Fujifilm RAF), `fallback` — the embedded preview of a RAW — speaks for it.
 */
export async function readAllMetadata(file: Blob, fallback?: { blob: Blob; label: string }): Promise<MetadataGroup[]> {
  const own = await groupsOf(file);
  if (own.length > 0 || !fallback) return own;
  const note = `From the ${fallback.label} — the file itself carries nothing I can read.`;
  return (await groupsOf(fallback.blob)).map((g) => ({ ...g, note: g.note ? `${note} ${g.note}` : note }));
}

async function groupsOf(blob: Blob): Promise<MetadataGroup[]> {
  let raw: Record<string, unknown> | undefined;
  try {
    const source = await exifSource(blob);
    if (!source) return [];
    if (source.kind === 'cr3') {
      const cmt1 = source.cmt1 ? await exifr.parse(source.cmt1, DUMP_OPTIONS).catch(() => null) : null;
      const cmt2 = source.cmt2 ? await exifr.parse(source.cmt2, DUMP_OPTIONS).catch(() => null) : null;
      raw = { ifd0: cmt1?.ifd0, exif: cmt2?.ifd0 && nameExifTags(cmt2.ifd0) };
    } else {
      raw = await exifr.parse(source.input, DUMP_OPTIONS);
    }
  } catch {
    return [];
  }
  return raw ? toGroups(raw) : [];
}

/**
 * CR3's CMT2 is an Exif IFD parsed as if it were IFD0, so its tags come back
 * as bare numbers — name (and translate) them with exifr's Exif dictionary.
 */
function nameExifTags(block: Record<string, unknown>): Record<string, unknown> {
  const names = tagKeys.get('exif');
  const values = tagValues.get('exif');
  const out: Record<string, unknown> = {};
  for (const [key, value] of Object.entries(block)) {
    const id = Number(key);
    if (!Number.isInteger(id)) {
      out[key] = value;
      continue;
    }
    const dict = values?.get(id) as Map<unknown, unknown> | Record<string, unknown> | undefined;
    const translated = dict instanceof Map ? dict.get(value) : dict && typeof value !== 'object' ? dict[String(value)] : undefined;
    out[names?.get(id) ?? hexTag(id)] = translated ?? value;
  }
  return out;
}

const hexTag = (id: number) => `0x${id.toString(16).padStart(4, '0')}`;

export function toGroups(raw: Record<string, unknown>): MetadataGroup[] {
  const blocks = Object.entries(raw).filter(([id, v]) => !SKIP_BLOCKS.has(id) && v && typeof v === 'object' && !Array.isArray(v) && !isBinary(v)) as [
    string,
    Record<string, unknown>,
  ][];
  const rank = (id: string) => {
    const i = ORDER.indexOf(id);
    if (i >= 0) return i;
    const t = TRAILING.indexOf(id);
    return t >= 0 ? 100 + t : 50; // XMP namespaces in between
  };
  blocks.sort((a, b) => rank(a[0]) - rank(b[0]));

  const groups: MetadataGroup[] = [];
  for (const [id, block] of blocks) {
    const entries: MetadataEntry[] = [];
    for (const [key, value] of Object.entries(block)) {
      if (value === undefined || value === null || value === '') continue;
      const tag = /^\d+$/.test(key) ? hexTag(Number(key)) : key;
      const known = BLOCKS[id];
      const used = (USED_BLOCKS.has(id) || !known) && USED_TAGS.has(tag);
      entries.push({ tag, value: formatMetadataValue(tag, value), ...(used ? { used } : {}) });
    }
    if (entries.length === 0) continue;
    const meta = BLOCKS[id] ?? { label: `XMP · ${id}` };
    groups.push({ id, ...meta, entries });
  }
  return groups;
}

// ── Values ─────────────────────────────────────────────────────────────────

function isBinary(v: unknown): v is ArrayBufferView | ArrayBuffer {
  return ArrayBuffer.isView(v) || v instanceof ArrayBuffer;
}

const num = (v: number) => (Number.isInteger(v) ? String(v) : String(Number(v.toPrecision(6))));
const pad = (n: number) => String(n).padStart(2, '0');

/** Units and conventions for the tags people actually read. */
const UNITS: Record<string, (v: number) => string> = {
  ExposureTime: (v) => (v > 0 && v < 1 ? `1/${Math.round(1 / v)} s` : `${num(v)} s`),
  FNumber: (v) => `f/${num(v)}`,
  FocalLength: (v) => `${num(v)} mm`,
  FocalLengthIn35mmFormat: (v) => `${num(v)} mm`,
  latitude: (v) => `${v.toFixed(6)}°`,
  longitude: (v) => `${v.toFixed(6)}°`,
  GPSAltitude: (v) => `${num(v)} m`,
  GPSHPositioningError: (v) => `${num(v)} m`,
  GPSImgDirection: (v) => `${num(v)}°`,
  GPSDestBearing: (v) => `${num(v)}°`,
  ExposureCompensation: (v) => `${num(v)} EV`,
};

export function formatMetadataValue(tag: string, value: unknown): string {
  if (value instanceof Date) {
    // EXIF times are wall-clock without a zone; exifr revives them as local
    // time, so the local getters give back exactly what the camera wrote.
    return `${value.getFullYear()}-${pad(value.getMonth() + 1)}-${pad(value.getDate())} ${pad(value.getHours())}:${pad(value.getMinutes())}:${pad(value.getSeconds())}`;
  }
  if (isBinary(value)) {
    const view = value instanceof ArrayBuffer ? new Uint8Array(value) : value;
    const items = view as unknown as ArrayLike<number>;
    // Short tags (versions, flags, subject areas) are readable as numbers.
    return items.length !== undefined && items.length <= 16 ? Array.from(items).join(', ') : `‹${view.byteLength.toLocaleString('en-US')} bytes›`;
  }
  if (Array.isArray(value)) return value.map((v) => formatMetadataValue('', v)).join(', ');
  if (typeof value === 'number') return isFinite(value) ? (UNITS[tag]?.(value) ?? num(value)) : String(value);
  if (typeof value === 'object' && value !== null) {
    const json = JSON.stringify(value);
    return json.length > 600 ? `${json.slice(0, 600)}…` : json;
  }
  return String(value).trim();
}

/** Plain-text dump, for pasting into Discord or a bug report. */
export function metadataReport(fileLines: string[], groups: MetadataGroup[]): string {
  const width = Math.max(0, ...groups.flatMap((g) => g.entries.map((e) => e.tag.length)));
  return [
    ...fileLines,
    ...groups.flatMap((g) => ['', `== ${g.label} ==`, ...(g.note ? [g.note] : []), ...g.entries.map((e) => `${e.tag.padEnd(width)}  ${e.value}`)]),
  ].join('\n');
}
