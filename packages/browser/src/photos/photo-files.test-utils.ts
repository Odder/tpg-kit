// Synthetic photo files for ./photos' equivalence cases: structurally real JPEG, TIFF, PNG, HEIF,
// JPEG XL, AVIF and camera-RAW bytes (markers, IFDs, boxes) with made-up cameras, nobody's photo.
// Built here rather than taken from @tpg-kit/pinpoint's photo-fixtures.ts, which isn't exported.

const enc = new TextEncoder();

export function concat(...parts: Uint8Array[]): Uint8Array<ArrayBuffer> {
  const out = new Uint8Array(parts.reduce((s, p) => s + p.length, 0));
  let at = 0;
  for (const p of parts) {
    out.set(p, at);
    at += p.length;
  }
  return out;
}

const u16be = (v: number) => new Uint8Array([(v >> 8) & 0xff, v & 0xff]);
const u32be = (v: number) => new Uint8Array([(v >>> 24) & 0xff, (v >> 16) & 0xff, (v >> 8) & 0xff, v & 0xff]);

// ── TIFF (little-endian, one IFD0 and an optional Exif IFD) ─────────────────

export interface TiffEntry {
  tag: number;
  /** 2 ASCII, 3 SHORT, 4 LONG, 5 RATIONAL */
  type: 2 | 3 | 4 | 5;
  value: number | string | [number, number];
}

export function buildTiff(ifd0: TiffEntry[], exif?: TiffEntry[], tail?: Uint8Array): Uint8Array<ArrayBuffer> {
  const entries0 = [...ifd0, ...(exif ? [{ tag: 0x8769, type: 4 as const, value: 0 }] : [])].sort((a, b) => a.tag - b.tag);
  const entries1 = exif ? [...exif].sort((a, b) => a.tag - b.tag) : [];
  const size0 = 2 + entries0.length * 12 + 4;
  const exifAt = 8 + size0;
  let dataAt = exifAt + (exif ? 2 + entries1.length * 12 + 4 : 0);
  const extra = new Map<TiffEntry, { at: number; bytes: Uint8Array }>();
  for (const e of [...entries0, ...entries1]) {
    let bytes: Uint8Array | null = null;
    if (e.type === 2) {
      const b = enc.encode(`${e.value}\0`);
      if (b.length > 4) bytes = b;
    } else if (e.type === 5) {
      const [n, d] = e.value as [number, number];
      bytes = new Uint8Array(8);
      new DataView(bytes.buffer).setUint32(0, n, true);
      new DataView(bytes.buffer).setUint32(4, d, true);
    }
    if (bytes) {
      extra.set(e, { at: dataAt, bytes });
      dataAt += bytes.length;
    }
  }
  const out = new Uint8Array(dataAt + (tail?.length ?? 0));
  const v = new DataView(out.buffer);
  out.set([0x49, 0x49, 42, 0], 0);
  v.setUint32(4, 8, true);
  const write = (at: number, list: TiffEntry[]) => {
    v.setUint16(at, list.length, true);
    list.forEach((e, i) => {
      const p = at + 2 + i * 12;
      v.setUint16(p, e.tag, true);
      v.setUint16(p + 2, e.type, true);
      v.setUint32(p + 4, e.type === 2 ? String(e.value).length + 1 : 1, true);
      const x = extra.get(e);
      if (x) v.setUint32(p + 8, x.at, true);
      else if (e.tag === 0x8769) v.setUint32(p + 8, exifAt, true);
      else if (e.type === 2) out.set(enc.encode(`${e.value}\0`), p + 8);
      else if (e.type === 3) v.setUint16(p + 8, e.value as number, true);
      else v.setUint32(p + 8, e.value as number, true);
    });
    v.setUint32(at + 2 + list.length * 12, 0, true);
  };
  write(8, entries0);
  if (exif) write(exifAt, entries1);
  for (const { at, bytes } of extra.values()) out.set(bytes, at);
  if (tail) out.set(tail, dataAt);
  return out;
}

/** A camera's EXIF: make, model, orientation, and the focal lengths the FOV maths reads. */
export function cameraTiff(opts: { make: string; model: string; orientation?: number; focalMm?: number; focal35?: number }, tail?: Uint8Array) {
  const ifd0: TiffEntry[] = [
    { tag: 0x010f, type: 2, value: opts.make },
    { tag: 0x0110, type: 2, value: opts.model },
  ];
  if (opts.orientation !== undefined) ifd0.push({ tag: 0x0112, type: 3, value: opts.orientation });
  const exif: TiffEntry[] = [];
  if (opts.focalMm !== undefined) exif.push({ tag: 0x920a, type: 5, value: [Math.round(opts.focalMm * 100), 100] });
  if (opts.focal35 !== undefined) exif.push({ tag: 0xa405, type: 3, value: opts.focal35 });
  return buildTiff(ifd0, exif.length ? exif : undefined, tail);
}

