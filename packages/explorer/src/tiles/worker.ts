// Runs the submission tiler off the main thread.

import { PointTiler } from './tiler';
import type { Request, Response } from './messages';

/**
 * Where the handler's replies go: the app's Worker entry hands each to `self.postMessage`. A
 * tile's reply hands its buffer over in `transfer`; the other replies come with none.
 */
export type TilePost = (data: Response, transfer?: ArrayBufferLike[]) => void;

/**
 * The tiler's message handler (D37): give it each message's data. One per Worker: it holds one
 * PointTiler.
 */
export function createTileHandler(send: TilePost): (req: Request) => void {
  const tiler = new PointTiler();

  return (req: Request) => {
    try {
      switch (req.op) {
        case 'points':
          tiler.setPoints(req.lat, req.lng);
          send({ id: req.id, ok: true });
          break;
        case 'paint':
          tiler.setPaint(req.version, req);
          send({ id: req.id, ok: true });
          break;
        case 'tile': {
          const tile = tiler.tile(req.version, req.z, req.x, req.y);
          send({ id: req.id, tile }, tile ? [tile.buffer as ArrayBuffer] : []);
          break;
        }
      }
    } catch (err) {
      send({ id: req.id, error: err instanceof Error ? err.message : String(err) });
    }
  };
}
