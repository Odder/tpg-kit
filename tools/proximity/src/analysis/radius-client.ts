// Proximity's radius client (D37, D43, D60: a tool writes its own Worker entries): one client for the
// page, @tpg-kit/maplibre's createRadiusClient on maplibre-gl (whose protocol registry serves
// `tpgradius://`, which ui/map's RadiusLayer and DistanceFieldLayer draw from), around this tool's
// Worker (./radius.worker.ts). The client, and with it the claim on `tpgradius://`, is made on the
// first call: loading the module claims nothing (a dev server's hot reload of it loads). The Worker
// comes at the first call and the protocol is added at the first outline, region or field; a Worker
// that can't be made leaves everything on the main thread. Deadzones.tsx and useRadiusContours.ts
// import its four calls.
import { createRadiusClient, type RadiusClient } from '@tpg-kit/maplibre/radius';
import * as maplibregl from 'maplibre-gl';

export type { Deadzone, FieldInfo, OutlineInfo } from '@tpg-kit/maplibre/radius';

let radius: RadiusClient | null = null;
const client = (): RadiusClient =>
  (radius ??= createRadiusClient(maplibregl, () => new Worker(new URL('./radius.worker.ts', import.meta.url), { type: 'module' })));

/** The merged outline of `radiusKm` circles around every point, its tiles ready (RadiusLayer draws it). */
export const computeRadiusOutline: RadiusClient['computeRadiusOutline'] = (points, radiusKm) => client().computeRadiusOutline(points, radiusKm);
/** Deadzone regions as one outline (RadiusLayer draws it). */
export const computeDeadzoneRegions: RadiusClient['computeDeadzoneRegions'] = (points, items) => client().computeDeadzoneRegions(points, items);
/** The points' distance field, its tiles ready (DistanceFieldLayer draws it). */
export const computeDistanceField: RadiusClient['computeDistanceField'] = (points) => client().computeDistanceField(points);
/** The `limit` most persistent deadzones of the points, most persistent first. */
export const computeDeadzones: RadiusClient['computeDeadzones'] = (points, limit) => client().computeDeadzones(points, limit);
