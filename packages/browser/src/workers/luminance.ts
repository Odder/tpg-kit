// A star photo's pixels as linear luminance: the decoding step of @tpg-kit/sky's star worker
// (createSkyHandler's `decode`), which needs createImageBitmap and an OffscreenCanvas.

import { accumulateLuminance, createLumImage, type SkyPhoto } from '@tpg-kit/sky';

/**
 * The photo upright (as its EXIF orientation says), read through an OffscreenCanvas in strips of
 * 128 luminance rows, so its whole RGBA never exists at once.
 */
export async function decodeLuminance(blob: Blob): Promise<SkyPhoto> {
  const bitmap = await createImageBitmap(blob, { imageOrientation: 'from-image' } as ImageBitmapOptions);
  const W = bitmap.width,
    H = bitmap.height;
  const lum = createLumImage(W, H);
  const STRIP = lum.bin * 128;
  const canvas = new OffscreenCanvas(W, STRIP);
  const ctx = canvas.getContext('2d', { willReadFrequently: true })!;
  for (let y0 = 0; y0 < H; y0 += STRIP) {
    const rows = Math.min(STRIP, H - y0);
    ctx.clearRect(0, 0, W, STRIP);
    ctx.drawImage(bitmap, 0, -y0);
    accumulateLuminance(lum, ctx.getImageData(0, 0, W, rows).data, W, y0, rows);
  }
  bitmap.close();
  return { width: W, height: H, lum };
}
