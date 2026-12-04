// Runs the radius service off the main thread: building outlines, finding
// deadzones and cutting vector tiles never freezes the page.

import { RadiusService } from './service';
import { FIELD_TILE_SIZE } from './constants';
import type { Request, Response } from './messages';

/**
 * The image calls of the Worker's platform, for field tiles handed over as ImageBitmaps: the
 * app's entry passes `{ createImageBitmap, ImageData }` where `createImageBitmap` exists. Without
 * it, a field tile goes back as its pixels (the entry checks once).
 */
export interface RadiusImages<Image> {
  ImageData: new (data: Uint8ClampedArray<ArrayBuffer>, width: number, height: number) => unknown;
  createImageBitmap(image: unknown, options: { premultiplyAlpha: 'none'; colorSpaceConversion: 'none' }): Promise<Image>;
}

/**
 * Where the handler's replies go: the app's Worker entry hands each to `self.postMessage`. A
 * tile, a field tile's pixels or its ImageBitmap is handed over in `transfer`; the other replies
 * come with none.
 */
export type RadiusPost<Image> = (data: Response<Image>, transfer?: (ArrayBuffer | Image)[]) => void;

/**
 * The radius Worker's message handler (D37): give it each message's data. One per Worker: it
 * holds one RadiusService. A request with an op it doesn't know gets no reply.
 */
export function createRadiusHandler<Image = unknown>(post: RadiusPost<Image>, images?: RadiusImages<Image>): (req: Request) => void {
  const service = new RadiusService();

  const send = post;
  const fail = (id: number, err: unknown) => send({ id, error: err instanceof Error ? err.message : String(err) });

  return (req: Request) => {
    try {
      switch (req.op) {
        case 'outline':
          send({ id: req.id, outline: service.outline(req.key, req.latlng, req.radiusKm) });
          break;
        case 'regions':
          send({ id: req.id, outline: service.regions(req.key, req.latlng, req.items) });
          break;
        case 'deadzones':
          send({ id: req.id, deadzones: service.deadzones(req.key, req.latlng, req.limit) });
          break;
        case 'field':
          send({ id: req.id, field: service.field(req.key, req.latlng) });
          break;
        case 'tile': {
          const tile = service.tile(req.tileset, req.z, req.x, req.y);
          send({ id: req.id, tile }, tile ? [tile.buffer as ArrayBuffer] : []);
          break;
        }
        case 'field-tile': {
          const pixels = service.fieldTile(req.tileset, req.z, req.x, req.y);
          if (!pixels) throw new Error(`field ${req.tileset} is gone`);
          // An ImageBitmap goes to MapLibre as is: the page never touches the pixels
          if (images) {
            const { createImageBitmap, ImageData } = images; // called unbound, as the globals were
            createImageBitmap(new ImageData(pixels, FIELD_TILE_SIZE, FIELD_TILE_SIZE), { premultiplyAlpha: 'none', colorSpaceConversion: 'none' })
              .then((image) => send({ id: req.id, image }, [image]))
              .catch((err) => fail(req.id, err));
          } else {
            send({ id: req.id, pixels }, [pixels.buffer]);
          }
          break;
        }
      }
    } catch (err) {
      fail(req.id, err);
    }
  };
}
