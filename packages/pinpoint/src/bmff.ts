/**
 * ISO-BMFF ("MP4 box") reading — the container under HEIC/HEIF, AVIF, Canon
 * CR3 and (box-for-box) JPEG XL.
 *
 * The EXIF readers here exist because exifr can't be trusted with these
 * containers: it refuses any HEIC whose `ftyp` box is longer than 50 bytes,
 * and iOS 18+ writes 52 (the extra `tmap` brand of its HDR gain map) — so
 * every recent iPhone photo came back with no EXIF at all. Pulling the EXIF
 * blob out ourselves and handing exifr a plain TIFF sidesteps its sniffing.
 */

export interface Box {
  type: string;
  /** First byte of the box's own content (after size/type/usertype). */
  payloadStart: number;
  end: number;
  usertype?: string;
}

export function readType(view: DataView, at: number): string {
  return String.fromCharCode(view.getUint8(at), view.getUint8(at + 1), view.getUint8(at + 2), view.getUint8(at + 3));
}

export function* boxesIn(view: DataView, start: number, end: number): Generator<Box> {
  let pos = start;
  while (pos + 8 <= end) {
    let size = view.getUint32(pos, false);
    const type = readType(view, pos + 4);
    let payloadStart = pos + 8;
    if (size === 1) {
      if (pos + 16 > end) return;
      size = Number(view.getBigUint64(pos + 8, false));
      payloadStart = pos + 16;
    } else if (size === 0) {
      size = end - pos;
    }
    if (size < 8 || pos + size > end) return;
    let usertype: string | undefined;
    if (type === 'uuid' && payloadStart + 16 <= end) {
      usertype = Array.from({ length: 16 }, (_, i) =>
        view
          .getUint8(payloadStart + i)
          .toString(16)
          .padStart(2, '0'),
      ).join('');
      payloadStart += 16;
    }
    yield { type, payloadStart, end: pos + size, usertype };
    pos += size;
  }
}

export function findBox(view: DataView, start: number, end: number, path: string[]): Box | null {
  if (path.length === 0) return null;
  for (const box of boxesIn(view, start, end)) {
    if (box.type !== path[0]) continue;
    if (path.length === 1) return box;
    const inner = findBox(view, box.payloadStart, box.end, path.slice(1));
    if (inner) return inner;
  }
  return null;
}

export function isBmff(view: DataView): boolean {
  return view.byteLength > 12 && readType(view, 4) === 'ftyp';
}

// ── EXIF ───────────────────────────────────────────────────────────────────

/**
 * The TIFF inside an EXIF payload. HEIF items and JXL boxes prefix it with a
 * u32 offset (usually 6, skipping "Exif\0\0"); WebP stores it bare or behind
 * "Exif\0\0". Check the header rather than trusting either convention.
 */
export function tiffFromExifPayload(bytes: Uint8Array, hasOffsetPrefix: boolean): ArrayBuffer | null {
  const isTiffAt = (at: number) =>
    at + 8 <= bytes.length &&
    ((bytes[at] === 0x49 && bytes[at + 1] === 0x49 && bytes[at + 2] === 42 && bytes[at + 3] === 0) ||
      (bytes[at] === 0x4d && bytes[at + 1] === 0x4d && bytes[at + 2] === 0 && bytes[at + 3] === 42));
  const starts: number[] = [];
  if (hasOffsetPrefix && bytes.length >= 4) {
    const declared = new DataView(bytes.buffer, bytes.byteOffset, 4).getUint32(0, false);
    starts.push(4 + declared);
  }
  for (let at = 0; at <= 16; at++) starts.push(at);
  const start = starts.find(isTiffAt);
  return start === undefined ? null : bytes.slice(start).buffer;
}

/** Item ids of a given type, from `iinf` (only infe v2+ carries a type). */
function itemIdsOfType(view: DataView, iinf: Box, itemType: string): number[] {
  const version = view.getUint8(iinf.payloadStart);
  const first = iinf.payloadStart + (version === 0 ? 6 : 8);
  const ids: number[] = [];
  for (const infe of boxesIn(view, first, iinf.end)) {
    if (infe.type !== 'infe') continue;
    const v = view.getUint8(infe.payloadStart);
    if (v < 2) continue;
    const id = v === 2 ? view.getUint16(infe.payloadStart + 4) : view.getUint32(infe.payloadStart + 4);
    const typeAt = infe.payloadStart + (v === 2 ? 8 : 10);
    if (typeAt + 4 <= infe.end && readType(view, typeAt) === itemType) ids.push(id);
  }
  return ids;
}

