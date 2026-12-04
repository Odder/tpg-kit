import { describe, expect, it } from 'vitest';
import { pixelRay, projectCam, type Intrinsics } from './camera';

describe('camera model', () => {
  const K: Intrinsics = { f: 1450, cx: 1008, cy: 756, k1: -0.06, k2: 0.004, p1: 1e-4, p2: -2e-4, aspect: 3e-4 };

  it('pixelRay inverts projectCam across the frame', () => {
    for (const [u, v] of [
      [10, 10],
      [1008, 756],
      [2000, 1500],
      [300, 1400],
    ]) {
      const p = projectCam(K, pixelRay(K, u, v))!;
      expect(p[0]).toBeCloseTo(u, 6);
      expect(p[1]).toBeCloseTo(v, 6);
    }
  });

  it('refuses directions where barrel distortion would fold back into the frame', () => {
    // 66° off-axis: r² ≈ 5, where this barrel lens's radial map has stopped growing.
    const barrel: Intrinsics = { ...K, k1: -0.06, k2: 0 };
    expect(projectCam(barrel, [0, Math.sin((66 * Math.PI) / 180), Math.cos((66 * Math.PI) / 180)])).toBeNull();
    expect(projectCam(K, [0, 0, -1])).toBeNull();
  });
});
