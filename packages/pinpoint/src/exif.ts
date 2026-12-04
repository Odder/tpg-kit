/**
 * EXIF reading for Pinpoint — pulls the camera settings we care about
 * (focal length / 35mm-equivalent, zoom, sensor resolution for FOV derivation)
 * plus nice-to-show extras (exposure, GPS, capture time) out of an uploaded
 * photo via exifr.
 */

import exifr from 'exifr';
import type { Coordinate } from '@tpg-kit/base';
import { extractCr3MetadataTiffs } from './raw-preview';
import { heifExifTiff, jxlExifTiff, webpExifTiff } from './bmff';
import { SNIFF_BYTES, ftypBrands, sniffPhotoFormat } from './photo-format';

export interface PhotoExif {
  make?: string;
  model?: string;
  lensModel?: string;
  /** Actual focal length in mm. */
  focalLengthMm?: number;
  /** 35mm-equivalent focal length in mm — the best FOV source when present. */
  focalLength35mm?: number;
  digitalZoomRatio?: number;
  exposureTimeS?: number;
  fNumber?: number;
  iso?: number;
  capturedAt?: Date;
  /** Embedded GPS position, if the camera recorded one. */
  gps?: Coordinate;
  /** Compass heading the camera pointed at, degrees (GPSImgDirection — phones mostly). */
  gpsImgDirectionDeg?: number;
  /** 'T' = true north, 'M' = magnetic north. */
  gpsImgDirectionRef?: string;
  /** The GPS fix's stated horizontal accuracy, metres (GPSHPositioningError). */
  gpsPositionErrorM?: number;
  /** Sensor geometry tags — fallback path for deriving FOV. */
  focalPlaneXResolution?: number;
  focalPlaneYResolution?: number;
  /** EXIF unit code: 2 = inch, 3 = cm, 4 = mm. */
  focalPlaneResolutionUnit?: number;
  /** Native (un-rotated) pixel dimensions as recorded by the camera. */
  exifImageWidth?: number;
  exifImageHeight?: number;
  /** EXIF orientation code (1 = upright, 6/8 = 90° rotations, 3 = 180°). */
  orientation?: number;
  /** Crop applied by an editor, when the metadata records one. */
  crop?: ExifCrop;
  /**
   * Camera pitch in degrees (positive = tilted up), when the file records a
   * device pose — Google's GPano `PosePitchDegrees`, mostly on panoramas and
   * some motion photos. Rare on ordinary stills.
   */
  pitchDeg?: number;
  /** Camera roll in degrees (positive = clockwise), from GPano `PoseRollDegrees`. */
  rollDeg?: number;
}

/**
 * A crop rectangle in the ORIGINAL capture frame, normalised 0..1.
 * left/top/right/bottom are fractions of the native width/height.
 */
export interface ExifCrop {
  left: number;
  top: number;
  right: number;
  bottom: number;
  /** Straightening rotation applied with the crop, degrees. */
  angleDeg?: number;
  /** Where the crop was read from — for the FOV source string. */
  source: string;
}

const EXIF_OPTIONS = {
  tiff: true,
  exif: true,
  gps: true,
  // Lightroom-style exports often keep the 35mm-equivalent focal length
  // only in XMP after the EXIF block has been thinned out.
  xmp: true,
  translateValues: false,
  reviveValues: true,
};

/**
 * What exifr should be handed for this file: the file itself, or — for the
 * containers it can't be trusted with — metadata TIFFs pulled out of it.
 * Null when the file has nowhere for metadata to live.
 */
export type ExifSource =
  | { kind: 'exifr'; input: Blob | ArrayBuffer }
  /** Canon CR3: CMT1 = IFD0, CMT2 = the Exif IFD stored at a TIFF's root. */
  | { kind: 'cr3'; cmt1?: ArrayBuffer; cmt2?: ArrayBuffer };

