/**
 * Image rectification for the "leveled" working surface.
 *
 * When the camera was tilted, we can warp the photo into what a dead-level
 * camera at the same spot would have seen — the rectifying homography
 *
 *   H = K · R · K⁻¹,   R = R_pitch(φ) · R_roll(ρ)
 *
 * where K is the pinhole intrinsics (focal f, optical centre cₓ,c_y) and R is
 * the tilt rotation (the same rotations the solver's angle model uses). H maps
 * a pixel in the tilted photo to its pixel in the leveled image. On that
 * leveled image the simple level-camera geometry is exact: vertical world
 * edges are vertical, constant-bearing lines are vertical columns.
 *
 * The SAME H drives the CSS warp (via `matrix3d`), the overlay positions and
 * the click-mapping, so the picture and the maths can never disagree. Computed
 * analytically in pixel space, so there are no CSS axis-sign guesses.
 *
 * Verified (rectify.test.ts): level tilt → identity; the vertical vanishing
 * point maps to infinity (w → 0); applyH ∘ invertH is the identity.
 */

const DEG = Math.PI / 180;

type Mat3 = number[]; // row-major 3×3

function mul3(a: Mat3, b: Mat3): Mat3 {
  const r = new Array(9).fill(0);
  for (let i = 0; i < 3; i++) for (let j = 0; j < 3; j++) for (let k = 0; k < 3; k++) r[i * 3 + j] += a[i * 3 + k] * b[k * 3 + j];
  return r;
}

/**
 * Rectifying homography (row-major 3×3) mapping tilted-photo pixels → leveled
 * pixels, for a camera pitched by `pitchDeg` (up +) and rolled by `rollDeg`.
 */
export function rectifyHomography(pitchDeg: number, rollDeg: number, focalPx: number, cx: number, cy: number): Mat3 {
  const f = focalPx;
  const cp = Math.cos(pitchDeg * DEG);
  const sp = Math.sin(pitchDeg * DEG);
  const cr = Math.cos(rollDeg * DEG);
  const sr = Math.sin(rollDeg * DEG);

  // Camera-frame rotations (x right, y down, z forward).
  const Rroll: Mat3 = [cr, -sr, 0, sr, cr, 0, 0, 0, 1];
  const Rpitch: Mat3 = [1, 0, 0, 0, cp, -sp, 0, sp, cp];
  const R = mul3(Rpitch, Rroll); // roll first, then pitch

  const K: Mat3 = [f, 0, cx, 0, f, cy, 0, 0, 1];
  const Kinv: Mat3 = [1 / f, 0, -cx / f, 0, 1 / f, -cy / f, 0, 0, 1];

  return mul3(mul3(K, R), Kinv);
}

/**
 * Post-translate H so the point (cx, cy) maps to itself — the rectification
 * pivots around it instead of drifting the whole image up/down the canvas.
 * Used to keep the photo centre anchored as the tilt changes.
 */
export function recenterH(H: Mat3, cx: number, cy: number): Mat3 {
  const c = applyH(H, cx, cy);
  if (!c) return H;
  const tx = cx - c.x;
  const ty = cy - c.y;
  // T·H with T = translate(tx, ty).
  return [H[0] + tx * H[6], H[1] + tx * H[7], H[2] + tx * H[8], H[3] + ty * H[6], H[4] + ty * H[7], H[5] + ty * H[8], H[6], H[7], H[8]];
}

/** Apply a homography to a point; null if it maps to/behind infinity (w ≤ 0). */
export function applyH(H: Mat3, x: number, y: number): { x: number; y: number } | null {
  const X = H[0] * x + H[1] * y + H[2];
  const Y = H[3] * x + H[4] * y + H[5];
  const W = H[6] * x + H[7] * y + H[8];
  if (!(W > 1e-6)) return null;
  return { x: X / W, y: Y / W };
}

/** Inverse of a 3×3 (row-major); null if singular. */
export function invertH(H: Mat3): Mat3 | null {
  const [a, b, c, d, e, f, g, h, i] = H;
  const A = e * i - f * h;
  const B = -(d * i - f * g);
  const C = d * h - e * g;
  const det = a * A + b * B + c * C;
  if (Math.abs(det) < 1e-12) return null;
  const id = 1 / det;
  return [
    A * id,
    (c * h - b * i) * id,
    (b * f - c * e) * id,
    B * id,
    (a * i - c * g) * id,
    (c * d - a * f) * id,
    C * id,
    (b * g - a * h) * id,
    (a * e - b * d) * id,
  ];
}

/** A line segment in tilted-photo pixels. */
export interface PhotoSegment {
  a: { x: number; y: number };
  b: { x: number; y: number };
}

/**
 * The tilt that makes two drawn real-world verticals vertical — the inverse
 * of `rectifyHomography`. Two such lines meet at the vertical vanishing point
 * v, and its viewing ray K⁻¹·v is the world's up axis in camera coordinates:
 *
 *   (−sinρ·cosφ, −cosρ·cosφ, sinφ)   ⇒   φ = asin(z),  ρ = atan2(−x, −y)
 *
 * Parallel lines put v at infinity (z = 0): a level camera, only rolled.
 * Null when the lines coincide, or would mean a tilt past ±80°.
 */
export function tiltFromVerticals(g1: PhotoSegment, g2: PhotoSegment, focalPx: number, cx: number, cy: number): { pitchDeg: number; rollDeg: number } | null {
  const cross = (u: number[], v: number[]) => [u[1] * v[2] - u[2] * v[1], u[2] * v[0] - u[0] * v[2], u[0] * v[1] - u[1] * v[0]];
  const line = (g: PhotoSegment) => cross([g.a.x, g.a.y, 1], [g.b.x, g.b.y, 1]);
  const v = cross(line(g1), line(g2));
  let d = [(v[0] - cx * v[2]) / focalPx, (v[1] - cy * v[2]) / focalPx, v[2]];
  const n = Math.hypot(d[0], d[1], d[2]);
  if (!(n > 1e-12)) return null;
  d = d.map((c) => c / n);
  if (d[1] > 0) d = d.map((c) => -c); // the up axis points up the frame
  const pitchDeg = Math.asin(Math.max(-1, Math.min(1, d[2]))) / DEG;
  const rollDeg = Math.atan2(-d[0], -d[1]) / DEG;
  if (!(Math.abs(pitchDeg) < 80) || !(Math.abs(rollDeg) < 80)) return null;
  return { pitchDeg, rollDeg };
}

/** Embed a row-major 2D homography into a CSS `matrix3d(...)` string. */
export function cssMatrix3d(H: Mat3): string {
  // matrix3d is column-major 4×4; a 2D homography drops the z row/column.
  const m = [H[0], H[3], 0, H[6], H[1], H[4], 0, H[7], 0, 0, 1, 0, H[2], H[5], 0, H[8]];
  return `matrix3d(${m.join(',')})`;
}
