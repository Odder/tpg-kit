/**
 * Star Pinpoint's worker: decodes the photo into linear luminance, finds the
 * stars, identifies them against the catalogue, and — on request, as often as
 * the clues change — runs the position fix. It keeps the last analysis so a
 * fix only ships the clues across.
 *
 * Its message handler (D37, D39): the app writes the Worker's entry and hands in the catalogue's
 * loader, the constellation figures and the photo's decoding (@tpg-kit/browser/workers'
 * decodeLuminance in a browser).
 */

import { apparentStars, gast, planetPositions, skyTime } from './astro';
import { constellationPaths } from './overlay';
import type { ConstellationFigure, StarCatalog } from './catalog';
import { detectStars, type LumImage, type StarDetection } from './detect';
import { solveFix, type StarObs } from './fix';
import { solvePlate, type PlateSolution, type SkyObjects } from './identify';
import type { AnalyzeRequest, AnalyzeResponse, FixRequest, FixResponse, SkyLabel, WorkerMessage } from './sky-protocol';

const DEG = Math.PI / 180;

interface Sky extends SkyObjects {
  planetFrom: number;
  planetNames: string[];
  parallax: Float64Array;
}

function skyAt(cat: StarCatalog, date: Date): Sky {
  const stars = apparentStars(cat, date);
  const planets = planetPositions(date);
  const count = cat.count + planets.length;
  const dirs = new Float64Array(count * 3);
  dirs.set(stars);
  const mags = new Float32Array(count);
  mags.set(cat.mag);
  const parallax = new Float64Array(count);
  planets.forEach((p, k) => {
    dirs.set(p.dir, (cat.count + k) * 3);
    mags[cat.count + k] = p.mag;
    parallax[cat.count + k] = ((8.794 / 3600) * DEG) / p.distAu;
  });
  return { dirs, mags, count, planetFrom: cat.count, planetNames: planets.map((p) => p.name), parallax };
}

/** Where the handler's replies go: the entry's `self.postMessage(msg)`. */
export type SkyPost = (msg: AnalyzeResponse | FixResponse | WorkerMessage) => void;

/** A decoded photo: its size as displayed (upright) and its linear luminance. */
export interface SkyPhoto {
  width: number;
  height: number;
  lum: LumImage;
}

export interface SkyHandlerOptions {
  /** The star catalogue, at the first analysis (createStarCatalogLoader's loader). */
  loadCatalog: () => Promise<StarCatalog>;
  /** The constellation figures (`data/constellations.json`). */
  constellations: ConstellationFigure[];
  /** An analysis request's photo, decoded (in a browser Worker, @tpg-kit/browser/workers' decodeLuminance). */
  decode: (blob: Blob) => Promise<SkyPhoto>;
}

/**
 * The star worker's message handler: the app's Worker entry routes each message's data here,
 * `self.onmessage = (e) => handle(e.data)`. It keeps the catalogue once loaded and the last
 * analysis, so make one per Worker.
 */
export function createSkyHandler(post: SkyPost, { loadCatalog, constellations, decode }: SkyHandlerOptions): (request: AnalyzeRequest | FixRequest) => void {
  let catalog: StarCatalog | null = null;
  let last: {
    id: number;
    width: number;
    height: number;
    detections: StarDetection[];
    plate: PlateSolution;
    /** Which catalogue entry / planet each match is. */
    objects: Array<{ star: number } | { planet: string }>;
  } | null = null;

  async function analyze(req: AnalyzeRequest): Promise<void> {
    const progress = (stage: 'decoding' | 'detecting' | 'matching') => post({ type: 'progress', id: req.id, stage });
    try {
      progress('decoding');
      const { width: W, height: H, lum } = await decode(req.blob);

      progress('detecting');
      const detections = detectStars(lum);
      const catP = catalog ? Promise.resolve(catalog) : loadCatalog().then((c) => (catalog = c));

      progress('matching');
      const cat = await catP;
      const date = new Date(req.dateISO ?? Date.now());
      const sky = skyAt(cat, date);
      const plate = detections.length >= 4 ? solvePlate(detections, W, H, sky, { hfovDeg: req.hfovDeg, hfovRelSigma: req.hfovRelSigma }) : null;
      if (!plate) {
        last = null;
        post({ type: 'analyzed', id: req.id, width: W, height: H, detections, plate: null, labels: [], constellations: [] });
        return;
      }
      const objects = plate.matches.map((m) => (m.obj >= sky.planetFrom ? { planet: sky.planetNames[m.obj - sky.planetFrom] } : { star: m.obj }));
      last = { id: req.id, width: W, height: H, detections, plate, objects };
      post({
        type: 'analyzed',
        id: req.id,
        width: W,
        height: H,
        detections,
        plate: {
          R: plate.R,
          K: plate.K,
          rmsPx: plate.rmsPx,
          matched: plate.matches.length,
          expected: plate.expected,
          depthMag: plate.depthMag,
          log10FalseAlarm: plate.log10FalseAlarm,
          elapsedMs: plate.elapsedMs,
        },
        labels: labelsFor(cat, sky),
        constellations: constellationPaths(constellations, plate.R, plate.K, W, H, date),
      });
    } catch (e) {
      post({ type: 'error', id: req.id, message: e instanceof Error ? e.message : String(e) });
    }
  }

  function labelsFor(cat: StarCatalog, sky: Sky): SkyLabel[] {
    if (!last) return [];
    return last.plate.matches.map((m, i) => {
      const o = last!.objects[i];
      const det = last!.detections[m.det];
      return {
        det: m.det,
        x: det.x,
        y: det.y,
        mag: sky.mags[m.obj],
        name: 'planet' in o ? o.planet : (cat.names.get(o.star) ?? null),
        planet: 'planet' in o,
      };
    });
  }

  function fix(req: FixRequest): void {
    if (!last || !catalog || last.id !== req.analysisId) {
      post({ type: 'fixed', id: req.id, result: null });
      return;
    }
    try {
      const date = new Date(req.dateISO);
      const sky = skyAt(catalog, date);
      const stars: StarObs[] = last.plate.matches.map((m) => {
        const d = last!.detections[m.det];
        return {
          x: d.x,
          y: d.y,
          sigma: d.sigma,
          dir: [sky.dirs[m.obj * 3], sky.dirs[m.obj * 3 + 1], sky.dirs[m.obj * 3 + 2]],
          mag: sky.mags[m.obj],
          parallax: sky.parallax[m.obj] || undefined,
        };
      });
      const result = solveFix({
        width: last.width,
        height: last.height,
        stars,
        R: last.plate.R,
        K: last.plate.K,
        gastRad: gast(skyTime(date)),
        timeSigmaS: req.timeSigmaS,
        accel: req.accel,
        manual: req.manual,
        level: req.level,
        verticals: req.verticals,
        horizon: req.horizon,
        atmosphere: req.atmosphere,
        focalPrior: req.focalPrior,
        clickSigmaPx: req.clickSigmaPx,
      });
      post({ type: 'fixed', id: req.id, result, matchedDets: last.plate.matches.map((m) => m.det) });
    } catch (e) {
      post({ type: 'error', id: req.id, message: e instanceof Error ? e.message : String(e) });
    }
  }

  return (request: AnalyzeRequest | FixRequest): void => {
    if (request.type === 'analyze') void analyze(request);
    else if (request.type === 'fix') fix(request);
  };
}
