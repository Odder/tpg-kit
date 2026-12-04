// applyOrientation, the canvas half of the raw preview's orientation. @tpg-kit/pinpoint has the
// rest, orientationTransform included.

import { orientationTransform } from '@tpg-kit/pinpoint';

/**
 * Bake an EXIF orientation into the pixels, for images whose own bytes don't
 * carry one (RAW previews, decoded TIFFs) — otherwise portrait shots would
 * display sideways. Browser-only.
 */
export async function applyOrientation(blob: Blob, orientation: number | undefined): Promise<Blob> {
  if (!orientation || orientation < 2 || orientation > 8) return blob;
  if (typeof createImageBitmap === 'undefined') return blob;
  const bitmap = await createImageBitmap(blob);
  const t = orientationTransform(orientation, bitmap.width, bitmap.height);
  if (!t) {
    bitmap.close();
    return blob;
  }
  const canvas = document.createElement('canvas');
  canvas.width = t.width;
  canvas.height = t.height;
  const ctx = canvas.getContext('2d');
  if (!ctx) {
    bitmap.close();
    return blob;
  }
  ctx.setTransform(...t.matrix);
  ctx.drawImage(bitmap, 0, 0);
  bitmap.close();
  return await new Promise<Blob>((resolve) => canvas.toBlob((out) => resolve(out ?? blob), 'image/jpeg', 0.95));
}
