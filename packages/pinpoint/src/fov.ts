/**
 * Horizontal field-of-view derivation from EXIF camera settings.
 *
 * Preferred path: FocalLengthIn35mmFormat. That value is normalised to the
 * 36×24mm frame via the *diagonal* crop factor, so we compute the diagonal
 * FOV first and then split it into the horizontal component using the aspect
 * ratio of the ORIGINAL capture frame.
 *
 * Fallback paths, in order: real focal length + focal-plane resolution tags
 * (which reconstruct the physical sensor size exactly), then real focal
 * length + a Make/Model → sensor-size lookup — standard EXIF never carries
 * the sensor size itself, but the model name pins down the format.
 *
 * Crops: all EXIF focal tags describe the ORIGINAL framing, so a cropped
 * photo needs two corrections — the FOV narrows by the crop's width fraction
 * (image-plane cuts scale tan(hfov/2) linearly), and an off-centre crop
 * moves the optical centre away from the image centre (the principal point,
 * which the solver's atan((px−cx)/f) needs). Crop information comes from,
 * in order: explicit editor metadata (Lightroom XMP crs / darktable
 * history), a centred-crop reconstruction when the recorded native pixel
 * dimensions disagree with the displayed aspect, or — weakest — a suspicion
 * flag when the aspect can't be reconciled with the camera's known sensor.
 */

import type { PhotoExif } from './exif';
import { lookupSensor, type SensorSpec } from './sensor-db';

/** Diagonal of the full-frame 36×24mm format, mm. */
const FF_DIAGONAL_MM = Math.hypot(36, 24);

export interface FovEstimate {
  hfovDeg: number;
  /** Human-readable derivation, e.g. "35mm-equivalent focal length (88mm)". */
  source: string;
  /** Optical centre in displayed pixels, when a crop moved it off-centre. */
  principalXPx?: number;
  principalYPx?: number;
  /** True when the aspect hints at an unrecorded crop — treat FOV as rough. */
  cropSuspected?: boolean;
}

/** A crop expressed in the DISPLAYED frame's axes. */
interface FrameCrop {
  /** Width/height kept, as fractions of the original frame. */
  cw: number;
  ch: number;
  /** Left/top offsets of the crop in the original frame; null = unknown/centred. */
  left: number | null;
  top: number | null;
  label: string;
  suspected?: boolean;
}

function isRotatedDisplay(exif: PhotoExif): boolean {
  return [5, 6, 7, 8].includes(exif.orientation ?? 1);
}

/** Work out what crop (if any) sits between the capture and this image. */
function displayedCrop(exif: PhotoExif, orientedWidth: number, orientedHeight: number): FrameCrop | null {
  const rotated = isRotatedDisplay(exif);

  // 1. Explicit editor metadata — complete information.
  if (exif.crop) {
    const crop = exif.crop;
    const cw = rotated ? crop.bottom - crop.top : crop.right - crop.left;
    const ch = rotated ? crop.right - crop.left : crop.bottom - crop.top;
    return {
      cw,
      ch,
      // With a rotated display the axis mapping of the offsets is ambiguous
      // (which capture edge is "left" depends on the rotation direction) —
      // claim only the scale there, not the centre shift.
      left: rotated ? null : crop.left,
      top: rotated ? null : crop.top,
      label: `corrected for the ${crop.source} crop`,
    };
  }

  // 2. Recorded native dimensions vs the displayed image: an aspect mismatch
  //    (beyond a uniform resize) means a crop — assume it was centred.
  const nativeW = rotated ? exif.exifImageHeight : exif.exifImageWidth;
  const nativeH = rotated ? exif.exifImageWidth : exif.exifImageHeight;
  if (nativeW && nativeH) {
    const rw = orientedWidth / nativeW;
    const rh = orientedHeight / nativeH;
    if (rw <= 1.02 && rh <= 1.02 && Math.abs(rw / rh - 1) > 0.03) {
      const resize = Math.max(rw, rh);
      const cw = Math.min(rw / resize, 1);
      const ch = Math.min(rh / resize, 1);
      return {
        cw,
        ch,
        left: (1 - cw) / 2,
        top: (1 - ch) / 2,
        label: 'centred crop inferred from the recorded dimensions',
      };
    }
  }

  // 3. Aspect irreconcilable with the camera's known sensor: an unrecorded
  //    crop. Assume the common case (one full axis kept) and flag it.
  const sensor = lookupSensor(exif.make, exif.model);
  if (sensor) {
    const sensorAspect = rotated
      ? Math.min(sensor.widthMm, sensor.heightMm) / Math.max(sensor.widthMm, sensor.heightMm)
      : Math.max(sensor.widthMm, sensor.heightMm) / Math.min(sensor.widthMm, sensor.heightMm);
    const rel = orientedWidth / orientedHeight / sensorAspect;
    if (rel > 1.04) {
      return {
        cw: 1,
        ch: 1 / rel,
        left: null,
        top: null,
        suspected: true,
        label: 'aspect suggests an unrecorded crop (assumed full width kept)',
      };
    }
    if (rel < 0.96) {
      return {
        cw: rel,
        ch: 1,
        left: null,
        top: null,
        suspected: true,
        label: 'aspect suggests an unrecorded crop (assumed full height kept)',
      };
    }
  }

  return null;
}

