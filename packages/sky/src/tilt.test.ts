import { describe, expect, it } from 'vitest';
import { tiltFromVerticals } from '@tpg-kit/pinpoint';
import { tiltFromUp, upFromTilt, uprightTilt, wrapDeg } from './tilt';

describe('tilt ↔ up', () => {
  it('round-trips', () => {
    for (const [p, r] of [
      [0, 0],
      [15.7, -4.2],
      [-30, 12],
      [70, 175],
    ]) {
      const t = tiltFromUp(upFromTilt(p, r));
      expect(t.pitchDeg).toBeCloseTo(p, 9);
      expect(t.rollDeg).toBeCloseTo(r, 9);
    }
  });

  it('agrees with Pinpoint’s vertical-vanishing-point convention', () => {
    // Two world verticals seen by a camera pitched 12° up and rolled 3°: their
    // vanishing point is the projection of "up".
    const f = 1500,
      cx = 1000,
      cy = 750;
    const up = upFromTilt(12, 3);
    const vp = { x: cx + (f * up[0]) / up[2], y: cy + (f * up[1]) / up[2] };
    const seg = (bx: number) => ({ a: { x: bx, y: 1400 }, b: { x: bx + (vp.x - bx) * 0.1, y: 1400 + (vp.y - 1400) * 0.1 } });
    const t = tiltFromVerticals(seg(300), seg(1700), f, cx, cy)!;
    expect(t.pitchDeg).toBeCloseTo(12, 6);
    expect(t.rollDeg).toBeCloseTo(3, 6);
  });
});

describe('tilting past straight up', () => {
  it('pitch 100° is pitch 80° with the picture upside down', () => {
    const a = upFromTilt(100, 7),
      b = upFromTilt(80, 7 + 180);
    for (let i = 0; i < 3; i++) expect(a[i]).toBeCloseTo(b[i], 12);
    const t = tiltFromUp(a);
    expect(t.pitchDeg).toBeCloseTo(80, 9);
    expect(wrapDeg(t.rollDeg - 187)).toBeCloseTo(0, 9);
    // …which a person would rather read the right way up.
    const u = uprightTilt(t);
    expect(u.pitchDeg).toBeCloseTo(100, 9);
    expect(u.rollDeg).toBeCloseTo(7, 9);
    const back = upFromTilt(u.pitchDeg, u.rollDeg);
    for (let i = 0; i < 3; i++) expect(back[i]).toBeCloseTo(a[i], 12);
    expect(uprightTilt({ pitchDeg: -80, rollDeg: 179 })).toEqual({ pitchDeg: -100, rollDeg: -1 });
  });

  it('moves smoothly through the zenith', () => {
    // "Up" changes by the same small angle per step on both sides of 90°.
    const step = (p: number) => {
      const a = upFromTilt(p, 0),
        b = upFromTilt(p + 1, 0);
      return (Math.acos(a[0] * b[0] + a[1] * b[1] + a[2] * b[2]) * 180) / Math.PI;
    };
    for (const p of [88, 89.5, 90, 91, 120, 179.5]) expect(step(p)).toBeCloseTo(1, 9);
    expect(wrapDeg(181)).toBe(-179);
    expect(wrapDeg(-180)).toBe(180);
  });
});
