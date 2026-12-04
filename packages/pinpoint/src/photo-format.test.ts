import { describe, it, expect } from 'vitest';
import { sniffPhotoFormat, ftypBrands, isPhotoCandidate, PHOTO_ACCEPT } from './photo-format';
import { enc, concatBytes, u32be, bmffBox } from './photo-fixtures';

const bytes = (...parts: (number[] | string)[]) => concatBytes(...parts.map((p) => (typeof p === 'string' ? enc.encode(p) : new Uint8Array(p))));
const ftyp = (major: string, ...compatible: string[]) => bmffBox('ftyp', enc.encode(major), u32be(0), enc.encode(compatible.join('')));

/** The first bytes of the reported iPhone 16/17 Pro HEICs (iOS 18+, HDR gain map). */
const IOS18_HEIC = ftyp('heic', 'mif1', 'MiHB', 'syn1', 'heix', 'MiHE', 'MiPr', 'miaf', 'heic', 'tmap');

describe('sniffPhotoFormat', () => {
  it('recognises the browser formats by their magic bytes', () => {
    expect(sniffPhotoFormat(bytes([0xff, 0xd8, 0xff, 0xe1]))).toBe('jpeg');
    expect(sniffPhotoFormat(bytes([0x89], 'PNG\r\n'))).toBe('png');
    expect(sniffPhotoFormat(bytes('GIF89a'))).toBe('gif');
    expect(sniffPhotoFormat(bytes('RIFF', [0, 0, 0, 0], 'WEBPVP8 '))).toBe('webp');
    expect(sniffPhotoFormat(bytes('BM', [0, 0, 0, 0]))).toBe('bmp');
  });

  it('reads iOS 18+ HEICs, whose 52-byte ftyp exifr rejects', () => {
    expect(IOS18_HEIC.length).toBe(52);
    expect(sniffPhotoFormat(IOS18_HEIC)).toBe('heif');
    expect(ftypBrands(IOS18_HEIC)).toContain('tmap');
  });

  it('tells HEIF from AVIF, even though both carry mif1', () => {
    expect(sniffPhotoFormat(ftyp('mif1', 'mif1', 'heic'))).toBe('heif'); // Samsung-style
    expect(sniffPhotoFormat(ftyp('heix', 'mif1', 'heix'))).toBe('heif'); // Canon/Fuji .HIF (10-bit)
    expect(sniffPhotoFormat(ftyp('avif', 'mif1', 'miaf', 'MA1B'))).toBe('avif');
    expect(sniffPhotoFormat(ftyp('mif1', 'mif1', 'miaf', 'avif'))).toBe('avif');
    expect(sniffPhotoFormat(ftyp('isom', 'isom', 'mp41'))).toBe('unknown'); // a video
  });

  it('recognises JPEG XL as a bare codestream and in its container', () => {
    expect(sniffPhotoFormat(bytes([0xff, 0x0a, 0xfa]))).toBe('jxl');
    expect(sniffPhotoFormat(bytes([0, 0, 0, 0x0c], 'JXL ', [0x0d, 0x0a, 0x87, 0x0a]))).toBe('jxl');
  });

  it('finds camera RAWs by their own magic', () => {
    expect(sniffPhotoFormat(ftyp('crx ', 'crx ', 'isom'))).toBe('raw'); // CR3
    expect(sniffPhotoFormat(bytes('FUJIFILMCCD-RAW 0201'))).toBe('raw');
    expect(sniffPhotoFormat(bytes('IIRO', [8, 0, 0, 0]))).toBe('raw'); // Olympus ORF
    expect(sniffPhotoFormat(bytes('MMOR', [0, 0, 0, 8]))).toBe('raw');
    expect(sniffPhotoFormat(bytes('IIU', [0, 0x18, 0, 0, 0]))).toBe('raw'); // Panasonic RW2
    expect(sniffPhotoFormat(bytes('II*', [0, 0x10, 0, 0, 0], 'CR', [2, 0]))).toBe('raw'); // CR2
  });

  it('splits TIFF-shaped files into TIFF vs RAW by extension (DNG, NEF, ARW, PEF…)', () => {
    const tiffLE = bytes('II*', [0, 8, 0, 0, 0]);
    const tiffBE = bytes('MM', [0, 42, 0, 0, 0, 8]);
    expect(sniffPhotoFormat(tiffLE, 'scan.tif')).toBe('tiff');
    expect(sniffPhotoFormat(tiffBE, 'export.TIFF')).toBe('tiff');
    expect(sniffPhotoFormat(tiffBE, 'IMG_1361.DNG')).toBe('raw'); // iPhone ProRAW
    expect(sniffPhotoFormat(tiffLE, 'DSC_0750.NEF')).toBe('raw');
    expect(sniffPhotoFormat(tiffLE, 'DSC06674.ARW')).toBe('raw');
    expect(sniffPhotoFormat(tiffLE, 'IMGP9854.PEF')).toBe('raw');
    expect(sniffPhotoFormat(tiffLE)).toBe('tiff');
  });

  it('trusts the bytes over the name (a HEIC renamed .jpg is still a HEIC)', () => {
    expect(sniffPhotoFormat(IOS18_HEIC, 'IMG_15445.jpg')).toBe('heif');
    expect(sniffPhotoFormat(bytes([0xff, 0xd8, 0xff, 0xe0]), 'photo.heic')).toBe('jpeg');
    expect(sniffPhotoFormat(bytes('FOVb'), 'SDIM0001.X3F')).toBe('raw');
    expect(sniffPhotoFormat(bytes('hello'), 'notes.txt')).toBe('unknown');
  });
});

describe('picker filter', () => {
  it('takes RAW and HEIC files that arrive with no MIME type (Windows)', () => {
    expect(isPhotoCandidate({ name: 'IMG_15445.HEIC', type: '' })).toBe(true);
    expect(isPhotoCandidate({ name: 'DSC_0750.NEF', type: '' })).toBe(true);
    expect(isPhotoCandidate({ name: 'IMG_0001.dng', type: '' })).toBe(true);
    expect(isPhotoCandidate({ name: 'scan.tiff', type: '' })).toBe(true);
    expect(isPhotoCandidate({ name: 'anything', type: 'image/x-sony-arw' })).toBe(true);
    expect(isPhotoCandidate({ name: 'notes.txt', type: 'text/plain' })).toBe(false);
  });

  it('offers the extensions to the file dialog', () => {
    for (const ext of ['.heic', '.hif', '.avif', '.jxl', '.tif', '.dng', '.cr3', '.nef', '.arw', '.raf']) {
      expect(PHOTO_ACCEPT.split(',')).toContain(ext);
    }
  });
});
