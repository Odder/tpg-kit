import type { Coordinate } from '@tpg-kit/base';
import { convertDistance, formatDistance } from '@tpg-kit/shell/settings';
import type { PhotoFormat } from '@tpg-kit/pinpoint';
import type { MetadataGroup } from '@tpg-kit/pinpoint';

/** A landmark being matched between the photo and the map. */
export interface Landmark {
  id: string;
  name: string;
  color: string;
  /** Pixel position in the displayed (orientation-applied) photo, if placed. */
  pixel: { x: number; y: number } | null;
  /** Real-world position, if placed. */
  coord: Coordinate | null;
  /** Raw text in the coordinate field (may be mid-edit / invalid). */
  coordText: string;
}

/** Distinct per-landmark colors so photo pins visually pair with map pins. */
export const LANDMARK_COLORS = [
  '#3b82f6', // blue
  '#a855f7', // purple
  '#22c55e', // green
  '#f97316', // orange
  '#eab308', // yellow
  '#ec4899', // pink
  '#14b8a6', // teal
  '#8b5cf6', // violet
  '#f43f5e', // pink red
  '#84cc16', // lime
];

export function landmarkColor(index: number): string {
  return LANDMARK_COLORS[index % LANDMARK_COLORS.length];
}

/** One-decimal heading that can't round up to "360.0°". */
export function formatHeading(deg: number): string {
  const r = Math.round(deg * 10) / 10;
  return (r >= 360 ? r - 360 : r).toFixed(1);
}

/** A distance in metres, in the reader's unit: whole metres or feet, then one decimal up to ten km or miles. */
export function formatMeters(m: number): string {
  const km = m / 1000;
  return formatDistance(km, { decimals: convertDistance(km) < 10 ? 1 : 0 });
}

/**
 * The saved session's file name: the photo's name and the local date and time, so it's easy to find
 * among other downloads (`pinpoint-IMG_1234-2026-12-17-1432.json`). Without a photo, just the time.
 */
export function sessionFileName(photoName: string | undefined, now = new Date()): string {
  const p = (n: number) => String(n).padStart(2, '0');
  const stamp = `${now.getFullYear()}-${p(now.getMonth() + 1)}-${p(now.getDate())}-${p(now.getHours())}${p(now.getMinutes())}`;
  const photo = photoName?.replace(/\.[^.]+$/, '');
  return `${['pinpoint', photo, stamp].filter(Boolean).join('-')}.json`;
}

export interface LoadedPhoto {
  url: string;
  /** Displayed (orientation-applied) pixel dimensions. */
  width: number;
  height: number;
  fileName: string;
  /** Bytes of the original file. */
  fileSize: number;
  format: PhotoFormat;
  /** Shown through a camera RAW's embedded JPEG preview. */
  fromPreview: boolean;
  /** Every metadata block in the file (for "Photo info"). */
  readMetadata: () => Promise<MetadataGroup[]>;
}