// ── JPEG ────────────────────────────────────────────────────────────────────

/** A structurally complete baseline JPEG (not meant to be decoded), with an optional EXIF APP1. */
export function makeJpeg(width: number, height: number, exifTiff?: Uint8Array, components = 3): Uint8Array<ArrayBuffer> {
  const seg = (marker: number, payload: Uint8Array) => concat(new Uint8Array([0xff, marker]), u16be(payload.length + 2), payload);
  const comps = Array.from({ length: components }, (_, i) => [i + 1, 0x11, 0]).flat();
  return concat(
    new Uint8Array([0xff, 0xd8]),
    ...(exifTiff ? [seg(0xe1, concat(enc.encode('Exif\0\0'), exifTiff))] : []),
    seg(0xdb, new Uint8Array(65)),
    seg(0xc0, new Uint8Array([8, ...u16be(height), ...u16be(width), components, ...comps])),
    seg(0xc4, new Uint8Array([0x00, 1, ...new Array(15).fill(0), 0])),
    seg(0xda, new Uint8Array([components, ...Array.from({ length: components }, (_, i) => [i + 1, 0]).flat(), 0, 63, 0])),
    new Uint8Array([0x12, 0xff, 0x00, 0x34, 0xff, 0xd0, 0x56]),
    new Uint8Array([0xff, 0xd9]),
  );
}

/** A JPEG's size from its SOF0–2 marker, or null. */
export function jpegSize(b: Uint8Array): { width: number; height: number } | null {
  for (let i = 2; i + 8 < b.length; i++) {
    if (b[i] === 0xff && b[i + 1] >= 0xc0 && b[i + 1] <= 0xc2) return { height: (b[i + 5] << 8) | b[i + 6], width: (b[i + 7] << 8) | b[i + 8] };
  }
  return null;
}

// ── Other formats ───────────────────────────────────────────────────────────

export function makePng(width: number, height: number): Uint8Array<ArrayBuffer> {
  const chunk = (type: string, data: Uint8Array) => concat(u32be(data.length), enc.encode(type), data, u32be(0));
  return concat(
    new Uint8Array([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]),
    chunk('IHDR', concat(u32be(width), u32be(height), new Uint8Array([8, 6, 0, 0, 0]))),
    chunk('IEND', new Uint8Array(0)),
  );
}

const box = (type: string, ...parts: Uint8Array[]) => {
  const payload = concat(...parts);
  return concat(u32be(8 + payload.length), enc.encode(type), payload);
};
const infe = (id: number, type: string) => box('infe', u32be(0x02000000), u16be(id), u16be(0), enc.encode(type), new Uint8Array([0]));

/** A HEIF laid out like a phone's: ftyp, an image item and an Exif item in mdat, found through iloc. */
export function makeHeif(exifTiff: Uint8Array | null, brands = ['heic', 'mif1', 'miaf', 'heic']): Uint8Array<ArrayBuffer> {
  const [major, ...compatible] = brands;
  const ftyp = box('ftyp', enc.encode(major), u32be(0), enc.encode(compatible.join('')));
  if (!exifTiff) return concat(ftyp, box('mdat', new Uint8Array(48)));
  const payload = concat(u32be(6), enc.encode('Exif\0\0'), exifTiff);
  const assemble = (offset: number) => {
    const iloc = box(
      'iloc',
      u32be(0x01000000),
      new Uint8Array([0x44, 0x00]),
      u16be(1),
      u16be(2),
      u16be(0),
      u16be(0),
      u16be(1),
      u32be(offset),
      u32be(payload.length),
    );
    const meta = box(
      'meta',
      u32be(0),
      box('hdlr', u32be(0), u32be(0), enc.encode('pict'), new Uint8Array(13)),
      box('pitm', u32be(0), u16be(1)),
      box('iinf', u32be(0), u16be(2), infe(1, 'hvc1'), infe(2, 'Exif')),
      iloc,
    );
    return concat(ftyp, meta, box('mdat', new Uint8Array(32), payload));
  };
  const dry = assemble(0);
  return assemble(dry.length - payload.length);
}

export const makeAvif = () => concat(box('ftyp', enc.encode('avif'), u32be(0), enc.encode('avifmif1miaf')), box('mdat', new Uint8Array(24)));
export const makeJxl = (n: number) =>
  concat(
    new Uint8Array([0xff, 0x0a]),
    new Uint8Array(n).map((_, i) => (i * 7 + 3) & 0xff),
  );
export const makeGif = () => concat(enc.encode('GIF89a'), new Uint8Array([4, 0, 3, 0, 0, 0, 0]), new Uint8Array([0x3b]));
