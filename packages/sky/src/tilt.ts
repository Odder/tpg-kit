/**
 * Camera tilt against the horizon ↔ "up" in the camera frame, in Pinpoint's
 * convention (rectify.ts): pitch φ = how far the optical axis points above
 * level (up +), roll ρ = rotation about it (positive = horizon tilted down to
 * the right, i.e. the picture rotated clockwise).
 *
 *   up = (−sinρ·cosφ, −cosρ·cosφ, sinφ)     (x right, y down, z forward)
 *
 * φ isn't limited to ±90°: tilting back past straight up (φ = 100°) is the
 * same "up" as φ = 80° with the picture upside down (ρ + 180°), and the
 * formula gives exactly that — so a drag can carry on through the zenith.
 * tiltFromUp returns the |φ| ≤ 90° form.
 */

import { normalize, type V3 } from './vec';

const DEG = Math.PI / 180;

export function upFromTilt(pitchDeg: number, rollDeg: number): V3 {
  const p = pitchDeg * DEG,
    r = rollDeg * DEG;
  return [-Math.sin(r) * Math.cos(p), -Math.cos(r) * Math.cos(p), Math.sin(p)];
}

/** Wrap an angle into (−180°, 180°]. */
export function wrapDeg(a: number): number {
  const w = ((((a + 180) % 360) + 360) % 360) - 180;
  return w === -180 ? 180 : w;
}

export function tiltFromUp(up: V3): { pitchDeg: number; rollDeg: number } {
  const u = normalize(up);
  return {
    pitchDeg: Math.asin(Math.max(-1, Math.min(1, u[2]))) / DEG,
    rollDeg: Math.atan2(-u[0], -u[1]) / DEG,
  };
}

/**
 * The same tilt the way a person would put it: the picture the right way up
 * (|ρ| ≤ 90°), so leaning back past straight up reads φ = 100°, roll 0° —
 * not φ = 80° upside down.
 */
export function uprightTilt(t: { pitchDeg: number; rollDeg: number }): { pitchDeg: number; rollDeg: number } {
  return Math.abs(t.rollDeg) <= 90 ? t : { pitchDeg: wrapDeg(180 - t.pitchDeg), rollDeg: wrapDeg(t.rollDeg + 180) };
}
