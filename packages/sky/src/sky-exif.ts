/**
 * What a night photo's metadata can tell the star solver: WHEN it was taken
 * (to the second, with its time zone) and — on iPhones — which way gravity
 * pointed in the camera at that moment.
 *
 * Time: EXIF DateTimeOriginal is wall-clock time with no zone. The zone comes
 * from OffsetTimeOriginal (iOS and most modern Androids write it) or, failing
 * that, from comparing against the GPS clock (always UTC) — used for the zone
 * only, rounded to 15 min, never for the position. SubSecTimeOriginal adds the
 * fraction; half the exposure moves it to mid-exposure, the moment the stars'
 * centroids belong to.
 *
 * Gravity: iPhones store the accelerometer in Apple's MakerNote, tag 0x0008
 * "AccelerationVector": three signed rationals in g, device axes as ExifTool
 * documents them (+X toward the phone's left side, +Y toward its bottom, +Z
 * out of the back, i.e. along the main camera's view). The vector points UP
 * (it's the reaction to gravity): checked on a photo tilted ~15° up, whose Z
 * came out +0.26. In the sensor's native landscape frame that is
 * camera (x right, y down, z forward) = (Y, X, Z); the photo's EXIF
 * orientation then rotates it into the displayed image.
 */

import exifr from 'exifr';
import { exifSource } from '@tpg-kit/pinpoint';
import type { V3 } from './vec';

export interface SkyMeta {
  /** EXIF wall-clock time of the shutter, 'YYYY-MM-DDTHH:MM:SS.sss', no zone. */
  localTime?: string;
  /** Minutes east of UTC, when known. */
  utcOffsetMin?: number;
  offsetSource?: 'exif' | 'gps-clock';
  exposureS?: number;
  make?: string;
  model?: string;
  lensModel?: string;
  orientation?: number;
  /** A phone (network-synced clock) rather than a camera (hand-set clock). */
  isPhone: boolean;
  /** Gravity's "up" in the displayed image's camera frame (x right, y down, z forward). */
  accelUp?: V3;
  /** |a| in g — far from 1 means the phone was moving and the reading is suspect. */
  accelMagnitudeG?: number;
}

const PICK = [
  // exifr names IFD0 DateTime 'ModifyDate' and DateTimeDigitized 'CreateDate'.
  'DateTimeOriginal',
  'CreateDate',
  'ModifyDate',
  'OffsetTimeOriginal',
  'OffsetTimeDigitized',
  'OffsetTime',
  'SubSecTimeOriginal',
  'SubSecTimeDigitized',
  'SubSecTime',
  'ExposureTime',
  'GPSDateStamp',
  'GPSTimeStamp',
  'Make',
  'Model',
  'LensModel',
  'Orientation',
];

export async function readSkyMeta(file: Blob): Promise<SkyMeta> {
  const meta: SkyMeta = { isPhone: false };
  let bytes: Uint8Array | null = null;
  try {
    const source = await exifSource(file);
    if (source?.kind === 'exifr') {
      const data = await exifr.parse(source.input, { pick: PICK, reviveValues: false, translateValues: false, gps: true, exif: true, tiff: true });
      if (data) Object.assign(meta, interpret(data));
      bytes = source.input instanceof ArrayBuffer ? new Uint8Array(source.input) : new Uint8Array(await (source.input as Blob).slice(0, 1 << 20).arrayBuffer());
    }
  } catch {
    // Metadata is optional; the page asks for what's missing.
  }
  if (!bytes) bytes = new Uint8Array(await file.slice(0, 1 << 20).arrayBuffer());
  const accel = appleAcceleration(bytes);
  if (accel) {
    const up = deviceToCamera(accel, meta.orientation ?? 1, meta.lensModel);
    if (up) {
      meta.accelMagnitudeG = Math.hypot(...accel);
      meta.accelUp = up;
    }
  }
  return meta;
}

export function interpret(data: Record<string, unknown>): Omit<SkyMeta, 'accelUp' | 'accelMagnitudeG'> {
  const str = (v: unknown) => (typeof v === 'string' && v.trim() ? v.trim() : undefined);
  const num = (v: unknown) => (typeof v === 'number' && isFinite(v) ? v : undefined);
  const out: Omit<SkyMeta, 'accelUp' | 'accelMagnitudeG'> = {
    make: str(data.Make),
    model: str(data.Model),
    lensModel: str(data.LensModel),
    orientation: num(data.Orientation),
    exposureS: num(data.ExposureTime),
    isPhone: false,
  };
  out.isPhone =
    /apple|google|samsung|oneplus|xiaomi|huawei|honor|oppo|vivo|realme|motorola|nothing|fairphone/i.test(out.make ?? '') ||
    /xperia|iphone|pixel/i.test(out.model ?? '');

  // Some phones only write IFD0 DateTime — for an unedited photo that's the capture time too.
  const stamp = str(data.DateTimeOriginal) ?? str(data.CreateDate) ?? str(data.DateTimeDigitized) ?? str(data.ModifyDate) ?? str(data.DateTime);
  const m = stamp?.match(/^(\d{4}):(\d{2}):(\d{2})[ T](\d{2}):(\d{2}):(\d{2})/);
  if (m) {
    const rawSub = data.SubSecTimeOriginal ?? data.SubSecTimeDigitized ?? data.SubSecTime;
    const sub = str(rawSub) ?? (typeof rawSub === 'number' ? String(rawSub) : undefined);
    const frac = sub && /^\d+$/.test(sub) ? `.${sub.padEnd(3, '0').slice(0, 3)}` : '';
    out.localTime = `${m[1]}-${m[2]}-${m[3]}T${m[4]}:${m[5]}:${m[6]}${frac}`;
  }
  const off = parseOffset(str(data.OffsetTimeOriginal) ?? str(data.OffsetTimeDigitized) ?? str(data.OffsetTime));
  if (off !== undefined) {
    out.utcOffsetMin = off;
    out.offsetSource = 'exif';
  } else if (out.localTime) {
    const gps = gpsClockUtc(data);
    if (gps !== undefined) {
      const local = Date.parse(`${out.localTime.slice(0, 19)}Z`);
      const diffMin = Math.round((local - gps) / 60_000 / 15) * 15;
      if (Math.abs(diffMin) <= 14 * 60) {
        out.utcOffsetMin = diffMin;
        out.offsetSource = 'gps-clock';
      }
    }
  }
  return out;
}

