/**
 * Synthetic photo files for Pinpoint's format tests — test-only (nothing in
 * the app imports this). Structurally real (JPEG markers, TIFF IFDs, BMFF
 * boxes) without carrying anyone's actual photo.
 */

export const enc = new TextEncoder();

// ── Bytes ──────────────────────────────────────────────────────────────────

export function concatBytes(...parts: Uint8Array[]): Uint8Array<ArrayBuffer> {
  const out = new Uint8Array(parts.reduce((s, p) => s + p.length, 0));
  let at = 0;
  for (const p of parts) {
    out.set(p, at);
    at += p.length;
  }
  return out;
}

export function u32be(v: number): Uint8Array<ArrayBuffer> {
  const out = new Uint8Array(4);
  new DataView(out.buffer).setUint32(0, v, false);
  return out;
}

export function u16be(v: number): Uint8Array<ArrayBuffer> {
  const out = new Uint8Array(2);
  new DataView(out.buffer).setUint16(0, v, false);
  return out;
}

export function hexBytes(hex: string): Uint8Array<ArrayBuffer> {
  return new Uint8Array(hex.match(/../g)!.map((b) => parseInt(b, 16)));
}

export function bmffBox(type: string, ...parts: Uint8Array[]): Uint8Array<ArrayBuffer> {
  const payload = concatBytes(...parts);
  return concatBytes(u32be(8 + payload.length), enc.encode(type), payload);
}

/** A copy that owns its whole buffer (for APIs that take an ArrayBuffer). */
export function toBuffer(bytes: Uint8Array): ArrayBuffer {
  return bytes.slice().buffer;
}

// ── JPEG ───────────────────────────────────────────────────────────────────

/**
 * A structurally complete JPEG — markers, tables, a scan with stuffed bytes
 * and a restart marker, EOI — that isn't meant to be decoded.
 */
export function makeJpeg(opts: {
  width: number;
  height: number;
  /** SOF marker: 0xc0 baseline, 0xc2 progressive, 0xc3 lossless. */
  sof?: number;
  precision?: number;
  components?: number;
  /** APP1 payload (e.g. EXIF with an embedded thumbnail). */
  app1?: Uint8Array | Uint8Array[];
}): Uint8Array<ArrayBuffer> {
  const { width, height, sof = 0xc0, precision = 8, components = 3 } = opts;
  const segment = (marker: number, payload: Uint8Array) => concatBytes(new Uint8Array([0xff, marker]), u16be(payload.length + 2), payload);
  const comps = Array.from({ length: components }, (_, i) => [i + 1, 0x11, 0]).flat();
  const dht = segment(0xc4, new Uint8Array([0x00, 1, ...new Array(15).fill(0), 0]));
  const sos = segment(0xda, new Uint8Array([components, ...Array.from({ length: components }, (_, i) => [i + 1, 0]).flat(), 0, 63, 0]));
  const entropy = new Uint8Array([0x12, 0xff, 0x00, 0x34, 0xff, 0xd0, 0x56, 0xff, 0xff, 0x00]);
  const scans = sof === 0xc2 ? [sos, entropy, dht, sos, entropy] : [sos, entropy];
  return concatBytes(
    new Uint8Array([0xff, 0xd8]),
    ...[opts.app1 ?? []].flat().map((payload) => segment(0xe1, payload)),
    segment(0xdb, new Uint8Array(65)),
    segment(sof, new Uint8Array([precision, ...u16be(height), ...u16be(width), components, ...comps])),
    dht,
    ...scans,
    new Uint8Array([0xff, 0xd9]),
  );
}

// ── TIFF ───────────────────────────────────────────────────────────────────

export interface TiffEntrySpec {
  tag: number;
  type: 2 | 3 | 4 | 5; // ascii | short | long | rational
  value: number | string | [number, number];
}