export async function exifSource(file: Blob): Promise<ExifSource | null> {
  const head = new Uint8Array(await file.slice(0, SNIFF_BYTES).arrayBuffer());
  // CR3 is an ISO-BMFF container exifr doesn't understand — but Canon's
  // CMT1/CMT2 boxes inside it are plain TIFFs that it does.
  if (ftypBrands(head)?.[0] === 'crx ') {
    const { cmt1, cmt2 } = extractCr3MetadataTiffs(await file.arrayBuffer());
    return cmt1 || cmt2 ? { kind: 'cr3', cmt1, cmt2 } : null;
  }
  // HEIC/AVIF/JXL/WebP: find the EXIF block ourselves (see bmff.ts for why)
  // and hand exifr the bare TIFF.
  const format = sniffPhotoFormat(head);
  const extract = format === 'heif' || format === 'avif' ? heifExifTiff : format === 'jxl' ? jxlExifTiff : format === 'webp' ? webpExifTiff : null;
  if (!extract) return { kind: 'exifr', input: file };
  const tiff = extract(await file.arrayBuffer());
  return tiff ? { kind: 'exifr', input: tiff } : null;
}

export async function readPhotoExif(file: Blob): Promise<PhotoExif | null> {
  try {
    const source = await exifSource(file);
    if (!source) return null;
    if (source.kind === 'cr3') return await readCr3Exif(source);
    const data = await exifr.parse(source.input, EXIF_OPTIONS);
    return data ? buildPhotoExif(data) : null;
  } catch {
    return null;
  }
}

/**
 * Field-by-field: `primary` wins, `fallback` fills its gaps. For a RAW and
 * its embedded preview — some makers (Panasonic) keep the 35mm-equivalent
 * focal length only in the preview, and Fujifilm's RAF has EXIF nowhere else.
 */
export function mergeExif(primary: PhotoExif | null, fallback: PhotoExif | null): PhotoExif | null {
  if (!primary || !fallback) return primary ?? fallback;
  const merged: PhotoExif = { ...fallback };
  for (const [key, value] of Object.entries(primary) as [keyof PhotoExif, unknown][]) {
    if (value !== undefined) (merged as Record<string, unknown>)[key] = value;
  }
  return merged;
}

async function readCr3Exif({ cmt1, cmt2 }: { cmt1?: ArrayBuffer; cmt2?: ArrayBuffer }): Promise<PhotoExif | null> {
  try {
    const options = { tiff: true, translateValues: false, reviveValues: true };
    const ifd0 = cmt1 ? await exifr.parse(cmt1, options).catch(() => null) : null;
    const exifIfd = cmt2 ? await exifr.parse(cmt2, options).catch(() => null) : null;
    if (!ifd0 && !exifIfd) return null;
    // CMT2 holds Exif-IFD tags at the TIFF's root, where exifr's IFD0
    // dictionary doesn't know their names — buildPhotoExif reads those by
    // numeric tag id. (No GPS: Canon bodies rarely write it, and it lives in
    // a separate CMT4 box.)
    return buildPhotoExif({ ...(ifd0 ?? {}), ...(exifIfd ?? {}) });
  } catch {
    return null;
  }
}

