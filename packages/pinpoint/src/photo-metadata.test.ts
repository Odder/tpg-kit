import { describe, it, expect, beforeAll } from 'vitest';
import { readAllMetadata, toGroups, formatMetadataValue, metadataReport } from './photo-metadata';
import { enc, concatBytes, u32be, bmffBox, makeJpeg, phoneExifTiff, heifFixture, cr3MetaUuid } from './photo-fixtures';

// exifr reads Blobs through FileReader, which browsers have and Node doesn't.
beforeAll(() => {
  if (typeof (globalThis as Record<string, unknown>).FileReader !== 'undefined') return;
  (globalThis as Record<string, unknown>).FileReader = class {
    result: ArrayBuffer | null = null;
    onloadend: (() => void) | null = null;
    onerror: ((e: unknown) => void) | null = null;
    readAsArrayBuffer(blob: Blob) {
      blob.arrayBuffer().then(
        (r) => {
          this.result = r;
          this.onloadend?.();
        },
        (e) => this.onerror?.(e),
      );
    }
  };
});

describe('formatMetadataValue', () => {
  it('writes the photographic values the way photographers read them', () => {
    expect(formatMetadataValue('ExposureTime', 0.000149009)).toBe('1/6711 s');
    expect(formatMetadataValue('ExposureTime', 2)).toBe('2 s');
    expect(formatMetadataValue('FNumber', 1.7799999713880652)).toBe('f/1.78');
    expect(formatMetadataValue('FocalLength', 6.764999866370901)).toBe('6.765 mm');
    expect(formatMetadataValue('FocalLengthIn35mmFormat', 24)).toBe('24 mm');
    expect(formatMetadataValue('GPSImgDirection', 176.26000214523222)).toBe('176.26°');
    expect(formatMetadataValue('latitude', 36.51638333333333)).toBe('36.516383°');
  });

  it('shows dates as the camera wrote them (wall clock, no zone shift)', () => {
    expect(formatMetadataValue('DateTimeOriginal', new Date(2026, 7, 8, 9, 2, 11))).toBe('2026-08-08 09:02:11');
  });

  it('keeps short binary tags readable and summarises long ones', () => {
    expect(formatMetadataValue('ComponentsConfiguration', new Uint8Array([1, 2, 3, 0]))).toBe('1, 2, 3, 0');
    expect(formatMetadataValue('SubjectArea', new Uint16Array([2849, 2140, 3213, 1842]))).toBe('2849, 2140, 3213, 1842');
    expect(formatMetadataValue('ThumbnailData', new Uint8Array(15551))).toBe('‹15,551 bytes›');
  });

  it('flattens arrays and trims float noise', () => {
    expect(formatMetadataValue('GPSLatitude', [36, 30, 58.98])).toBe('36, 30, 58.98');
    expect(formatMetadataValue('BrightnessValue', 10.297395471056495)).toBe('10.2974');
    expect(formatMetadataValue('Software', '  26.4.2  ')).toBe('26.4.2');
    expect(formatMetadataValue('Region', { a: 1 })).toBe('{"a":1}');
  });
});

describe('toGroups', () => {
  const raw = {
    ifd1: { ImageWidth: 160, Compression: 6 },
    gps: { latitude: 36.5, GPSImgDirection: 176.26 },
    crs: { HasCrop: 'True', CropLeft: 0.1 },
    exif: { FocalLengthIn35mmFormat: 24, ISO: 80, 42005: 7 },
    xmlns: { crs: 'http://ns.adobe.com/camera-raw-settings/1.0/' },
    ifd0: { Make: 'Apple', Model: 'iPhone 16 Pro', Empty: '' },
    ihdr: { ImageWidth: 1255 },
  };

  it('orders blocks for reading and drops exifr bookkeeping', () => {
    expect(toGroups(raw).map((g) => g.id)).toEqual(['ifd0', 'exif', 'gps', 'crs', 'ifd1', 'ihdr']);
  });

  it('labels XMP namespaces, collapses secondary blocks and notes GPS is reference-only', () => {
    const groups = Object.fromEntries(toGroups(raw).map((g) => [g.id, g]));
    expect(groups.crs.label).toBe('XMP · crs');
    expect(groups.ifd1.collapsed).toBe(true);
    expect(groups.ifd0.collapsed).toBeUndefined();
    expect(groups.gps.note).toMatch(/Never used in the solve/);
  });

  it("marks the tags Pinpoint reads — but not the thumbnail's or PNG header's look-alikes", () => {
    const used = toGroups(raw).flatMap((g) => g.entries.filter((e) => e.used).map((e) => `${g.id}.${e.tag}`));
    expect(used).toEqual(['ifd0.Make', 'ifd0.Model', 'exif.FocalLengthIn35mmFormat', 'crs.HasCrop', 'crs.CropLeft']);
  });

  it('names unknown numeric tags by hex id and skips empty values', () => {
    const exif = toGroups(raw).find((g) => g.id === 'exif')!;
    expect(exif.entries.map((e) => e.tag)).toContain('0xa415');
    expect(
      toGroups(raw)
        .find((g) => g.id === 'ifd0')!
        .entries.map((e) => e.tag),
    ).toEqual(['Make', 'Model']);
  });
});

