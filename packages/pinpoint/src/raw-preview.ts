/**
 * Camera RAW support — show the JPEG preview the camera embedded, instead of
 * decoding the RAW itself.
 *
 * Every RAW format carries a camera-rendered JPEG of the frame (it's what the
 * camera's own screen shows): same framing, same FOV, browser-decodable —
 * exactly what Pinpoint needs. Rather than learning where each maker hides
 * it (CR2 strips, CR3 tracks, NEF SubIFDs, ORF maker notes, RAF headers…),
 * find it the way it's built: walk every embedded JPEG's marker structure and
 * keep the largest one a browser can decode. Lossless-JPEG raw tiles (SOF3,
 * 12–16 bit) are skipped, which matters — DNG, CR2 and ARW store sensor data
 * that way and it starts with the same FF D8 FF signature.
 *
 * Verified on CR2, CR3, NEF, ARW, RAF, ORF, RW2, PEF and Apple/Google/Samsung
 * DNG samples from raw.pixls.us.
 */

import { isBmff, boxesIn, findBox } from './bmff';

export interface EmbeddedJpeg {
  start: number;
  end: number;
  width: number;
  height: number;
  components: number;
}

const be16 = (b: Uint8Array, at: number) => (b[at] << 8) | b[at + 1];

/**
 * Parse the JPEG starting at `start` (FF D8 FF): segment by segment to the
 * first scan, then through entropy-coded data to EOI. Null when it isn't a
 * structurally complete JPEG.
 */
function jpegAt(b: Uint8Array, start: number): (EmbeddedJpeg & { sof: number; precision: number }) | null {
  const n = b.length;
  let pos = start + 2;
  let sof = -1;
  let width = 0;
  let height = 0;
  let components = 0;
  let precision = 0;
  while (pos + 4 <= n) {
    if (b[pos] !== 0xff) return null;
    let marker = b[pos + 1];
    while (marker === 0xff && pos + 2 < n) marker = b[++pos + 1]; // fill bytes
    if (marker === 0xd9) return null; // EOI before any scan
    if ((marker >= 0xd0 && marker <= 0xd7) || marker === 0x01) {
      pos += 2;
      continue;
    }
    const length = be16(b, pos + 2);
    if (length < 2 || pos + 2 + length > n) return null;
    // SOF0–SOF15, minus DHT (C4), JPG (C8) and DAC (CC)
    if (marker >= 0xc0 && marker <= 0xcf && marker !== 0xc4 && marker !== 0xc8 && marker !== 0xcc) {
      if (sof >= 0) return null;
      sof = marker;
      precision = b[pos + 4];
      height = be16(b, pos + 5);
      width = be16(b, pos + 7);
      components = b[pos + 9];
    }
    pos += 2 + length;
    if (marker !== 0xda) continue;
    if (sof < 0) return null;
    // Entropy-coded data: every real 0xFF is followed by 00 (stuffing),
    // FF (fill) or RSTn — anything else is the next marker.
    for (;;) {
      const ff = b.indexOf(0xff, pos);
      if (ff < 0 || ff + 1 >= n) return null;
      const next = b[ff + 1];
      if (next === 0x00 || (next >= 0xd0 && next <= 0xd7)) {
        pos = ff + 2;
      } else if (next === 0xff) {
        pos = ff + 1;
      } else if (next === 0xd9) {
        return { start, end: ff + 2, width, height, components, sof, precision };
      } else {
        pos = ff; // another segment (progressive JPEGs: DHT, SOS, …)
        break;
      }
    }
  }
  return null;
}

/** Baseline, extended or progressive 8-bit — what browsers decode. */
function browserDecodable(j: { sof: number; precision: number; components: number; width: number; height: number }) {
  return (j.sof === 0xc0 || j.sof === 0xc1 || j.sof === 0xc2) && j.precision === 8 && (j.components === 1 || j.components === 3) && j.width > 0 && j.height > 0;
}

