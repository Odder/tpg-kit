// Main-thread handle on the radius service. Lives in a Web Worker (lazily
// created) so hundreds of thousands of points never freeze the page; falls
// back to the main thread where workers aren't available.
//
// Outlines reach MapLibre as vector tiles through the `tpgradius://` protocol:
// MapLibre asks for a tile, this relays the request to the worker and hands
// back its bytes. The geometry itself never crosses into the page. Distance
// fields come the same way, as elevation tiles (`tpgradius://field/…`) the
// worker renders straight into ImageBitmaps.

import { FIELD_TILE_SIZE, type Coordinate, type RadiusRequest, type RadiusResponse, type RadiusService } from '@tpg-kit/geo';
import type { Deadzone, FieldInfo, OutlineInfo } from '@tpg-kit/geo';
import { claimProtocol, type ProtocolHost, type WorkerLike } from '../protocol';

export type { FieldInfo, OutlineInfo } from '@tpg-kit/geo';
export type { Deadzone } from '@tpg-kit/geo';

// The messages: @tpg-kit/geo's, a field tile's image an ImageBitmap here.
type Request = RadiusRequest;
type Response = RadiusResponse<ImageBitmap>;

const PROTOCOL = 'tpgradius';

/** Tile URL template for a vector source showing this outline. */
export const radiusTileUrl = (tileset: string) => `${PROTOCOL}://${tileset}/{z}/{x}/{y}`;
/** Tile URL template for a raster-dem source showing this distance field. */
export const radiusFieldUrl = (tileset: string) => `${PROTOCOL}://field/${tileset}/{z}/{x}/{y}`;

/** The radius client, one per createRadiusClient. */
export interface RadiusClient {
  computeRadiusOutline(points: readonly Coordinate[], radiusKm: number): Promise<OutlineInfo>;
  computeDeadzoneRegions(points: readonly Coordinate[], items: { zone: Deadzone; levelKm: number }[]): Promise<OutlineInfo>;
  computeDistanceField(points: readonly Coordinate[]): Promise<FieldInfo>;
  computeDeadzones(points: readonly Coordinate[], limit: number): Promise<Deadzone[]>;
  /** Unregister the protocol, end the Worker, fail what is waiting and free the claim (D43). */
  dispose(): void;
}

/**
 * The radius client on `maplibre` (its protocol registry; maplibre-gl itself is one), with the
 * Worker `spawnWorker` makes (the app's, whose entry routes to @tpg-kit/geo's createRadiusHandler;
 * D37). The Worker is made at the first call; if making it throws, everything runs on the main
 * thread. `tpgradius://` is registered at the first outline, region or field, and
 * claimed on `maplibre`: a second client for it on the same library throws until this one is
 * disposed.
 */
