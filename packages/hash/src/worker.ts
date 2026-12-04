// Runs the reverse hash off the main thread: field tiles (the wash and the
// marks, coloured, ready for MapLibre), region searches and cell counts. Every answer says
// what it cost, for the page's speed readout.

import { prepareTargets, type PreparedTarget } from './invert';
import { fieldTile, type FieldDetail } from './field';
import { bestInRegion, type LatLngBox, type Spot } from './search';
import { PhotoIndex, nearestWinningSpots, type NearSpot } from './near';
import { countWithin, type CellCount } from './count';
import { since, work, type Work } from './work';

export type Request =
  | {
      id: number;
      op: 'tile';
      targets: { lat: number; lng: number }[];
      withinKm: number;
      /** How far a submission may sit from its photo, km. */
      fudgeKm: number;
      detail: FieldDetail;
      z: number;
      x: number;
      y: number;
    }
  | { id: number; op: 'best'; targets: { lat: number; lng: number }[]; regions: LatLngBox[] }
  | { id: number; op: 'near'; targets: { lat: number; lng: number }[]; winKm: number; fudgeKm: number; photos: Float64Array; count: number }
  | { id: number; op: 'count'; targets: { lat: number; lng: number }[]; km: number };

/** What a job cost: the worker's time on it, ms (a tile's split into hashing and colouring), and the engine's work. */
export interface JobStats {
  ms: number;
  drawMs: number;
  work: Work;
}

export type Response<Image = unknown> =
  | { id: number; wash: Image; marks: Image; stats: JobStats }
  | { id: number; washPixels: Uint8ClampedArray<ArrayBuffer>; size: number; marksPixels: Uint8ClampedArray<ArrayBuffer>; side: number; stats: JobStats }
  | { id: number; spot: Spot | null; stats: JobStats }
  | { id: number; near: NearSpot[]; exhausted: boolean; stats: JobStats }
  | { id: number; cells: CellCount; stats: JobStats }
  | { id: number; error: string };

/**
 * The image calls of the Worker's platform, for field tiles handed over as ImageBitmaps: the
 * app's entry passes `{ createImageBitmap, ImageData }` where `createImageBitmap` exists. Without
 * it, a tile goes back as its pixels (the entry checks for `createImageBitmap` once, not at every
 * tile).
 */
export interface HashImages<Image> {
  ImageData: new (data: Uint8ClampedArray<ArrayBuffer>, width: number, height: number) => unknown;
  createImageBitmap(image: unknown, options: { premultiplyAlpha: 'premultiply'; colorSpaceConversion: 'none' }): Promise<Image>;
}

/**
 * Where the handler's replies go: the app's Worker entry hands each to `self.postMessage`. A
 * tile's two images (or their pixels' buffers) are handed over in `transfer`; the other replies
 * come with none.
 */
export type HashPost<Image> = (data: Response<Image>, transfer?: (ArrayBuffer | Image)[]) => void;

/**
 * The hash Worker's message handler (D37): give it each message's data. One per Worker: it keeps
 * the last targets prepared. The engine's own module state (the work counters, the search
 * scratch) is per thread.
 */
export function createHashHandler<Image = unknown>(post: HashPost<Image>, images?: HashImages<Image>): (req: Request) => void {
  const send = post;

  let preparedKey = '';
  let prepared: PreparedTarget[] = [];
  const targetsFor = (targets: { lat: number; lng: number }[]) => {
    const key = targets.map((t) => `${t.lat},${t.lng}`).join('|');
    if (key !== preparedKey) {
      preparedKey = key;
      prepared = prepareTargets(targets);
    }
    return prepared;
  };

  return (req: Request) => {
    const before = { ...work };
    const t0 = performance.now();
    const cost = (): JobStats => ({ ms: performance.now() - t0, drawMs: 0, work: since(before) });
    try {
      if (req.op === 'tile') {
        const t = fieldTile(targetsFor(req.targets), req.withinKm, req.detail, req.z, req.x, req.y, req.fudgeKm);
        const stats: JobStats = { ms: t.hashMs, drawMs: t.drawMs, work: since(before) };
        if (images) {
          const { createImageBitmap, ImageData } = images; // called unbound, as the globals were
          // premultiplied, as MapLibre blends rasters: straight alpha draws a ring's soft edge at full strength
          const bitmap = (px: Uint8ClampedArray<ArrayBuffer>, side: number) =>
            createImageBitmap(new ImageData(px, side, side), { premultiplyAlpha: 'premultiply', colorSpaceConversion: 'none' });
          Promise.all([bitmap(t.wash, t.size), bitmap(t.marks, t.side)])
            .then(([wash, marks]) => send({ id: req.id, wash, marks, stats }, [wash, marks]))
            .catch((err) => send({ id: req.id, error: String(err) }));
        } else {
          send({ id: req.id, washPixels: t.wash, size: t.size, marksPixels: t.marks, side: t.side, stats }, [t.wash.buffer, t.marks.buffer]);
        }
      } else if (req.op === 'count') {
        const cells = countWithin(req.targets, req.km);
        send({ id: req.id, cells, stats: cost() });
      } else if (req.op === 'near') {
        const res = nearestWinningSpots(targetsFor(req.targets), req.targets, req.winKm, new PhotoIndex(req.photos), req.count, req.fudgeKm);
        send({ id: req.id, near: res.spots, exhausted: res.exhausted, stats: cost() });
      } else {
        const spot = bestInRegion(targetsFor(req.targets), req.targets, req.regions);
        send({ id: req.id, spot, stats: cost() });
      }
    } catch (err) {
      send({ id: req.id, error: err instanceof Error ? err.message : String(err) });
    }
  };
}