/** Every browser-decodable JPEG embedded in `bytes`, in file order. */
export function findEmbeddedJpegs(bytes: Uint8Array): EmbeddedJpeg[] {
  const out: EmbeddedJpeg[] = [];
  let i = 0;
  for (;;) {
    i = bytes.indexOf(0xff, i);
    if (i < 0 || i + 3 > bytes.length) break;
    if (bytes[i + 1] === 0xd8 && bytes[i + 2] === 0xff) {
      const jpeg = jpegAt(bytes, i);
      if (jpeg) {
        if (browserDecodable(jpeg)) {
          const { start, end, width, height, components } = jpeg;
          out.push({ start, end, width, height, components });
        }
        // Thumbnails nested inside this JPEG's EXIF are smaller — skip them.
        i = jpeg.end;
        continue;
      }
    }
    i++;
  }
  return out;
}

/**
 * The preview to show: colour over greyscale (iPhone DNGs also carry
 * half-size greyscale masks), then the most pixels.
 */
export function pickPreview(jpegs: EmbeddedJpeg[]): EmbeddedJpeg | null {
  let best: EmbeddedJpeg | null = null;
  for (const j of jpegs) {
    if (!best || (j.components === 3 && best.components !== 3) || (j.components === best.components && j.width * j.height > best.width * best.height)) {
      best = j;
    }
  }
  return best;
}

/** Below this on the long side it's a thumbnail — too small to click landmarks on. */
export const MIN_PREVIEW_PX = 640;

/**
 * Extract the camera's embedded JPEG preview from a RAW. Null when there's no
 * preview big enough to work on.
 */
export async function extractRawPreview(file: Blob): Promise<Blob | null> {
  const bytes = new Uint8Array(await file.arrayBuffer());
  const best = pickPreview(findEmbeddedJpegs(bytes));
  if (!best || Math.max(best.width, best.height) < MIN_PREVIEW_PX) return null;
  return new Blob([bytes.slice(best.start, best.end)], { type: 'image/jpeg' });
}

// ── CR3 metadata ───────────────────────────────────────────────────────────

/** Canon's metadata uuid inside moov (CMT1/CMT2/… live here). */
const CANON_MOOV_UUID = '85c0b687820f11e08111f4ce462b6a48';

/**
 * CR3 metadata: Canon's CMT1 (IFD0: make/model/orientation) and CMT2 (Exif:
 * focal length, exposure, …) boxes, each a standalone TIFF for exifr.
 */
export function extractCr3MetadataTiffs(buf: ArrayBuffer): { cmt1?: ArrayBuffer; cmt2?: ArrayBuffer } {
  const view = new DataView(buf);
  if (!isBmff(view)) return {};
  const moov = findBox(view, 0, view.byteLength, ['moov']);
  if (!moov) return {};
  for (const box of boxesIn(view, moov.payloadStart, moov.end)) {
    if (box.type !== 'uuid' || box.usertype !== CANON_MOOV_UUID) continue;
    const out: { cmt1?: ArrayBuffer; cmt2?: ArrayBuffer } = {};
    for (const cmt of boxesIn(view, box.payloadStart, box.end)) {
      if (cmt.type === 'CMT1') out.cmt1 = buf.slice(cmt.payloadStart, cmt.end);
      if (cmt.type === 'CMT2') out.cmt2 = buf.slice(cmt.payloadStart, cmt.end);
    }
    return out;
  }
  return {};
}

// ── Orientation ────────────────────────────────────────────────────────────

/**
 * Canvas transform that draws a `w`×`h` image upright for an EXIF orientation
 * (1–8), and the canvas size it needs. Null for 1 / unknown.
 */
export function orientationTransform(
  orientation: number | undefined,
  w: number,
  h: number,
): { width: number; height: number; matrix: [number, number, number, number, number, number] } | null {
  const swap = (m: [number, number, number, number, number, number]) => ({ width: h, height: w, matrix: m });
  const keep = (m: [number, number, number, number, number, number]) => ({ width: w, height: h, matrix: m });
  switch (orientation) {
    case 2:
      return keep([-1, 0, 0, 1, w, 0]); // mirrored
    case 3:
      return keep([-1, 0, 0, -1, w, h]); // 180°
    case 4:
      return keep([1, 0, 0, -1, 0, h]); // mirrored vertically
    case 5:
      return swap([0, 1, 1, 0, 0, 0]); // transposed
    case 6:
      return swap([0, 1, -1, 0, h, 0]); // 90° clockwise
    case 7:
      return swap([0, -1, -1, 0, h, w]); // transversed
    case 8:
      return swap([0, -1, 1, 0, 0, w]); // 90° counter-clockwise
    default:
      return null;
  }
}