function buildPhotoExif(data: Record<string | number, unknown>): PhotoExif | null {
  /** Value by dictionary name, falling back to the raw numeric tag id. */
  const pick = (name: string, id?: number): unknown => data[name] ?? (id !== undefined ? data[id] : undefined);

  // XMP values arrive as strings ("88/1" rationals included) — coerce them.
  const num = (v: unknown): number | undefined => {
    if (typeof v === 'number' && isFinite(v)) return v;
    if (typeof v === 'string') {
      const rational = v.match(/^(-?\d+(?:\.\d+)?)\/(\d+(?:\.\d+)?)$/);
      const parsed = rational ? Number(rational[1]) / Number(rational[2]) : Number(v);
      if (isFinite(parsed)) return parsed;
    }
    return undefined;
  };
  const str = (v: unknown): string | undefined => (typeof v === 'string' && v.trim() ? v.trim() : undefined);
  const date = (v: unknown): Date | undefined => {
    if (v instanceof Date) return v;
    if (typeof v === 'string') {
      // EXIF format: "2023:07:22 18:06:04"
      const m = v.match(/^(\d{4}):(\d{2}):(\d{2}) (\d{2}:\d{2}:\d{2})/);
      if (m) {
        const parsed = new Date(`${m[1]}-${m[2]}-${m[3]}T${m[4]}`);
        if (!isNaN(parsed.getTime())) return parsed;
      }
    }
    return undefined;
  };

  const lat = num(data.latitude);
  const lng = num(data.longitude);

  const exif: PhotoExif = {
    make: str(pick('Make')),
    model: str(pick('Model')),
    lensModel: str(pick('LensModel', 0xa434)),
    focalLengthMm: num(pick('FocalLength', 0x920a)),
    // The EXIF tag, its XMP twin (exif:FocalLengthIn35mmFilm), or numeric.
    focalLength35mm: num(pick('FocalLengthIn35mmFormat', 0xa405)) ?? num(data.FocalLengthIn35mmFilm),
    digitalZoomRatio: num(pick('DigitalZoomRatio', 0xa404)),
    exposureTimeS: num(pick('ExposureTime', 0x829a)),
    fNumber: num(pick('FNumber', 0x829d)),
    iso: num(pick('ISO', 0x8827)),
    capturedAt: date(pick('DateTimeOriginal', 0x9003)),
    gps: lat !== undefined && lng !== undefined ? { lat, lng } : undefined,
    gpsImgDirectionDeg: num(data.GPSImgDirection),
    gpsImgDirectionRef: str(data.GPSImgDirectionRef),
    gpsPositionErrorM: num(data.GPSHPositioningError),
    focalPlaneXResolution: num(pick('FocalPlaneXResolution', 0xa20e)),
    focalPlaneYResolution: num(pick('FocalPlaneYResolution', 0xa20f)),
    focalPlaneResolutionUnit: num(pick('FocalPlaneResolutionUnit', 0xa210)),
    exifImageWidth: num(pick('ExifImageWidth', 0xa002)) ?? num(data.ImageWidth),
    exifImageHeight: num(pick('ExifImageHeight', 0xa003)) ?? num(data.ImageHeight),
    orientation: num(pick('Orientation', 0x0112)),
    // GPano device pose (rare on stills): positive pitch = up. Only trust
    // plausible tilts — a full ±90 usually means a nadir/zenith panorama, not
    // a normal photo, and would mislead the solver more than help it.
    pitchDeg: poseAngle(num(data.PosePitchDegrees)),
    rollDeg: poseAngle(num(data.PoseRollDegrees)),
  };

  const crop = cropFromCrs(data) ?? cropFromDarktable(data);
  // Ignore trivial slivers — sub-0.5% trims don't change the maths.
  if (crop && !(crop.right - crop.left > 0.995 && crop.bottom - crop.top > 0.995)) {
    exif.crop = crop;
  }

  const hasAnything = Object.values(exif).some((v) => v !== undefined);
  return hasAnything ? exif : null;
}

/** Keep only a plausible everyday tilt; drop panorama-scale poses and 0. */
function poseAngle(v: number | undefined): number | undefined {
  return v !== undefined && Math.abs(v) > 0.3 && Math.abs(v) < 70 ? v : undefined;
}

/** Lightroom / Camera Raw XMP crop: crs:HasCrop + CropLeft/Top/Right/Bottom. */
function cropFromCrs(data: Record<string | number, unknown>): ExifCrop | null {
  const has = data.HasCrop;
  if (!(has === true || has === 'True' || has === 'true')) return null;
  const num = (v: unknown) => {
    const n = Number(v);
    return isFinite(n) ? n : null;
  };
  const left = num(data.CropLeft);
  const top = num(data.CropTop);
  const right = num(data.CropRight);
  const bottom = num(data.CropBottom);
  if (left === null || top === null || right === null || bottom === null) return null;
  if (!(left >= 0 && top >= 0 && right <= 1 && bottom <= 1 && right - left > 0.02 && bottom - top > 0.02)) {
    return null;
  }
  const angle = num(data.CropAngle);
  return {
    left,
    top,
    right,
    bottom,
    angleDeg: angle !== null && angle !== 0 ? angle : undefined,
    source: 'Lightroom/Camera Raw',
  };
}

