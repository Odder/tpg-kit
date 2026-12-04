// Main-thread handle on the submission tiler. It lives in a Web Worker so the
// page never walks 100k+ points; MapLibre asks for tiles through the
// `tpgexplorer://` protocol and gets the worker's bytes back. Falls back to the
// main thread where workers aren't available.

import type { PaintVersion, PointTiler, TileRequest, TileResponse } from '@tpg-kit/explorer';
import { claimProtocol, type ProtocolHost, type WorkerLike } from '../protocol';

// The messages: @tpg-kit/explorer's.
type Request = TileRequest;
type Response = TileResponse;

const PROTOCOL = 'tpgexplorer';

/** The submission tile client, one per createSubmissionTileClient. */
export interface SubmissionTileClient {
  /** A version's tile URL. Whoever gets one can fetch it, data or not, so the protocol goes in here. */
  submissionTileUrl(version: number): string;
  setSubmissionPoints(lat: Float64Array, lng: Float64Array): Promise<void>;
  setSubmissionPaint(version: number, paint: PaintVersion): Promise<void>;
  /** Unregister the protocol, end the Worker, fail what is waiting and free the claim (D43). */
  dispose(): void;
}

/**
 * The submission tile client on `maplibre` (its protocol registry; maplibre-gl itself is one), with
 * the Worker `spawnWorker` makes (the app's, whose entry routes to @tpg-kit/explorer's
 * createTileHandler; D37). The Worker is made at the first call; if making it throws, tiles are
 * cut on the main thread. `tpgexplorer://` is registered at the first call or URL, and
 * claimed on `maplibre`: a second client for it on the same library throws until this one is
 * disposed.
 */
export function createSubmissionTileClient(maplibre: ProtocolHost, spawnWorker: () => WorkerLike): SubmissionTileClient {
  const release = claimProtocol(maplibre, PROTOCOL);
  let disposed = false;

  /** Tile URL template for a vector source showing this paint version. */
  /** A version's tile URL. Whoever gets one can fetch it, data or not, so the protocol goes in here. */
  const submissionTileUrl = (version: number) => {
    ensureProtocol();
    return `${PROTOCOL}://${version}/{z}/{x}/{y}`;
  };

  let worker: WorkerLike | null = null;
  let local: Promise<PointTiler> | null = null;
  let nextId = 1;
  const pending = new Map<number, { resolve: (r: Response) => void; reject: (e: Error) => void }>();

  function ensureWorker(): WorkerLike | null {
    if (worker || local) return worker;
    try {
      const w = spawnWorker();
      w.onmessage = (e: MessageEvent<Response>) => {
        const p = pending.get(e.data.id);
        if (!p) return;
        pending.delete(e.data.id);
        if ('error' in e.data) p.reject(new Error(e.data.error));
        else p.resolve(e.data);
      };
      w.onerror = (ev) => {
        console.warn('[explorer] tile worker error', ev.message);
        for (const p of pending.values()) p.reject(new Error(ev.message || 'tile worker failed'));
        pending.clear();
      };
      worker = w;
    } catch (err) {
      console.warn('[explorer] tile worker unavailable, cutting tiles on the main thread', err);
      local = import('@tpg-kit/explorer').then((m) => new m.PointTiler());
    }
    return worker;
  }

  type Body<R> = R extends unknown ? Omit<R, 'id'> : never;

  async function call(body: Body<Request>, transfer: Transferable[] = []): Promise<Response> {
    if (disposed) throw new Error('explorer tile client disposed');
    const id = nextId++;
    const w = ensureWorker();
    if (!w) {
      const t = await local!;
      if (disposed) throw new Error('explorer tile client disposed');
      switch (body.op) {
        case 'points':
          t.setPoints(body.lat, body.lng);
          return { id, ok: true };
        case 'paint':
          t.setPaint(body.version, body);
          return { id, ok: true };
        case 'tile':
          return { id, tile: t.tile(body.version, body.z, body.x, body.y) };
      }
    }
    return new Promise<Response>((resolve, reject) => {
      pending.set(id, { resolve, reject });
      w.postMessage({ ...body, id }, transfer);
    });
  }

  let protocolAdded = false;
  function ensureProtocol() {
    if (protocolAdded) return;
    protocolAdded = true;
    maplibre.addProtocol(PROTOCOL, async (params) => {
      const m = /^tpgexplorer:\/\/(\d+)\/(\d+)\/(\d+)\/(\d+)/.exec(params.url);
      if (!m) throw new Error(`bad explorer tile url ${params.url}`);
      const res = await call({ op: 'tile', version: +m[1], z: +m[2], x: +m[3], y: +m[4] });
      const tile = 'tile' in res ? res.tile : null;
      return { data: tile ? (tile.buffer as ArrayBuffer) : new ArrayBuffer(0) };
    });
  }

  /** Hand the tiler every submission's position (copied; the table keeps its own). */
  async function setSubmissionPoints(lat: Float64Array, lng: Float64Array): Promise<void> {
    ensureProtocol();
    const a = lat.slice(),
      b = lng.slice();
    await call({ op: 'points', lat: a, lng: b }, [a.buffer, b.buffer]);
  }

  /** Register a paint version; its tiles can be asked for once this resolves. */
  async function setSubmissionPaint(version: number, paint: PaintVersion): Promise<void> {
    ensureProtocol();
    const colour = paint.colour.slice(),
      order = paint.order.slice();
    await call({ op: 'paint', version, colour, order, palette: paint.palette }, [colour.buffer, order.buffer]);
  }

  function dispose() {
    if (disposed) return;
    disposed = true;
    if (protocolAdded) maplibre.removeProtocol(PROTOCOL);
    protocolAdded = true; // never registered again
    worker?.terminate();
    for (const p of pending.values()) p.reject(new Error('explorer tile client disposed'));
    pending.clear();
    release();
  }

  return { submissionTileUrl, setSubmissionPoints, setSubmissionPaint, dispose };
}
