import { describe, it, expect } from 'vitest';
import exifr from 'exifr';
import { findEmbeddedJpegs, pickPreview, extractRawPreview, extractCr3MetadataTiffs, orientationTransform } from './raw-preview';
import { readPhotoExif, mergeExif } from './exif';
import { enc, concatBytes, u32be, u16be, hexBytes, bmffBox, toBuffer, makeJpeg, buildTiff, cr3MetaUuid, PRVW_UUID } from './photo-fixtures';

const FULL = makeJpeg({ width: 6000, height: 4000 });
const THUMB = makeJpeg({ width: 160, height: 120 });
const junk = (n: number, seed = 7) => Uint8Array.from({ length: n }, (_, i) => (i * seed + 13) & 0xff);

const cr2Fixture = () =>
  buildTiff({
    cr2: true,
    ifd0: [
      { tag: 0x010f, type: 2, value: 'Canon' },
      { tag: 0x0110, type: 2, value: 'Canon EOS 80D' },
      { tag: 0x0112, type: 3, value: 6 }, // portrait orientation
    ],
    exif: [
      { tag: 0x920a, type: 5, value: [55, 1] }, // FocalLength
      { tag: 0xa405, type: 3, value: 88 }, // FocalLengthIn35mmFormat
    ],
    jpeg: FULL,
  });

// ── CR3 (ISO-BMFF) ─────────────────────────────────────────────────────────

/** CR3: a ~1620px PRVW preview, then the full-size JPEG track and raw data in mdat. */
function cr3Fixture(): ArrayBuffer {
  const ftyp = bmffBox('ftyp', enc.encode('crx '), u32be(0), enc.encode('crx isom'));
  const prvwJpeg = makeJpeg({ width: 1620, height: 1080 });
  const prvw = bmffBox('uuid', hexBytes(PRVW_UUID), bmffBox('PRVW', u32be(0), u16be(1), u16be(1620), u16be(1080), u16be(0), u32be(prvwJpeg.length), prvwJpeg));
  const mdat = bmffBox('mdat', THUMB, FULL, junk(4096));
  return toBuffer(concatBytes(ftyp, bmffBox('moov', cr3MetaUuid()), prvw, mdat));
}

// ── Tests ──────────────────────────────────────────────────────────────────

describe('embedded JPEG scan', () => {
  it('finds every decodable JPEG with its dimensions, through stuffing and restart markers', () => {
    const bytes = concatBytes(junk(300), THUMB, junk(500, 31), FULL, junk(200));
    const found = findEmbeddedJpegs(bytes);
    expect(found.map((j) => [j.width, j.height])).toEqual([
      [160, 120],
      [6000, 4000],
    ]);
    const full = found[1];
    expect(bytes.slice(full.start, full.end)).toEqual(FULL);
  });

  it('skips lossless-JPEG raw data (SOF3, 14-bit) that shares the FF D8 FF signature', () => {
    const lossless = makeJpeg({ width: 8160, height: 6120, sof: 0xc3, precision: 14 });
    const found = findEmbeddedJpegs(concatBytes(FULL, lossless));
    expect(found).toHaveLength(1);
    expect(found[0].width).toBe(6000);
  });

  it('reads progressive JPEGs across their multiple scans', () => {
    const progressive = makeJpeg({ width: 4416, height: 2944, sof: 0xc2 });
    const found = findEmbeddedJpegs(concatBytes(junk(64), progressive));
    expect(found).toHaveLength(1);
    expect(found[0].end - found[0].start).toBe(progressive.length);
  });

  it("doesn't report the thumbnail nested inside a preview's own EXIF", () => {
    const withThumb = makeJpeg({ width: 4416, height: 2944, app1: concatBytes(enc.encode('Exif\0\0'), THUMB) });
    const found = findEmbeddedJpegs(withThumb);
    expect(found.map((j) => j.width)).toEqual([4416]);
  });

  it('ignores truncated JPEGs', () => {
    expect(findEmbeddedJpegs(FULL.slice(0, FULL.length - 4))).toEqual([]);
  });

  it('prefers colour over a larger greyscale mask, then the most pixels', () => {
    const colour = { start: 0, end: 1, width: 4032, height: 3024, components: 3 };
    const mask = { start: 0, end: 1, width: 8000, height: 6000, components: 1 };
    const small = { start: 0, end: 1, width: 1620, height: 1080, components: 3 };
    expect(pickPreview([mask, small, colour])).toBe(colour);
    expect(pickPreview([mask])).toBe(mask);
    expect(pickPreview([])).toBeNull();
  });
});