export function createRadiusClient(maplibre: ProtocolHost, spawnWorker: () => WorkerLike): RadiusClient {
  const release = claimProtocol(maplibre, PROTOCOL);
  let disposed = false;

  let worker: WorkerLike | null = null;
  let local: Promise<RadiusService> | null = null;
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
        console.warn('[radius] worker error', ev.message);
        for (const p of pending.values()) p.reject(new Error(ev.message || 'radius worker failed'));
        pending.clear();
      };
      worker = w;
    } catch (err) {
      console.warn('[radius] worker unavailable, computing on the main thread', err);
      // Loaded only when there is no Worker. (The radius service is in the page's bundle anyway: this
      // file imports FIELD_TILE_SIZE from geo's entry. See the README's known limits.)
      local = import('@tpg-kit/geo').then((m) => new m.RadiusService());
    }
    return worker;
  }

  // Requests are stripped of `id` here; one is assigned per call.
  type Body<R> = R extends unknown ? Omit<R, 'id'> : never;

  async function call(body: Body<Request>, transfer: Transferable[] = []): Promise<Response> {
    if (disposed) throw new Error('radius client disposed');
    const id = nextId++;
    const w = ensureWorker();
    if (!w) {
      const s = await local!;
      if (disposed) throw new Error('radius client disposed');
      switch (body.op) {
        case 'outline':
          return { id, outline: s.outline(body.key, body.latlng, body.radiusKm) };
        case 'regions':
          return { id, outline: s.regions(body.key, body.latlng, body.items) };
        case 'deadzones':
          return { id, deadzones: s.deadzones(body.key, body.latlng, body.limit) };
        case 'field':
          return { id, field: s.field(body.key, body.latlng) };
        case 'tile':
          return { id, tile: s.tile(body.tileset, body.z, body.x, body.y) };
        case 'field-tile': {
          const pixels = s.fieldTile(body.tileset, body.z, body.x, body.y);
          if (!pixels) throw new Error(`field ${body.tileset} is gone`);
          return { id, pixels };
        }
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
      const m = /^tpgradius:\/\/(field\/)?([^/]+)\/(\d+)\/(\d+)\/(\d+)/.exec(params.url);
      if (!m) throw new Error(`bad radius tile url ${params.url}`);
      const at = { tileset: m[2], z: +m[3], x: +m[4], y: +m[5] };
      if (m[1]) {
        const res = await call({ op: 'field-tile', ...at });
        if ('image' in res) return { data: res.image };
        if ('pixels' in res) {
          const image = new ImageData(res.pixels, FIELD_TILE_SIZE, FIELD_TILE_SIZE);
          return { data: await createImageBitmap(image, { premultiplyAlpha: 'none', colorSpaceConversion: 'none' }) };
        }
        throw new Error('radius worker sent no field tile');
      }
      const res = await call({ op: 'tile', ...at });
      const tile = 'tile' in res ? res.tile : null;
      return { data: tile ? (tile.buffer as ArrayBuffer) : new ArrayBuffer(0) };
    });
  }

  /** Work out the merged outline of `radiusKm` circles around every point and
   *  get its tiles ready; draw it with a vector source on radiusTileUrl(). */
  async function computeRadiusOutline(points: readonly Coordinate[], radiusKm: number): Promise<OutlineInfo> {
    ensureProtocol();
    const { key, latlng } = pack(points);
    const res = await call({ op: 'outline', key, latlng, radiusKm }, [latlng.buffer]);
    if (!('outline' in res)) throw new Error('radius worker sent no outline');
    return res.outline;
  }

  /** Deadzone regions — around each, everywhere at least its level from every
   *  point — as one outline to draw on radiusTileUrl(). */
  async function computeDeadzoneRegions(points: readonly Coordinate[], items: { zone: Deadzone; levelKm: number }[]): Promise<OutlineInfo> {
    ensureProtocol();
    const { key, latlng } = pack(points);
    const wire = items.map(({ zone, levelKm }) => ({ face: zone.face, lat: zone.lat, lng: zone.lng, levelKm }));
    const res = await call({ op: 'regions', key, latlng, items: wire }, [latlng.buffer]);
    if (!('outline' in res)) throw new Error('radius worker sent no regions');
    return res.outline;
  }

  /** Ready the distance field of the points (how far every place is from the
   *  nearest one); draw it with a raster-dem source on radiusFieldUrl(). */
  async function computeDistanceField(points: readonly Coordinate[]): Promise<FieldInfo> {
    ensureProtocol();
    const { key, latlng } = pack(points);
    const res = await call({ op: 'field', key, latlng }, [latlng.buffer]);
    if (!('field' in res)) throw new Error('radius worker sent no field');
    return res.field;
  }

  /** The `limit` most persistent deadzones of the points, most persistent first. */
  async function computeDeadzones(points: readonly Coordinate[], limit: number): Promise<Deadzone[]> {
    const { key, latlng } = pack(points);
    const res = await call({ op: 'deadzones', key, latlng, limit }, [latlng.buffer]);
    if (!('deadzones' in res)) throw new Error('radius worker sent no deadzones');
    return res.deadzones;
  }

  function dispose() {
    if (disposed) return;
    disposed = true;
    if (protocolAdded) maplibre.removeProtocol(PROTOCOL);
    protocolAdded = true; // never registered again
    worker?.terminate();
    for (const p of pending.values()) p.reject(new Error('radius client disposed'));
    pending.clear();
    release();
  }

  return { computeRadiusOutline, computeDeadzoneRegions, computeDistanceField, computeDeadzones, dispose };
}

/** FNV-style hash of the coordinates' bits — cheap next to the work it saves. */
function pointSetKey(latlng: Float64Array): string {
  const u = new Uint32Array(latlng.buffer, latlng.byteOffset, latlng.length * 2);
  let h1 = 0x811c9dc5;
  let h2 = 0x9747b28c ^ u.length;
  for (let i = 0; i < u.length; i++) {
    const v = u[i];
    h1 = Math.imul(h1 ^ v, 0x01000193);
    h2 = Math.imul(h2 ^ v, 0x5bd1e995);
    h2 ^= h2 >>> 15;
  }
  return `${latlng.length}:${(h1 >>> 0).toString(36)}:${(h2 >>> 0).toString(36)}`;
}

function pack(points: readonly Coordinate[]): { key: string; latlng: Float64Array } {
  const latlng = new Float64Array(points.length * 2);
  for (let i = 0; i < points.length; i++) {
    latlng[2 * i] = points[i].lat;
    latlng[2 * i + 1] = points[i].lng;
  }
  return { key: pointSetKey(latlng), latlng };
}
