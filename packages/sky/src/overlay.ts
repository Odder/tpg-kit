/** Constellation figures projected into the photo (pure — runs in the worker, tested in Node). */

import { aberrationBeta, apparentFromJ2000, precessionNutation, skyTime } from './astro';
import { projectCam, type Intrinsics } from './camera';
import type { ConstellationFigure } from './catalog';
import type { SkyOverlayPath } from './sky-protocol';
import { mulMV, type M3, type V3 } from './vec';

/** Constellation stick figures in pixel coordinates (great-circle segments densified so the lens curve shows). */
export function constellationPaths(figures: ConstellationFigure[], R: M3, K: Intrinsics, W: number, H: number, date: Date): SkyOverlayPath[] {
  const time = skyTime(date);
  const P = precessionNutation(time);
  const beta = aberrationBeta(time);
  const inView = (p: [number, number] | null) => !!p && p[0] > -0.5 * W && p[0] < 1.5 * W && p[1] > -0.5 * H && p[1] < 1.5 * H;
  const out: SkyOverlayPath[] = [];
  for (const c of figures) {
    const paths: number[][] = [];
    for (const line of c.lines) {
      let cur: number[] = [];
      for (let k = 0; k + 3 < line.length; k += 2) {
        const a = apparentFromJ2000(line[k], line[k + 1], P, beta),
          b = apparentFromJ2000(line[k + 2], line[k + 3], P, beta);
        for (let t = 0; t <= 8; t++) {
          if (t === 0 && cur.length) continue;
          const s = t / 8;
          const v: V3 = [a[0] + (b[0] - a[0]) * s, a[1] + (b[1] - a[1]) * s, a[2] + (b[2] - a[2]) * s];
          const p = projectCam(K, mulMV(R, v));
          if (inView(p)) cur.push(p![0], p![1]);
          else if (cur.length) {
            if (cur.length >= 4) paths.push(cur);
            cur = [];
          }
        }
      }
      if (cur.length >= 4) paths.push(cur);
    }
    if (!paths.length) continue;
    let label: [number, number] | null = null;
    if (c.label) {
      const p = projectCam(K, mulMV(R, apparentFromJ2000(c.label[0], c.label[1], P, beta)));
      if (p && p[0] > 0 && p[0] < W && p[1] > 0 && p[1] < H) label = [p[0], p[1]];
    }
    out.push({ id: c.id, name: c.name, paths, label });
  }
  return out;
}