/**
 * darktable XMP history: `clipping` params are packed little-endian float32s
 * — [angle, left, top, right, bottom, …] for modversion 4/5. Later entries of
 * the same operation supersede earlier ones.
 */
export function decodeDarktableClipping(paramsHex: string): Pick<ExifCrop, 'left' | 'top' | 'right' | 'bottom' | 'angleDeg'> | null {
  if (!/^[0-9a-f]+$/i.test(paramsHex) || paramsHex.length < 40) return null;
  const bytes = new Uint8Array(paramsHex.match(/../g)!.map((h) => parseInt(h, 16)));
  const view = new DataView(bytes.buffer);
  const f = (i: number) => view.getFloat32(i * 4, true);
  const [angle, left, top, right, bottom] = [f(0), f(1), f(2), f(3), f(4)];
  if (![angle, left, top, right, bottom].every((v) => isFinite(v))) return null;
  if (!(left >= 0 && left < 1 && top >= 0 && top < 1 && right > left && right <= 1 && bottom > top && bottom <= 1)) {
    return null;
  }
  if (Math.abs(angle) > 45) return null;
  return { left, top, right, bottom, angleDeg: angle !== 0 ? angle : undefined };
}

function cropFromDarktable(data: Record<string | number, unknown>): ExifCrop | null {
  const history = data.history;
  if (!Array.isArray(history)) return null;
  const clips = history.filter(
    (h): h is { operation: string; enabled: unknown; params: string } =>
      !!h && typeof h === 'object' && (h as any).operation === 'clipping' && !!(h as any).enabled && typeof (h as any).params === 'string',
  );
  for (let i = clips.length - 1; i >= 0; i--) {
    const decoded = decodeDarktableClipping(clips[i].params);
    if (decoded) return { ...decoded, source: 'darktable' };
  }
  return null;
}

/** "Canon EOS 80D · 55mm (88mm equiv) · 1/250s · f/8 · ISO 100"-style summary. */
export function summarizeExif(exif: PhotoExif): string {
  const parts: string[] = [];
  const camera = [exif.make, exif.model]
    .filter(Boolean)
    .join(' ')
    // Many makers repeat the brand inside Model ("Canon Canon EOS 80D").
    .replace(/^(\S+)\s+\1/i, '$1');
  if (camera) parts.push(camera);
  if (exif.focalLengthMm) {
    const equiv =
      exif.focalLength35mm && Math.round(exif.focalLength35mm) !== Math.round(exif.focalLengthMm) ? ` (${Math.round(exif.focalLength35mm)}mm equiv)` : '';
    parts.push(`${formatMm(exif.focalLengthMm)}mm${equiv}`);
  } else if (exif.focalLength35mm) {
    parts.push(`${formatMm(exif.focalLength35mm)}mm equiv`);
  }
  if (exif.exposureTimeS) parts.push(formatExposure(exif.exposureTimeS));
  if (exif.fNumber) parts.push(`f/${formatMm(exif.fNumber)}`);
  if (exif.iso) parts.push(`ISO ${exif.iso}`);
  if (exif.digitalZoomRatio && exif.digitalZoomRatio > 1) {
    parts.push(`${formatMm(exif.digitalZoomRatio)}× digital zoom`);
  }
  return parts.join(' · ');
}

function formatMm(v: number): string {
  return v % 1 === 0 ? String(v) : v.toFixed(1);
}

function formatExposure(s: number): string {
  if (s >= 1) return `${formatMm(s)}s`;
  return `1/${Math.round(1 / s)}s`;
}
