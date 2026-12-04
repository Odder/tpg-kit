/**
 * What kind of photo a file is — read from its first bytes, not its name or
 * MIME type (Windows hands RAW and HEIC files over with an empty type, and
 * photos get renamed in transit). The name only breaks one tie: a TIFF-shaped
 * file is a camera RAW when it carries a RAW extension.
 */

export type PhotoFormat =
  | 'jpeg'
  | 'png'
  | 'gif'
  | 'webp'
  | 'bmp'
  | 'avif'
  /** HEIC/HEIF — iPhones, Samsung, and the .HIF of Canon/Fuji/Sony bodies. */
  | 'heif'
  | 'jxl'
  | 'tiff'
  /** Any camera RAW (DNG included) — shown through its embedded JPEG preview. */
  | 'raw'
  | 'unknown';

/** Bytes `sniffPhotoFormat` needs (the longest ftyp brand list seen is ~60). */
export const SNIFF_BYTES = 256;

const RAW_EXTENSIONS = [
  'dng',
  'cr2',
  'cr3',
  'crw',
  'nef',
  'nrw',
  'arw',
  'srf',
  'sr2',
  'raf',
  'orf',
  'ori',
  'rw2',
  'rwl',
  'pef',
  'srw',
  '3fr',
  'iiq',
  'erf',
  'mef',
  'mos',
  'x3f',
];
const OTHER_EXTENSIONS = ['jpg', 'jpeg', 'jfif', 'png', 'gif', 'webp', 'bmp', 'avif', 'heic', 'heif', 'hif', 'jxl', 'tif', 'tiff'];

const RAW_NAME = new RegExp(`\\.(${RAW_EXTENSIONS.join('|')})$`, 'i');
const PHOTO_NAME = new RegExp(`\\.(${[...OTHER_EXTENSIONS, ...RAW_EXTENSIONS].join('|')})$`, 'i');

/** `accept` for photo pickers. `image/*` alone hides RAW/HEIC on desktop. */
export const PHOTO_ACCEPT = ['image/*', ...[...OTHER_EXTENSIONS, ...RAW_EXTENSIONS].map((e) => `.${e}`)].join(',');

/** Worth trying to open? (Picker/drop filter — the bytes decide the rest.) */
export function isPhotoCandidate(file: { name: string; type: string }): boolean {
  return file.type.startsWith('image/') || PHOTO_NAME.test(file.name);
}

const ascii = (b: Uint8Array, at: number, len: number) => (at + len <= b.length ? String.fromCharCode(...b.subarray(at, at + len)) : '');

const HEIF_BRANDS = ['heic', 'heix', 'hevc', 'hevx', 'heim', 'heis', 'hevm', 'hevs'];

/** ISO-BMFF `ftyp` brands (major first), or null when there's no ftyp box. */
export function ftypBrands(b: Uint8Array): string[] | null {
  if (ascii(b, 4, 4) !== 'ftyp') return null;
  const size = ((b[0] << 24) | (b[1] << 16) | (b[2] << 8) | b[3]) >>> 0;
  const brands = [ascii(b, 8, 4)];
  for (let at = 16; at + 4 <= Math.min(size, b.length); at += 4) brands.push(ascii(b, at, 4));
  return brands;
}

export function sniffPhotoFormat(head: Uint8Array, fileName = ''): PhotoFormat {
  const b = head;
  if (b[0] === 0xff && b[1] === 0xd8 && b[2] === 0xff) return 'jpeg';
  if (b[0] === 0x89 && ascii(b, 1, 3) === 'PNG') return 'png';
  if (ascii(b, 0, 4) === 'GIF8') return 'gif';
  if (ascii(b, 0, 4) === 'RIFF' && ascii(b, 8, 4) === 'WEBP') return 'webp';
  if (b[0] === 0xff && b[1] === 0x0a) return 'jxl'; // bare codestream
  if (ascii(b, 4, 4) === 'JXL ') return 'jxl'; // container
  if (ascii(b, 0, 15) === 'FUJIFILMCCD-RAW') return 'raw';

  const brands = ftypBrands(b);
  if (brands) {
    const [major] = brands;
    if (major === 'crx ') return 'raw'; // Canon CR3
    if (major === 'avif' || major === 'avis') return 'avif';
    if (brands.some((x) => HEIF_BRANDS.includes(x))) return 'heif';
    if (brands.includes('avif') || brands.includes('avis')) return 'avif';
    if (brands.includes('mif1') || brands.includes('msf1')) return 'heif';
    return 'unknown'; // MP4, MOV, …
  }

  const ii = b[0] === 0x49 && b[1] === 0x49;
  const mm = b[0] === 0x4d && b[1] === 0x4d;
  if (ii || mm) {
    // Olympus (IIRO/IIRS/MMOR) and Panasonic (IIU\0) bend the TIFF magic.
    const magic = ascii(b, 2, 2);
    if (magic === 'RO' || magic === 'RS' || magic === 'OR' || (ii && b[2] === 0x55)) return 'raw';
    const tiff = ii ? b[2] === 42 && b[3] === 0 : b[2] === 0 && b[3] === 42;
    if (tiff) {
      if (RAW_NAME.test(fileName) || ascii(b, 8, 2) === 'CR') return 'raw';
      return 'tiff';
    }
  }
  if (b[0] === 0x42 && b[1] === 0x4d) return 'bmp';
  // CRW (CIFF), X3F and friends have no shared magic — trust the extension.
  return RAW_NAME.test(fileName) ? 'raw' : 'unknown';
}

const FORMAT_LABELS: Record<Exclude<PhotoFormat, 'raw'>, string> = {
  jpeg: 'JPEG',
  png: 'PNG',
  gif: 'GIF',
  webp: 'WebP',
  bmp: 'BMP',
  avif: 'AVIF',
  heif: 'HEIC / HEIF',
  jxl: 'JPEG XL',
  tiff: 'TIFF',
  unknown: 'Unknown',
};

/** "HEIC / HEIF", "Camera RAW (.CR3)", … — for people, not code. */
export function formatLabel(format: PhotoFormat, fileName = ''): string {
  if (format !== 'raw') return FORMAT_LABELS[format];
  const ext = fileName.match(/\.([a-z0-9]+)$/i)?.[1];
  return ext ? `Camera RAW (.${ext.toUpperCase()})` : 'Camera RAW';
}

export async function readPhotoFormat(file: Blob & { name?: string }): Promise<PhotoFormat> {
  const head = new Uint8Array(await file.slice(0, SNIFF_BYTES).arrayBuffer());
  return sniffPhotoFormat(head, file.name ?? '');
}
