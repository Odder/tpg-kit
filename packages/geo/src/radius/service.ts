// The radius engine behind one message-shaped API, run inside the worker (or
// on the main thread where workers aren't available). Outlines are served to
// MapLibre as vector tiles cut here, so the page never touches the geometry:
// a few hundred thousand points' worth of outline costs the main thread only
// the tile buffers it relays.

import geojsonvt, { type GeoJSONVT } from 'geojson-vt';
import { buildRadiusGraph, keepPolygonsContaining, radiusContours, type RadiusGeometry, type RadiusGraph } from './engine';
import { buildVoronoiField, findDeadzones, regionSites, type Deadzone, type VoronoiField } from './deadzones';
import { radiusGeoJSON } from './geojson';
import { encodeTile } from './mvt';
import { fieldTile } from './field';
import { FIELD_TILE_SIZE, RADIUS_TILE_EXTENT, RADIUS_TILE_LAYER, RADIUS_TILE_MAXZOOM } from './constants';

export interface OutlineInfo {
  /** Opaque id for the tile URL. */
  tileset: string;
  radiusKm: number;
  /** Distinct points the outline was built from. */
  sites: number;
  vertices: number;
}

export interface RegionRequest {
  /** Deadzone.face */
  face: number;
  lat: number;
  lng: number;
  /** Outline everywhere at least this far from every point, around the deadzone. */
  levelKm: number;
}

export interface FieldInfo {
  /** Opaque id for the tile URL. */
  tileset: string;
  /** Distinct points the field measures from. */
  sites: number;
}

interface Field {
  info: FieldInfo;
  graph: RadiusGraph;
  /** Where the last tile's walk ended — the next one starts there. */
  site: number;
}

interface Tileset {
  info: OutlineInfo;
  index: GeoJSONVT;
}

const MAX_GRAPHS = 4;
const MAX_TILESETS = 8;
/** Tile indexes are the memory hogs: beyond this many outline vertices in
 *  total, the least recently used go (never the newest). */
const MAX_TILESET_VERTICES = 4_000_000;
/** Fields hold their graph (not the LRU's), so a shown field never loses it. */
const MAX_FIELDS = 2;
const RAD2DEG = 180 / Math.PI;

export class RadiusService {
  /** Most recently used last. */
  private graphs = new Map<string, RadiusGraph>();
  private tilesets = new Map<string, Tileset>();
  /** Request key → tileset id. */
  private byRequest = new Map<string, string>();
  private fieldCache: { key: string; field: VoronoiField } | null = null;
  private deadzoneCache: { key: string; limit: number; zones: Deadzone[] } | null = null;
  /** Most recently used last. */
  private fields = new Map<string, Field>();
  private nextId = 1;

  /** Everywhere within `radiusKm` of a point. */
  outline(key: string, latlng: Float64Array, radiusKm: number): OutlineInfo {
    return this.tileset(`${key}|${radiusKm}`, radiusKm, () => radiusContours(this.graph(key, latlng), radiusKm));
  }

  /** The most persistent deadzones of the point set. */
  deadzones(key: string, latlng: Float64Array, limit: number): Deadzone[] {
    const c = this.deadzoneCache;
    if (c && c.key === key && c.limit >= limit) return c.zones.slice(0, limit);
    const g = this.graph(key, latlng);
    const zones = findDeadzones(g, limit, this.voronoiField(key, g));
    this.deadzoneCache = { key, limit, zones };
    return zones;
  }

  /**
   * Each deadzone's region — everywhere at least its level from every point,
   * around its centre — in one tileset. Each is outlined from only the points
   * its region reaches (regionSites), so a few dozen regions cost about as
   * much as their own size, not the dataset's.
   */
  regions(key: string, latlng: Float64Array, items: RegionRequest[]): OutlineInfo {
    const requestKey = `${key}|regions|${items.map((i) => `${i.face}:${i.levelKm.toFixed(3)}`).join(';')}`;
    return this.tileset(requestKey, 0, () => {
      const g = this.graph(key, latlng);
      const field = this.voronoiField(key, g);
      const parts: RadiusGeometry[] = [];
      for (const it of items) {
        const sites = regionSites(field, g, it.face, it.levelKm);
        if (sites.length === 0) continue;
        const local = new Float64Array(2 * sites.length);
        sites.forEach((i, k) => {
          local[2 * k] = Math.asin(Math.max(-1, Math.min(1, g.z[i]))) * RAD2DEG;
          local[2 * k + 1] = Math.atan2(g.y[i], g.x[i]) * RAD2DEG;
        });
        const outside = radiusContours(buildRadiusGraph(local), it.levelKm, { invert: true });
        parts.push(keepPolygonsContaining(outside, [[it.lng, it.lat]]));
      }
      return parts;
    });
  }