/**
 * Estimate the horizontal FOV of a photo from its EXIF.
 *
 * `orientedWidth` / `orientedHeight` are the pixel dimensions of the image AS
 * DISPLAYED (browsers apply EXIF rotation automatically).
 */
export function estimateHfov(exif: PhotoExif, orientedWidth: number, orientedHeight: number): FovEstimate | null {
  if (!(orientedWidth > 0 && orientedHeight > 0)) return null;

  const crop = displayedCrop(exif, orientedWidth, orientedHeight);
  const cw = crop?.cw ?? 1;
  const ch = crop?.ch ?? 1;
  // The original capture frame, in (arbitrary) displayed-pixel units.
  const nativeW = orientedWidth / cw;
  const nativeH = orientedHeight / ch;

  // Half-width of the ORIGINAL frame on the image plane, in focal lengths.
  let tanHalfNative: number | null = null;
  let source = '';

  if (exif.focalLength35mm && exif.focalLength35mm > 0) {
    let f35 = exif.focalLength35mm;
    let zoomNote = '';
    // Digital zoom (pinch zoom on phones) narrows the FOV, but makers
    // disagree on whether the 35mm equivalent already includes it: Apple
    // bakes it in, many Androids leave f35 at the lens value and only write
    // DigitalZoomRatio. Detectable via the implied base crop factor
    // (f35 / focal / zoom): if the zoom were baked in this stays plausible
    // for a small phone/compact sensor (≥ ~2.4); an implausibly low value
    // means f35 is missing the zoom — apply it ourselves.
    const zoom = exif.digitalZoomRatio && exif.digitalZoomRatio > 1.05 ? exif.digitalZoomRatio : 1;
    if (zoom > 1 && exif.focalLengthMm && exif.focalLengthMm > 0) {
      const impliedBaseCrop = f35 / exif.focalLengthMm / zoom;
      if (impliedBaseCrop < 2.4) {
        f35 *= zoom;
        zoomNote = `, ×${Math.round(zoom * 10) / 10} digital zoom applied`;
      }
    }
    const tanHalfDiag = FF_DIAGONAL_MM / 2 / f35;
    tanHalfNative = (tanHalfDiag * nativeW) / Math.hypot(nativeW, nativeH);
    source = `35mm-equivalent focal length (${Math.round(exif.focalLength35mm)}mm${zoomNote})`;
  } else if (exif.focalLengthMm && exif.focalLengthMm > 0) {
    const measured = sensorSizeMm(exif);
    const known = measured ?? lookupSensor(exif.make, exif.model);
    if (known) {
      const zoom = exif.digitalZoomRatio && exif.digitalZoomRatio > 1 ? exif.digitalZoomRatio : 1;
      // Match the ORIGINAL frame's horizontal axis to the right sensor axis.
      const horizontalMm = nativeW >= nativeH ? Math.max(known.widthMm, known.heightMm) : Math.min(known.widthMm, known.heightMm);
      tanHalfNative = horizontalMm / (2 * exif.focalLengthMm * zoom);
      source = measured
        ? `focal length (${exif.focalLengthMm}mm) + sensor size from focal-plane EXIF`
        : `focal length (${exif.focalLengthMm}mm) on a ${(known as SensorSpec).label} sensor (${exif.model ?? 'known camera'})`;
    }
  }
  if (tanHalfNative === null) return null;

  // A crop is a linear cut of the image plane: tan(hfov/2) scales by cw.
  const hfovDeg = (2 * Math.atan(tanHalfNative * cw) * 180) / Math.PI;

  const estimate: FovEstimate = {
    hfovDeg,
    source: crop ? `${source}, ${crop.label}` : source,
    cropSuspected: crop?.suspected || undefined,
  };
  // Off-centre crop → the optical centre moves. Original centre sits at
  // fraction 0.5 of the native frame; express it in cropped-image pixels.
  if (crop && crop.left !== null && crop.top !== null) {
    const px = ((0.5 - crop.left) / crop.cw) * orientedWidth;
    const py = ((0.5 - crop.top) / crop.ch) * orientedHeight;
    if (Math.abs(px - orientedWidth / 2) > orientedWidth * 0.005) estimate.principalXPx = px;
    if (Math.abs(py - orientedHeight / 2) > orientedHeight * 0.005) estimate.principalYPx = py;
  }
  return estimate;
}

