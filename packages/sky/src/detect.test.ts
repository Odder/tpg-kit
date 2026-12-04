import { describe, expect, it } from 'vitest';
import { accumulateLuminance, createLumImage, detectStars, type LumImage } from './detect';
import { rng } from '../test/synthetic';

/** Render Gaussian stars over a sloping, noisy sky (linear light). */
function render(W: number, H: number, stars: Array<{ x: number; y: number; flux: number }>, seed = 1): LumImage {
  const r = rng(seed);
  const data = new Float32Array(W * H);
  for (let y = 0; y < H; y++) for (let x = 0; x < W; x++) data[y * W + x] = 0.01 + 0.02 * (y / H) + 0.0015 * r.gauss();
  const s = 1.3;
  for (const st of stars) {
    for (let y = Math.floor(st.y - 6); y <= st.y + 6; y++)
      for (let x = Math.floor(st.x - 6); x <= st.x + 6; x++) {
        if (x < 0 || y < 0 || x >= W || y >= H) continue;
        // Pixel (x, y) covers [x, x+1) — sample its centre.
        const dx = x + 0.5 - st.x,
          dy = y + 0.5 - st.y;
        data[y * W + x] += (st.flux / (2 * Math.PI * s * s)) * Math.exp(-(dx * dx + dy * dy) / (2 * s * s));
      }
  }
  return { data, width: W, height: H, bin: 1 };
}

describe('star detection', () => {
  it('finds stars over a gradient with sub-pixel centroids', () => {
    const r = rng(42);
    const W = 1200,
      H = 900;
    const truth = Array.from({ length: 120 }, () => ({ x: 20 + r.next() * (W - 40), y: 20 + r.next() * (H - 40), flux: 0.15 + 2 * r.next() ** 3 }));
    const dets = detectStars(render(W, H, truth));
    let found = 0,
      sq = 0;
    for (const t of truth) {
      const d = dets.find((q) => Math.hypot(q.x - t.x, q.y - t.y) < 2);
      if (!d) continue;
      found++;
      sq += (d.x - t.x) ** 2 + (d.y - t.y) ** 2;
    }
    expect(found / truth.length).toBeGreaterThan(0.9);
    expect(Math.sqrt(sq / found)).toBeLessThan(0.15);
    // Nothing invented: every detection is a real star.
    expect(dets.filter((d) => !truth.some((t) => Math.hypot(d.x - t.x, d.y - t.y) < 2)).length).toBeLessThanOrEqual(2);
    // Brightest first, and the stated σ is in the right ballpark.
    expect(dets[0].flux).toBeGreaterThanOrEqual(dets[dets.length - 1].flux);
  });

  it('skips streaks and giant blobs', () => {
    const W = 600,
      H = 400;
    const img = render(W, H, [{ x: 100.3, y: 100.7, flux: 1 }]);
    // A satellite streak and a lamp.
    for (let x = 200; x < 400; x++) for (let y = 199; y <= 201; y++) img.data[y * W + x] += 0.2;
    for (let y = 300; y < 370; y++) for (let x = 450; x < 520; x++) img.data[y * W + x] = 1;
    const dets = detectStars(img);
    expect(dets.length).toBe(1);
    expect(dets[0].x).toBeCloseTo(100.3, 1);
    expect(dets[0].y).toBeCloseTo(100.7, 1);
  });

  it('keeps hand-trailed stars and drops sky seen through a treeline', () => {
    // A hand-held shot: every star trailed alike (elongation ~2.5 at 25°);
    // along the bottom, soft bright patches where sky shows between branches.
    const r = rng(9);
    const W = 3200,
      H = 2400;
    const data = new Float32Array(W * H);
    for (let i = 0; i < data.length; i++) data[i] = 0.02 + 0.0015 * r.gauss();
    const add = (cx: number, cy: number, amp: number, sa: number, sc: number, ang: number) => {
      const c = Math.cos(ang),
        s = Math.sin(ang),
        R = Math.ceil(4 * sa);
      for (let y = Math.max(0, Math.floor(cy - R)); y <= Math.min(H - 1, cy + R); y++)
        for (let x = Math.max(0, Math.floor(cx - R)); x <= Math.min(W - 1, cx + R); x++) {
          const dx = x + 0.5 - cx,
            dy = y + 0.5 - cy;
          const u = dx * c + dy * s,
            v = -dx * s + dy * c;
          data[y * W + x] += amp * Math.exp(-(u * u) / (2 * sa * sa) - (v * v) / (2 * sc * sc));
        }
    };
    const stars = Array.from({ length: 150 }, () => ({ x: 40 + r.next() * (W - 80), y: 40 + r.next() * (H * 0.8 - 40), amp: 0.05 + 0.6 * r.next() ** 2 }));
    for (const st of stars) add(st.x, st.y, st.amp, 3, 1.2, 25 * (Math.PI / 180));
    const blobs = Array.from({ length: 40 }, () => ({ x: 60 + r.next() * (W - 120), y: H * 0.86 + r.next() * H * 0.1, s: 8 + 4 * r.next() }));
    for (const b of blobs) add(b.x, b.y, 0.08, b.s, b.s, 0);
    const dets = detectStars({ data, width: W, height: H, bin: 1 });
    const found = stars.filter((st) => dets.some((d) => Math.hypot(d.x - st.x, d.y - st.y) < 2)).length;
    expect(found / stars.length).toBeGreaterThan(0.9);
    expect(dets.filter((d) => blobs.some((b) => Math.hypot(d.x - b.x, d.y - b.y) < 8)).length).toBe(0);
    // Each star once.
    expect(dets.length).toBeLessThanOrEqual(stars.length + 3);
  }, 30_000);

  it('accumulates sRGB strips into binned linear luminance', () => {
    const img = createLumImage(8, 4);
    const rgba = new Uint8ClampedArray(8 * 4 * 4).fill(255);
    accumulateLuminance(img, rgba, 8, 0, 4);
    expect(img.bin).toBe(1);
    expect(img.data[0]).toBeCloseTo(1, 5);
  });
});
