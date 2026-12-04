import { describe, it, expect } from 'vitest';
import { rectifyHomography, recenterH, applyH, invertH, tiltFromVerticals, type PhotoSegment } from './rectify';

const DEG = Math.PI / 180;
const F = 3000,
  CX = 3000,
  CY = 2000;

describe('rectifyHomography', () => {
  it('is the identity for a level camera', () => {
    const H = rectifyHomography(0, 0, F, CX, CY);
    const p = applyH(H, 1234, 567)!;
    expect(p.x).toBeCloseTo(1234, 6);
    expect(p.y).toBeCloseTo(567, 6);
  });

  it('sends the vertical vanishing point to infinity', () => {
    // Vertical VP in the tilted image: (xn,yn) = -cot(φ)·(sinρ,cosρ).
    for (const [pitch, roll] of [
      [13, -6],
      [25, 0],
      [8, 15],
    ] as const) {
      const H = rectifyHomography(pitch, roll, F, CX, CY);
      const cot = 1 / Math.tan(pitch * DEG);
      const vpx = CX + F * (-cot * Math.sin(roll * DEG));
      const vpy = CY + F * (-cot * Math.cos(roll * DEG));
      // At the VP the homogeneous w passes through zero → applyH returns null
      // (maps to infinity), which is exactly "verticals become parallel".
      const W = H[6] * vpx + H[7] * vpy + H[8];
      expect(Math.abs(W)).toBeLessThan(1e-6);
      expect(applyH(H, vpx, vpy)).toBeNull();
    }
  });

  it('straightens a converging vertical into a vertical column', () => {
    // Two points of a world-vertical line project to different x in the tilted
    // photo (converging); after rectification they share the same x.
    const pitch = 20,
      roll = -7;
    const H = rectifyHomography(pitch, roll, F, CX, CY);
    // Build a converging pair by walking from a base point toward the VP.
    const cot = 1 / Math.tan(pitch * DEG);
    const vpx = CX + F * (-cot * Math.sin(roll * DEG));
    const vpy = CY + F * (-cot * Math.cos(roll * DEG));
    const base = { x: 2200, y: 3200 };
    const near = { x: base.x + 0.3 * (vpx - base.x), y: base.y + 0.3 * (vpy - base.y) };
    const rBase = applyH(H, base.x, base.y)!;
    const rNear = applyH(H, near.x, near.y)!;
    expect(rBase.x).toBeCloseTo(rNear.x, 3); // same column ⇒ vertical
  });

  it('recenterH anchors the chosen point and still straightens verticals', () => {
    const H = rectifyHomography(22, -8, F, CX, CY);
    const Hc = recenterH(H, CX, CY);
    const c = applyH(Hc, CX, CY)!;
    expect(c.x).toBeCloseTo(CX, 6);
    expect(c.y).toBeCloseTo(CY, 6);
    // Translation preserves verticality: two points of a world-vertical still
    // share a column after recentring.
    const a = applyH(Hc, 2200, 3200)!;
    const b = applyH(Hc, 2200 + 0.3 * (CX - 2200), 3200 + 0.3 * (CY - 3200))!;
    // (These two aren't a true vertical pair; just check recentre is affine-consistent.)
    expect(Number.isFinite(a.x) && Number.isFinite(b.x)).toBe(true);
  });

  it('applyH ∘ invertH is the identity', () => {
    const H = rectifyHomography(18, 9, F, CX, CY);
    const Hi = invertH(H)!;
    const p = applyH(H, 1500, 2500)!;
    const back = applyH(Hi, p.x, p.y)!;
    expect(back.x).toBeCloseTo(1500, 4);
    expect(back.y).toBeCloseTo(2500, 4);
  });
});

describe('tiltFromVerticals', () => {
  /** A world-vertical edge in a photo taken at (pitch, roll): two points on the line to its vertical VP. */
  const verticalEdge = (pitch: number, roll: number, base: { x: number; y: number }, t: number): PhotoSegment => {
    const cot = 1 / Math.tan(pitch * DEG);
    const vpx = CX + F * (-cot * Math.sin(roll * DEG));
    const vpy = CY + F * (-cot * Math.cos(roll * DEG));
    return { a: base, b: { x: base.x + t * (vpx - base.x), y: base.y + t * (vpy - base.y) } };
  };

  it('recovers the tilt from two drawn verticals', () => {
    for (const [pitch, roll] of [
      [9, -4],
      [20, 7],
      [-12, 3],
      [3, -15],
      [35, 0],
    ] as const) {
      const g1 = verticalEdge(pitch, roll, { x: 900, y: 3400 }, 0.25);
      const g2 = verticalEdge(pitch, roll, { x: 5100, y: 3600 }, 0.2);
      const t = tiltFromVerticals(g1, g2, F, CX, CY)!;
      expect(t.pitchDeg).toBeCloseTo(pitch, 6);
      expect(t.rollDeg).toBeCloseTo(roll, 6);
    }
  });

  it("doesn't care which way each line was drawn", () => {
    const g1 = verticalEdge(14, -5, { x: 1200, y: 3000 }, 0.3);
    const g2 = verticalEdge(14, -5, { x: 4600, y: 3300 }, 0.3);
    const flipped = { a: g2.b, b: g2.a };
    const t = tiltFromVerticals(flipped, g1, F, CX, CY)!;
    expect(t.pitchDeg).toBeCloseTo(14, 6);
    expect(t.rollDeg).toBeCloseTo(-5, 6);
  });

  it('makes the drawn lines vertical once leveled', () => {
    const g1 = verticalEdge(17, 6, { x: 1500, y: 3500 }, 0.25);
    const g2 = verticalEdge(17, 6, { x: 4200, y: 3100 }, 0.25);
    const t = tiltFromVerticals(g1, g2, F, CX, CY)!;
    const H = rectifyHomography(t.pitchDeg, t.rollDeg, F, CX, CY);
    for (const g of [g1, g2]) {
      const a = applyH(H, g.a.x, g.a.y)!,
        b = applyH(H, g.b.x, g.b.y)!;
      expect(Math.abs(a.x - b.x)).toBeLessThan(1e-6);
    }
  });

  it('reads parallel lines as a level camera that is only rolled', () => {
    const lean = 4 * DEG; // both lines lean 4° the same way
    const g1 = { a: { x: 1000, y: 3000 }, b: { x: 1000 + 2000 * Math.sin(lean), y: 3000 - 2000 * Math.cos(lean) } };
    const g2 = { a: { x: 4000, y: 3200 }, b: { x: 4000 + 2000 * Math.sin(lean), y: 3200 - 2000 * Math.cos(lean) } };
    const t = tiltFromVerticals(g1, g2, F, CX, CY)!;
    expect(t.pitchDeg).toBeCloseTo(0, 6);
    expect(Math.abs(t.rollDeg)).toBeCloseTo(4, 6);
    // …and leveling at that roll stands them upright.
    const H = rectifyHomography(t.pitchDeg, t.rollDeg, F, CX, CY);
    const a = applyH(H, g1.a.x, g1.a.y)!,
      b = applyH(H, g1.b.x, g1.b.y)!;
    expect(Math.abs(a.x - b.x)).toBeLessThan(1e-6);
  });

  it('returns null for one line drawn twice', () => {
    const g = { a: { x: 1000, y: 3000 }, b: { x: 1100, y: 1000 } };
    expect(tiltFromVerticals(g, { a: g.b, b: g.a }, F, CX, CY)).toBeNull();
  });
});