function sensorSizeMm(exif: PhotoExif): { widthMm: number; heightMm: number } | null {
  const { focalPlaneXResolution: xr, focalPlaneYResolution: yr, exifImageWidth: w, exifImageHeight: h } = exif;
  if (!xr || !yr || !w || !h) return null;
  const unitMm = exif.focalPlaneResolutionUnit === 3 ? 10 : exif.focalPlaneResolutionUnit === 4 ? 1 : 25.4;
  const widthMm = (w / xr) * unitMm;
  const heightMm = (h / yr) * unitMm;
  // Sanity: real sensors are between ~3mm (tiny phone) and ~60mm (medium format).
  if (!(widthMm > 2 && widthMm < 80 && heightMm > 2 && heightMm < 80)) return null;
  return { widthMm, heightMm };
}

/**
 * HFOV for a real focal length on a known sensor. Also the engine behind the
 * manual "which sensor is this?" picker in the UI — crop-aware when the EXIF
 * records one.
 */
export function hfovFromSensor(
  exif: Pick<PhotoExif, 'focalLengthMm' | 'digitalZoomRatio' | 'crop' | 'orientation'>,
  sensor: { widthMm: number; heightMm: number },
  orientedWidth: number,
  orientedHeight: number,
): number {
  const zoom = exif.digitalZoomRatio && exif.digitalZoomRatio > 1 ? exif.digitalZoomRatio : 1;
  const rotated = [5, 6, 7, 8].includes(exif.orientation ?? 1);
  const cw = exif.crop ? (rotated ? exif.crop.bottom - exif.crop.top : exif.crop.right - exif.crop.left) : 1;
  const ch = exif.crop ? (rotated ? exif.crop.right - exif.crop.left : exif.crop.bottom - exif.crop.top) : 1;
  const nativeW = orientedWidth / cw;
  const nativeH = orientedHeight / ch;
  const horizontalMm = nativeW >= nativeH ? Math.max(sensor.widthMm, sensor.heightMm) : Math.min(sensor.widthMm, sensor.heightMm);
  const hfov = 2 * Math.atan((cw * horizontalMm) / (2 * (exif.focalLengthMm ?? 50) * zoom));
  return (hfov * 180) / Math.PI;
}

/** Convert a 35mm-equivalent focal length typed by the user into HFOV. */
export function hfovFromEquivFocal(focal35: number, orientedWidth: number, orientedHeight: number): number {
  const dfovHalf = Math.atan(FF_DIAGONAL_MM / 2 / focal35);
  const diag = Math.hypot(orientedWidth, orientedHeight) || 1;
  return (2 * Math.atan(Math.tan(dfovHalf) * (orientedWidth / diag)) * 180) / Math.PI;
}

export type { SensorSpec };