  /** How far every place is from the nearest point, drawn per pixel on
   *  request (fieldTile); this only readies the graph it walks. */
  field(key: string, latlng: Float64Array): FieldInfo {
    const known = this.fields.get(key);
    if (known) {
      this.fields.delete(key);
      this.fields.set(key, known);
      return known.info;
    }
    const graph = this.graph(key, latlng);
    const info: FieldInfo = { tileset: `f${this.nextId++}`, sites: graph.n };
    this.fields.set(key, { info, graph, site: 0 });
    while (this.fields.size > MAX_FIELDS) this.fields.delete(this.fields.keys().next().value!);
    return info;
  }

  /** One field tile's pixels (FieldTile.pixels), or null when the field is gone. */
  fieldTile(tileset: string, z: number, x: number, y: number): Uint8ClampedArray<ArrayBuffer> | null {
    for (const f of this.fields.values()) {
      if (f.info.tileset !== tileset || f.graph.n === 0) continue;
      const t = fieldTile(f.graph, z, x, y, FIELD_TILE_SIZE, f.site);
      f.site = t.site;
      return t.pixels;
    }
    return null;
  }

  /** Vector tile bytes, or null when the tile is empty or the outline is gone. */
  tile(tileset: string, z: number, x: number, y: number): Uint8Array | null {
    const t = this.touch(tileset);
    const tile = t?.index.getTile(z, x, y);
    if (!tile || tile.features.length === 0) return null;
    return encodeTile(tile, RADIUS_TILE_LAYER, RADIUS_TILE_EXTENT);
  }

  private graph(key: string, latlng: Float64Array): RadiusGraph {
    let graph = this.graphs.get(key);
    if (graph) this.graphs.delete(key);
    else graph = buildRadiusGraph(latlng);
    this.graphs.set(key, graph);
    while (this.graphs.size > MAX_GRAPHS) this.graphs.delete(this.graphs.keys().next().value!);
    return graph;
  }

  private voronoiField(key: string, g: RadiusGraph): VoronoiField {
    if (this.fieldCache?.key !== key) this.fieldCache = { key, field: buildVoronoiField(g) };
    return this.fieldCache.field;
  }

  private tileset(requestKey: string, radiusKm: number, build: () => RadiusGeometry | RadiusGeometry[]): OutlineInfo {
    const known = this.byRequest.get(requestKey);
    const cached = known ? this.touch(known) : undefined;
    if (cached) return cached.info;

    const geometries = [build()].flat();
    const features = geometries.flatMap((g) => radiusGeoJSON(g).features);
    const index = geojsonvt(
      { type: 'FeatureCollection', features },
      {
        maxZoom: RADIUS_TILE_MAXZOOM,
        extent: RADIUS_TILE_EXTENT,
        // MapLibre's GeoJSON defaults for 512px tiles: 0.375px simplification,
        // 64px buffer for strokes and labels at tile edges
        tolerance: 3,
        buffer: 512,
      },
    );
    const tileset = `t${this.nextId++}`;
    const info: OutlineInfo = {
      tileset,
      radiusKm,
      sites: Math.max(0, ...geometries.map((g) => g.sites)),
      vertices: geometries.reduce((n, g) => n + g.coords.length / 2, 0),
    };
    this.tilesets.set(tileset, { info, index });
    this.byRequest.set(requestKey, tileset);
    this.evict();
    return info;
  }

  private touch(tileset: string): Tileset | undefined {
    const t = this.tilesets.get(tileset);
    if (t) {
      this.tilesets.delete(tileset);
      this.tilesets.set(tileset, t);
    }
    return t;
  }

  private evict() {
    let total = 0;
    for (const t of this.tilesets.values()) total += t.info.vertices;
    while (this.tilesets.size > 1 && (this.tilesets.size > MAX_TILESETS || total > MAX_TILESET_VERTICES)) {
      const [oldest, t] = this.tilesets.entries().next().value!;
      this.tilesets.delete(oldest);
      total -= t.info.vertices;
      for (const [req, id] of this.byRequest) if (id === oldest) this.byRequest.delete(req);
    }
  }
}