describe('camera RAW previews', () => {
  it('extracts the full-size JPEG strip from a CR2', async () => {
    const preview = await extractRawPreview(new File([new Uint8Array(cr2Fixture())], 'test.cr2'));
    expect(new Uint8Array(await preview!.arrayBuffer())).toEqual(FULL);
  });

  it('picks the full-size track over the PRVW preview in a CR3', async () => {
    const preview = await extractRawPreview(new File([new Uint8Array(cr3Fixture())], 'test.cr3'));
    expect(new Uint8Array(await preview!.arrayBuffer())).toEqual(FULL);
  });

  it('works on containers it knows nothing about (RAF header, ORF magic, …)', async () => {
    const raf = concatBytes(enc.encode('FUJIFILMCCD-RAW 0201FF383501'), junk(100), FULL, junk(9000));
    const preview = await extractRawPreview(new File([raf], 'DSCF0001.RAF'));
    expect(new Uint8Array(await preview!.arrayBuffer())).toEqual(FULL);
  });

  it('returns null when only a thumbnail is inside', async () => {
    const noStrips = buildTiff({ cr2: true, ifd0: [{ tag: 0x010f, type: 2, value: 'Canon' }], jpeg: THUMB });
    expect(await extractRawPreview(new File([new Uint8Array(noStrips)], 'x.cr2'))).toBeNull();
  });

  it('reads CR2 EXIF through the TIFF structure (make, model, focal, orientation)', async () => {
    const data = await exifr.parse(cr2Fixture(), {
      tiff: true,
      exif: true,
      translateValues: false,
      reviveValues: true,
    });
    expect(data.Make).toBe('Canon');
    expect(data.Model).toBe('Canon EOS 80D');
    expect(data.Orientation).toBe(6);
    expect(data.FocalLength).toBe(55);
    expect(data.FocalLengthIn35mmFormat).toBe(88);
  });

  it('finds the CMT metadata TIFFs inside a CR3', () => {
    const { cmt1, cmt2 } = extractCr3MetadataTiffs(cr3Fixture());
    // Both start with a little-endian TIFF header.
    expect(new Uint8Array(cmt1!).slice(0, 2)).toEqual(new Uint8Array([0x49, 0x49]));
    expect(new Uint8Array(cmt2!).slice(0, 2)).toEqual(new Uint8Array([0x49, 0x49]));
  });

  it('readPhotoExif merges CR3 CMT1 + CMT2 (numeric Exif tag ids included), whatever the file is called', async () => {
    const exif = await readPhotoExif(new File([new Uint8Array(cr3Fixture())], 'download'));
    expect(exif!.make).toBe('Canon');
    expect(exif!.model).toBe('Canon EOS R5');
    expect(exif!.focalLengthMm).toBe(35); // 0x920a, numeric id path
    expect(exif!.focalLength35mm).toBe(35); // 0xa405
    expect(exif!.iso).toBe(200);
    expect(exif!.orientation).toBe(1);
  });

  it("mergeExif fills a RAW's gaps from its preview without overriding it", () => {
    const raw = { make: 'Panasonic', model: 'DC-G9', focalLengthMm: 40, focalLength35mm: undefined };
    const preview = { make: 'Panasonic', model: 'ignored', focalLength35mm: 80, exifImageWidth: 1920 };
    expect(mergeExif(raw, preview)).toEqual({
      make: 'Panasonic',
      model: 'DC-G9',
      focalLengthMm: 40,
      focalLength35mm: 80,
      exifImageWidth: 1920,
    });
    expect(mergeExif(null, preview)).toBe(preview);
    expect(mergeExif(raw, null)).toBe(raw);
  });
});

describe('orientationTransform', () => {
  const W = 400;
  const H = 300;
  const apply = (m: number[], [x, y]: [number, number]) => [m[0] * x + m[2] * y + m[4], m[1] * x + m[3] * y + m[5]];

  it('maps the image exactly onto the canvas for all eight orientations', () => {
    for (let o = 2; o <= 8; o++) {
      const t = orientationTransform(o, W, H)!;
      const corners = (
        [
          [0, 0],
          [W, 0],
          [0, H],
          [W, H],
        ] as [number, number][]
      ).map((c) => apply(t.matrix, c));
      const xs = corners.map((c) => c[0]).sort((a, b) => a - b);
      const ys = corners.map((c) => c[1]).sort((a, b) => a - b);
      expect([xs[0], xs[3], ys[0], ys[3]]).toEqual([0, t.width, 0, t.height]);
      expect(t.width === H).toBe(o >= 5); // 5–8 swap the axes
    }
  });

  it('rotates the right way: 6 = 90° clockwise, 8 = counter-clockwise, 3 = 180°', () => {
    // Where the photo's top-left corner lands on the canvas.
    expect(apply(orientationTransform(6, W, H)!.matrix, [0, 0])).toEqual([H, 0]);
    expect(apply(orientationTransform(8, W, H)!.matrix, [0, 0])).toEqual([0, W]);
    expect(apply(orientationTransform(3, W, H)!.matrix, [0, 0])).toEqual([W, H]);
    expect(apply(orientationTransform(2, W, H)!.matrix, [0, 0])).toEqual([W, 0]);
  });

  it('is a no-op for upright and unknown values', () => {
    expect(orientationTransform(1, W, H)).toBeNull();
    expect(orientationTransform(undefined, W, H)).toBeNull();
    expect(orientationTransform(9, W, H)).toBeNull();
  });
});
