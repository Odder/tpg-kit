import { describe, it, expect } from 'vitest';
import exifr from 'exifr';
import { heifExifTiff, jxlExifTiff, webpExifTiff } from './bmff';
import { readPhotoExif } from './exif';
import { enc, concatBytes, u32be, bmffBox, toBuffer, phoneExifTiff, heifFixture } from './photo-fixtures';

const IPHONE_TIFF = phoneExifTiff({ model: 'iPhone 17 Pro', focal35: 14 });

describe('HEIF/AVIF EXIF', () => {
  it('exifr alone rejects an iOS 18+ HEIC — the reason bmff.ts exists', async () => {
    await expect(exifr.parse(heifFixture({ tiff: IPHONE_TIFF }))).rejects.toThrow();
  });

  it('pulls the TIFF out of the Exif item', () => {
    const tiff = heifExifTiff(toBuffer(heifFixture({ tiff: IPHONE_TIFF })));
    expect(new Uint8Array(tiff!)).toEqual(IPHONE_TIFF);
  });

  it('follows iloc into idat (construction method 1)', () => {
    const tiff = heifExifTiff(toBuffer(heifFixture({ tiff: IPHONE_TIFF, inIdat: true })));
    expect(new Uint8Array(tiff!)).toEqual(IPHONE_TIFF);
  });

  it('readPhotoExif reads an iPhone HEIC end to end', async () => {
    const exif = await readPhotoExif(new File([heifFixture({ tiff: IPHONE_TIFF })], 'IMG_15445.HEIC'));
    expect(exif).toMatchObject({ make: 'Apple', model: 'iPhone 17 Pro', focalLength35mm: 14, orientation: 1 });
    expect(exif!.focalLengthMm).toBeCloseTo(2.22);
  });

  it('reads AVIF the same way', async () => {
    const avif = heifFixture({ tiff: IPHONE_TIFF, brands: ['avif', 'mif1', 'miaf', 'MA1B'] });
    const exif = await readPhotoExif(new File([avif], 'photo.avif'));
    expect(exif).toMatchObject({ model: 'iPhone 17 Pro', focalLength35mm: 14 });
  });

  it('returns null when the file has no Exif item', () => {
    const file = concatBytes(bmffBox('ftyp', enc.encode('heic'), u32be(0), enc.encode('mif1heic')), bmffBox('mdat'));
    expect(heifExifTiff(toBuffer(file))).toBeNull();
  });
});

describe('JPEG XL and WebP EXIF', () => {
  const tiff = phoneExifTiff({ model: 'iPhone 16 Pro', focal35: 24, orientation: 6 });

  it('reads the Exif box of a JPEG XL container', async () => {
    const jxl = concatBytes(
      bmffBox('JXL ', new Uint8Array([0x0d, 0x0a, 0x87, 0x0a])),
      bmffBox('ftyp', enc.encode('jxl '), u32be(0), enc.encode('jxl ')),
      bmffBox('Exif', u32be(0), tiff),
      bmffBox('jxlc', new Uint8Array([0xff, 0x0a, 1, 2, 3])),
    );
    expect(new Uint8Array(jxlExifTiff(toBuffer(jxl))!)).toEqual(tiff);
    const exif = await readPhotoExif(new File([jxl], 'photo.jxl'));
    expect(exif).toMatchObject({ model: 'iPhone 16 Pro', focalLength35mm: 24, orientation: 6 });
  });

  it('reads the EXIF chunk of a WebP, bare or behind "Exif\\0\\0", past odd-sized chunks', async () => {
    const chunk = (type: string, data: Uint8Array) => {
      const size = new Uint8Array(4);
      new DataView(size.buffer).setUint32(0, data.length, true);
      return concatBytes(enc.encode(type), size, data, data.length & 1 ? new Uint8Array(1) : new Uint8Array(0));
    };
    for (const exifData of [tiff, concatBytes(enc.encode('Exif\0\0'), tiff)]) {
      const body = concatBytes(enc.encode('WEBP'), chunk('VP8X', new Uint8Array(10)), chunk('ICCP', new Uint8Array(3)), chunk('EXIF', exifData));
      const size = new Uint8Array(4);
      new DataView(size.buffer).setUint32(0, body.length, true);
      const webp = concatBytes(enc.encode('RIFF'), size, body);
      expect(new Uint8Array(webpExifTiff(toBuffer(webp))!)).toEqual(tiff);
      const exif = await readPhotoExif(new File([webp], 'photo.webp'));
      expect(exif).toMatchObject({ model: 'iPhone 16 Pro', focalLength35mm: 24 });
    }
  });
});