/** An item's bytes, via `iloc` (file offsets, or offsets into `idat`). */
function itemBytes(view: DataView, meta: Box, iloc: Box, itemId: number): Uint8Array | null {
  const version = view.getUint8(iloc.payloadStart);
  let p = iloc.payloadStart + 4;
  const sizes1 = view.getUint8(p);
  const sizes2 = view.getUint8(p + 1);
  p += 2;
  const offsetSize = sizes1 >> 4;
  const lengthSize = sizes1 & 15;
  const baseOffsetSize = sizes2 >> 4;
  const indexSize = version === 1 || version === 2 ? sizes2 & 15 : 0;
  const read = (n: number) => {
    let v = 0;
    for (let i = 0; i < n; i++) v = v * 256 + view.getUint8(p + i);
    p += n;
    return v;
  };
  const count = version < 2 ? read(2) : read(4);
  for (let i = 0; i < count; i++) {
    const id = version < 2 ? read(2) : read(4);
    const method = version === 1 || version === 2 ? read(2) & 15 : 0;
    read(2); // data_reference_index
    const base = read(baseOffsetSize);
    const extentCount = read(2);
    const extents: [number, number][] = [];
    for (let e = 0; e < extentCount; e++) {
      if (indexSize) read(indexSize);
      extents.push([base + read(offsetSize), read(lengthSize)]);
    }
    if (id !== itemId) continue;
    let origin = 0;
    if (method === 1) {
      const idat = findBox(view, meta.payloadStart + 4, meta.end, ['idat']);
      if (!idat) return null;
      origin = idat.payloadStart;
    } else if (method !== 0) {
      return null; // item-offset construction: not used for EXIF in practice
    }
    const parts: Uint8Array[] = [];
    for (const [offset, length] of extents) {
      const start = origin + offset;
      const len = length || view.byteLength - start;
      if (start + len > view.byteLength) return null;
      parts.push(new Uint8Array(view.buffer, view.byteOffset + start, len));
    }
    const out = new Uint8Array(parts.reduce((s, x) => s + x.length, 0));
    let at = 0;
    for (const part of parts) {
      out.set(part, at);
      at += part.length;
    }
    return out;
  }
  return null;
}

/** HEIC/HEIF/AVIF: the TIFF inside the `Exif` item, or null. */
export function heifExifTiff(buf: ArrayBuffer): ArrayBuffer | null {
  const view = new DataView(buf);
  if (!isBmff(view)) return null;
  const meta = findBox(view, 0, view.byteLength, ['meta']);
  if (!meta) return null;
  const start = meta.payloadStart + 4; // meta is a FullBox
  const iinf = findBox(view, start, meta.end, ['iinf']);
  const iloc = findBox(view, start, meta.end, ['iloc']);
  if (!iinf || !iloc) return null;
  for (const id of itemIdsOfType(view, iinf, 'Exif')) {
    const bytes = itemBytes(view, meta, iloc, id);
    const tiff = bytes && tiffFromExifPayload(bytes, true);
    if (tiff) return tiff;
  }
  return null;
}

/** JPEG XL container: the TIFF inside the top-level `Exif` box, or null. */
export function jxlExifTiff(buf: ArrayBuffer): ArrayBuffer | null {
  const view = new DataView(buf);
  for (const box of boxesIn(view, 0, view.byteLength)) {
    if (box.type !== 'Exif') continue;
    return tiffFromExifPayload(new Uint8Array(buf, box.payloadStart, box.end - box.payloadStart), true);
  }
  return null;
}

/** WebP (RIFF): the TIFF inside the `EXIF` chunk, or null. */
export function webpExifTiff(buf: ArrayBuffer): ArrayBuffer | null {
  const view = new DataView(buf);
  let pos = 12; // "RIFF" size "WEBP"
  while (pos + 8 <= view.byteLength) {
    const type = readType(view, pos);
    const size = view.getUint32(pos + 4, true);
    if (pos + 8 + size > view.byteLength) return null;
    if (type === 'EXIF') return tiffFromExifPayload(new Uint8Array(buf, pos + 8, size), false);
    pos += 8 + size + (size & 1);
  }
  return null;
}
