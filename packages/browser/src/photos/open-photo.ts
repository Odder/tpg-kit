/**
 * Turns whatever photo someone drops on Pinpoint into something the page can
 * show, plus its EXIF. Browser-only.
 *
 * Native first: the browser's own decoder is tried before any fallback, so
 * Safari opens HEIC, TIFF and JPEG XL instantly, and only browsers that can't
 * (Chrome/Firefox with HEIC or TIFF) pay for a WASM decode in a worker.
 * Camera RAWs always go through their embedded preview.
 */

import { readPhotoFormat, type PhotoFormat } from '@tpg-kit/pinpoint';
import { readPhotoExif, mergeExif, type PhotoExif } from '@tpg-kit/pinpoint';
import { extractRawPreview } from '@tpg-kit/pinpoint';
import { applyOrientation } from './orientation';
import type { DecodeClient } from './decode-client';
import { readAllMetadata, type MetadataGroup } from '@tpg-kit/pinpoint';

export interface OpenedPhoto {
  /** Object URL of a browser-displayable, upright image. Caller revokes it. */
  url: string;
  width: number;
  height: number;
  /**
   * The photo's EXIF. Its orientation describes the rotation that was applied
   * to reach the displayed image (which the FOV maths relies on).
   */
  meta: Promise<PhotoExif | null>;
  format: PhotoFormat;
  /** Shown through the camera's embedded JPEG preview (camera RAW). */
  fromPreview: boolean;
  /** Every metadata block in the file, for reading — on demand, as it's not free. */
  readMetadata: () => Promise<MetadataGroup[]>;
}

/** A failure with a message meant for the person who dropped the file. */
export class PhotoLoadError extends Error {}

function loadImage(blob: Blob): Promise<{ url: string; width: number; height: number }> {
  const url = URL.createObjectURL(blob);
  return new Promise((resolve, reject) => {
    const img = new Image();
    img.onload = () => resolve({ url, width: img.naturalWidth, height: img.naturalHeight });
    img.onerror = () => {
      URL.revokeObjectURL(url);
      reject(new Error('not decodable'));
    };
    img.src = url;
  });
}

const FALLBACK_LABEL: Partial<Record<PhotoFormat, string>> = {
  heif: 'Decoding the HEIC photo — this takes a few seconds…',
  tiff: 'Decoding the TIFF — this takes a few seconds…',
};

/**
 * `decode` re-encodes a HEIC or TIFF photo the browser can't show (a decode client's
 * `decodeInWorker`). Without it, such a photo fails as a failed decode does: "I couldn't decode
 * that HEIC file — export it as JPEG and try again." (or TIFF).
 */
export async function openPhoto(file: File, onBusy: (message: string) => void, decode?: DecodeClient['decodeInWorker']): Promise<OpenedPhoto> {
  const format = await readPhotoFormat(file);
  if (format === 'raw') return loadRaw(file, onBusy);
  const extras = { format, fromPreview: false, readMetadata: () => readAllMetadata(file) };

  try {
    return { ...(await loadImage(file)), meta: readPhotoExif(file), ...extras };
  } catch {
    // Not natively decodable here — fall through to a decoder, if there is one.
  }

  if (format === 'heif' || format === 'tiff') {
    onBusy(FALLBACK_LABEL[format]!);
    let decoded: Blob;
    try {
      if (!decode) throw new Error('No decoder');
      decoded = await decode(format, file);
    } catch {
      throw new PhotoLoadError(`I couldn't decode that ${format === 'heif' ? 'HEIC' : 'TIFF'} file — export it as JPEG and try again.`);
    }
    const meta = await readPhotoExif(file);
    // libheif applies the HEIF rotation itself; TIFF pixels arrive as stored.
    const upright = format === 'tiff' ? await applyOrientation(decoded, meta?.orientation) : decoded;
    try {
      return { ...(await loadImage(upright)), meta: Promise.resolve(meta), ...extras };
    } catch {
      throw new PhotoLoadError(`I couldn't display ${file.name} — export it as JPEG and try again.`);
    }
  }

  if (format === 'jxl') {
    throw new PhotoLoadError("This browser can't show JPEG XL yet (Safari and Chrome 155+ can) — export it as JPEG and try again.");
  }
  if (format === 'avif') {
    throw new PhotoLoadError("This browser can't show AVIF — update it, or export the photo as JPEG.");
  }
  throw new PhotoLoadError(`The browser couldn't decode ${file.name}. Try a JPEG, PNG or WebP export.`);
}

async function loadRaw(file: File, onBusy: (message: string) => void): Promise<OpenedPhoto> {
  onBusy('Pulling the embedded preview out of the RAW file…');
  const [rawMeta, preview] = await Promise.all([readPhotoExif(file), extractRawPreview(file).catch(() => null)]);
  if (!preview) {
    throw new PhotoLoadError("I couldn't find a usable preview inside that RAW file — export it as JPEG and try again.");
  }
  const previewMeta = await readPhotoExif(preview);
  // A preview with its own Orientation tag (iPhone ProRAW, Fujifilm) gets
  // rotated by the browser; the rest are stored sideways and need it baked in.
  const ownOrientation = previewMeta?.orientation;
  const meta = mergeExif(rawMeta, previewMeta);
  if (meta) meta.orientation = ownOrientation ?? rawMeta?.orientation;
  const upright = ownOrientation !== undefined ? preview : await applyOrientation(preview, meta?.orientation);
  try {
    return {
      ...(await loadImage(upright)),
      meta: Promise.resolve(meta),
      format: 'raw',
      fromPreview: true,
      readMetadata: () => readAllMetadata(file, { blob: preview, label: 'embedded preview' }),
    };
  } catch {
    throw new PhotoLoadError(`I couldn't display the preview inside ${file.name} — export it as JPEG and try again.`);
  }
}