describe('readAllMetadata', () => {
  it('reads an iOS 18+ HEIC through the container workaround', async () => {
    const heic = heifFixture({ tiff: phoneExifTiff({ model: 'iPhone 17 Pro', focal35: 14 }) });
    const groups = await readAllMetadata(new File([heic], 'IMG_15445.HEIC'));
    const ifd0 = groups.find((g) => g.id === 'ifd0')!;
    const exif = groups.find((g) => g.id === 'exif')!;
    expect(ifd0.entries).toContainEqual({ tag: 'Model', value: 'iPhone 17 Pro', used: true });
    expect(exif.entries).toContainEqual({ tag: 'FocalLengthIn35mmFormat', value: '14 mm', used: true });
  });

  it("names a CR3's CMT2 tags, which exifr only sees as numbers", async () => {
    const cr3 = concatBytes(bmffBox('ftyp', enc.encode('crx '), u32be(0), enc.encode('crx isom')), bmffBox('moov', cr3MetaUuid()));
    const groups = await readAllMetadata(new File([cr3], 'IMG_0001.CR3'));
    const exif = groups.find((g) => g.id === 'exif')!;
    expect(exif.entries).toContainEqual({ tag: 'FocalLength', value: '35 mm', used: true });
    expect(exif.entries).toContainEqual({ tag: 'ISO', value: '200' });
    expect(groups.find((g) => g.id === 'ifd0')!.entries).toContainEqual({ tag: 'Model', value: 'Canon EOS R5', used: true });
  });

  it('reads EXIF and XMP side by side from a JPEG', async () => {
    const xmp =
      '<x:xmpmeta xmlns:x="adobe:ns:meta/"><rdf:RDF xmlns:rdf="http://www.w3.org/1999/02/22-rdf-syntax-ns#">' +
      '<rdf:Description rdf:about="" xmlns:crs="http://ns.adobe.com/camera-raw-settings/1.0/" crs:HasCrop="True" crs:CropLeft="0.1"/>' +
      '</rdf:RDF></x:xmpmeta>';
    const jpeg = makeJpeg({
      width: 4032,
      height: 3024,
      app1: [
        concatBytes(enc.encode('Exif\0\0'), phoneExifTiff({ model: 'iPhone 16 Pro', focal35: 24 })),
        concatBytes(enc.encode('http://ns.adobe.com/xap/1.0/\0'), enc.encode(xmp)),
      ],
    });
    const groups = await readAllMetadata(new File([jpeg], 'export.jpg'));
    expect(groups.map((g) => g.id)).toEqual(['ifd0', 'exif', 'crs']);
    expect(groups[2].entries).toContainEqual({ tag: 'HasCrop', value: 'true', used: true });
  });

  it("falls back to a RAW's embedded preview when the file itself has nothing", async () => {
    const bare = concatBytes(bmffBox('ftyp', enc.encode('heic'), u32be(0), enc.encode('mif1heic')), bmffBox('mdat'));
    const preview = new File([heifFixture({ tiff: phoneExifTiff({ model: 'X-T4', focal35: 24 }) })], 'preview');
    const groups = await readAllMetadata(new File([bare], 'DSCF0001.RAF'), { blob: preview, label: 'embedded preview' });
    expect(groups.find((g) => g.id === 'ifd0')!.entries).toContainEqual({ tag: 'Model', value: 'X-T4', used: true });
    expect(groups.every((g) => g.note?.startsWith('From the embedded preview'))).toBe(true);
  });

  it('returns nothing for a file without metadata', async () => {
    const png = concatBytes(new Uint8Array([0x89]), enc.encode('PNG\r\n\x1a\n'), new Uint8Array(32));
    expect(await readAllMetadata(new File([png], 'screenshot.png'))).toEqual([]);
  });
});

describe('metadataReport', () => {
  it('lines tags up under their group headings', () => {
    const text = metadataReport(
      ['IMG_1.HEIC'],
      [
        {
          id: 'ifd0',
          label: 'Camera & image',
          entries: [
            { tag: 'Make', value: 'Apple' },
            { tag: 'Orientation', value: '1' },
          ],
        },
        { id: 'gps', label: 'Location (GPS)', note: 'Reference only.', entries: [{ tag: 'latitude', value: '36.5°' }] },
      ],
    );
    expect(text).toBe(
      [
        'IMG_1.HEIC',
        '',
        '== Camera & image ==',
        'Make         Apple',
        'Orientation  1',
        '',
        '== Location (GPS) ==',
        'Reference only.',
        'latitude     36.5°',
      ].join('\n'),
    );
  });
});