export function buildTiff(opts: { cr2?: boolean; ifd0: TiffEntrySpec[]; exif?: TiffEntrySpec[]; jpeg?: Uint8Array }): ArrayBuffer {
  const headerSize = opts.cr2 ? 16 : 8;
  const ifd0Entries = [...opts.ifd0];
  if (opts.exif) ifd0Entries.push({ tag: 0x8769, type: 4, value: 0 });
  if (opts.jpeg) {
    ifd0Entries.push({ tag: 0x0111, type: 4, value: 0 }); // StripOffsets (patched)
    ifd0Entries.push({ tag: 0x0117, type: 4, value: opts.jpeg.length });
  }
  ifd0Entries.sort((a, b) => a.tag - b.tag);
  const exifEntries = opts.exif ? [...opts.exif].sort((a, b) => a.tag - b.tag) : null;

  const ifd0Size = 2 + ifd0Entries.length * 12 + 4;
  const exifOffset = headerSize + ifd0Size;
  const exifSize = exifEntries ? 2 + exifEntries.length * 12 + 4 : 0;
  let dataOffset = exifOffset + exifSize;

  // Values that don't fit inline go to an overflow region.
  const overflow = new Map<TiffEntrySpec, { offset: number; bytes: Uint8Array }>();
  for (const spec of [...ifd0Entries, ...(exifEntries ?? [])]) {
    let bytes: Uint8Array | null = null;
    if (spec.type === 2) {
      const b = enc.encode((spec.value as string) + '\0');
      if (b.length > 4) bytes = b;
    } else if (spec.type === 5) {
      bytes = new Uint8Array(8);
      const dv = new DataView(bytes.buffer);
      const [num, den] = spec.value as [number, number];
      dv.setUint32(0, num, true);
      dv.setUint32(4, den, true);
    }
    if (bytes) {
      overflow.set(spec, { offset: dataOffset, bytes });
      dataOffset += bytes.length;
    }
  }
  const jpegOffset = dataOffset;

  const buf = new ArrayBuffer(jpegOffset + (opts.jpeg?.length ?? 0));
  const view = new DataView(buf);
  const u8 = new Uint8Array(buf);
  view.setUint16(0, 0x4949, false); // 'II'
  view.setUint16(2, 42, true);
  view.setUint32(4, headerSize, true);
  if (opts.cr2) {
    u8[8] = 0x43; // 'C'
    u8[9] = 0x52; // 'R'
    u8[10] = 2;
  }

  const writeIfd = (at: number, specs: TiffEntrySpec[]) => {
    view.setUint16(at, specs.length, true);
    specs.forEach((spec, i) => {
      const e = at + 2 + i * 12;
      view.setUint16(e, spec.tag, true);
      view.setUint16(e + 2, spec.type, true);
      view.setUint32(e + 4, spec.type === 2 ? (spec.value as string).length + 1 : 1, true);
      const ov = overflow.get(spec);
      if (ov) view.setUint32(e + 8, ov.offset, true);
      else if (spec.tag === 0x8769) view.setUint32(e + 8, exifOffset, true);
      else if (spec.tag === 0x0111) view.setUint32(e + 8, jpegOffset, true);
      else if (spec.type === 2) u8.set(enc.encode((spec.value as string) + '\0'), e + 8);
      else if (spec.type === 3) view.setUint16(e + 8, spec.value as number, true);
      else view.setUint32(e + 8, spec.value as number, true);
    });
    view.setUint32(at + 2 + specs.length * 12, 0, true);
  };
  writeIfd(headerSize, ifd0Entries);
  if (exifEntries) writeIfd(exifOffset, exifEntries);
  for (const { offset, bytes } of overflow.values()) u8.set(bytes, offset);
  if (opts.jpeg) u8.set(opts.jpeg, jpegOffset);
  return buf;
}

/** A phone-style EXIF TIFF: make, model, orientation, focal length + 35mm equiv. */
export function phoneExifTiff(opts: { model: string; orientation?: number; focal35: number }): Uint8Array<ArrayBuffer> {
  return new Uint8Array(
    buildTiff({
      ifd0: [
        { tag: 0x010f, type: 2, value: 'Apple' },
        { tag: 0x0110, type: 2, value: opts.model },
        { tag: 0x0112, type: 3, value: opts.orientation ?? 1 },
      ],
      exif: [
        { tag: 0x920a, type: 5, value: [222, 100] }, // FocalLength 2.22
        { tag: 0xa405, type: 3, value: opts.focal35 }, // FocalLengthIn35mmFormat
      ],
    }),
  );
}