/** '+02:00' / '-07:00' → minutes east of UTC. */
export function parseOffset(s: string | undefined): number | undefined {
  const m = s?.match(/^([+-])(\d{2}):?(\d{2})$/);
  if (!m) return undefined;
  return (m[1] === '-' ? -1 : 1) * (parseInt(m[2], 10) * 60 + parseInt(m[3], 10));
}

function gpsClockUtc(data: Record<string, unknown>): number | undefined {
  const d = typeof data.GPSDateStamp === 'string' ? data.GPSDateStamp.match(/^(\d{4}):(\d{2}):(\d{2})/) : null;
  const t = data.GPSTimeStamp;
  if (!d || !Array.isArray(t) || t.length < 3) return undefined;
  const [h, mi, s] = t.map(Number);
  if (![h, mi, s].every(isFinite)) return undefined;
  return Date.UTC(+d[1], +d[2] - 1, +d[3], h, mi, 0) + s * 1000;
}

/** The moment the stars were recorded: wall clock − zone + half the exposure. */
export function photoInstant(localTime: string, utcOffsetMin: number, exposureS = 0): Date {
  const wall = Date.parse(`${localTime}Z`);
  return new Date(wall - utcOffsetMin * 60_000 + (exposureS * 1000) / 2);
}

/**
 * 1σ of the photo's time, seconds: a phone's network clock is good to a
 * second; a camera's hand-set clock drifts — a minute is a fair default. Long
 * exposures add their own spread (the shutter-open moment isn't recorded).
 */
export function timeSigmaS(meta: Pick<SkyMeta, 'isPhone' | 'exposureS'>): number {
  return Math.hypot(meta.isPhone ? 1 : 60, (meta.exposureS ?? 0) / Math.sqrt(12));
}

/** Apple MakerNote tag 0x0008 (AccelerationVector) in device axes, if present. */
export function appleAcceleration(bytes: Uint8Array): V3 | null {
  const sig = [0x41, 0x70, 0x70, 0x6c, 0x65, 0x20, 0x69, 0x4f, 0x53, 0x00]; // "Apple iOS\0"
  outer: for (let at = 0; at + 16 < bytes.length; at++) {
    for (let k = 0; k < sig.length; k++) if (bytes[at + k] !== sig[k]) continue outer;
    const view = new DataView(bytes.buffer, bytes.byteOffset + at, bytes.length - at);
    const order = String.fromCharCode(view.getUint8(12), view.getUint8(13));
    if (order !== 'MM' && order !== 'II') return null;
    const le = order === 'II';
    const n = view.getUint16(14, le);
    for (let i = 0; i < n; i++) {
      const e = 16 + 12 * i;
      if (e + 12 > view.byteLength) return null;
      if (view.getUint16(e, le) !== 0x0008) continue;
      const type = view.getUint16(e + 2, le),
        count = view.getUint32(e + 4, le),
        off = view.getUint32(e + 8, le);
      if (type !== 10 || count !== 3 || off + 24 > view.byteLength) return null;
      const v = [0, 1, 2].map((k) => {
        const den = view.getInt32(off + 8 * k + 4, le);
        return den === 0 ? NaN : view.getInt32(off + 8 * k, le) / den;
      });
      return v.every(isFinite) ? [v[0], v[1], v[2]] : null;
    }
    return null;
  }
  return null;
}

/**
 * Device-axis "up" → the displayed image's camera frame. Null for mirrored
 * orientations and the front camera (different axes, and mirrored).
 */
export function deviceToCamera(a: V3, orientation: number, lensModel?: string): V3 | null {
  if (lensModel && /front/i.test(lensModel)) return null;
  const n = Math.hypot(a[0], a[1], a[2]);
  if (!(n > 0.5 && n < 1.5)) return null;
  // Sensor-native (orientation 1) frame: x = device Y, y = device X, z = device Z.
  const x = a[1] / n,
    y = a[0] / n,
    z = a[2] / n;
  switch (orientation) {
    case 1:
      return [x, y, z];
    case 3:
      return [-x, -y, z];
    case 6:
      return [-y, x, z]; // shown rotated 90° clockwise
    case 8:
      return [y, -x, z]; // shown rotated 90° counter-clockwise
    default:
      return null;
  }
}