// ── Containers ─────────────────────────────────────────────────────────────

/** EXIF item / JXL box payload: u32 offset to the TIFF, then "Exif\0\0" + TIFF. */
export const exifPayload = (tiff: Uint8Array) => concatBytes(u32be(6), enc.encode('Exif\0\0'), tiff);

const infe = (id: number, type: string) => bmffBox('infe', u32be(0x02000000), u16be(id), u16be(0), enc.encode(type), new Uint8Array([0]));

/**
 * A HEIF laid out like an iPhone's: a 52-byte ftyp, an image item and an Exif
 * item, located through iloc v1 — in mdat (method 0) or in idat (method 1).
 */
export function heifFixture(opts: { tiff: Uint8Array; brands?: string[]; inIdat?: boolean }): Uint8Array<ArrayBuffer> {
  const [major, ...compatible] = opts.brands ?? ['heic', 'mif1', 'MiHB', 'syn1', 'heix', 'MiHE', 'MiPr', 'miaf', 'heic', 'tmap'];
  const ftyp = bmffBox('ftyp', enc.encode(major), u32be(0), enc.encode(compatible.join('')));
  const payload = exifPayload(opts.tiff);
  const assemble = (offset: number) => {
    const iloc = bmffBox(
      'iloc',
      u32be(0x01000000), // version 1
      new Uint8Array([0x44, 0x00]), // offset/length 4 bytes, no base offset or index
      u16be(1), // item count
      u16be(2), // item id: the Exif item
      u16be(opts.inIdat ? 1 : 0), // construction method
      u16be(0), // data reference index
      u16be(1), // extent count
      u32be(offset),
      u32be(payload.length),
    );
    const meta = bmffBox(
      'meta',
      u32be(0),
      bmffBox('hdlr', u32be(0), u32be(0), enc.encode('pict'), new Uint8Array(13)),
      bmffBox('pitm', u32be(0), u16be(1)),
      bmffBox('iinf', u32be(0), u16be(2), infe(1, 'hvc1'), infe(2, 'Exif')),
      iloc,
      ...(opts.inIdat ? [bmffBox('idat', payload)] : []),
    );
    return concatBytes(ftyp, meta, bmffBox('mdat', new Uint8Array(64), opts.inIdat ? new Uint8Array(0) : payload));
  };
  if (opts.inIdat) return assemble(0);
  // Two passes: sizes don't change, only the offset gets real.
  const dry = assemble(0);
  return assemble(dry.length - payload.length);
}

export const CANON_UUID = '85c0b687820f11e08111f4ce462b6a48';
export const PRVW_UUID = 'eaf42b5e1c984b88b9fbb7dc406e4d16';

/** Canon's moov uuid with CMT1 (IFD0) and CMT2 (Exif IFD at a TIFF root). */
export function cr3MetaUuid(): Uint8Array {
  const cmt1 = new Uint8Array(
    buildTiff({
      ifd0: [
        { tag: 0x010f, type: 2, value: 'Canon' },
        { tag: 0x0110, type: 2, value: 'Canon EOS R5' },
        { tag: 0x0112, type: 3, value: 1 },
      ],
    }),
  );
  // CMT2 is the Exif IFD as a standalone TIFF — tags live at its root.
  const cmt2 = new Uint8Array(
    buildTiff({
      ifd0: [
        { tag: 0x920a, type: 5, value: [35, 1] },
        { tag: 0xa405, type: 3, value: 35 },
        { tag: 0x8827, type: 3, value: 200 }, // ISO
      ],
    }),
  );
  return bmffBox('uuid', hexBytes(CANON_UUID), bmffBox('CMT1', cmt1), bmffBox('CMT2', cmt2));
}
