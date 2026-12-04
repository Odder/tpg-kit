/**
 * Small 3-vector / 3×3-matrix kit for the sky solver. Matrices are row-major
 * `number[9]`; vectors are `[x, y, z]` tuples. Plain arrays on purpose — the
 * hot loops (projection, Jacobians) stay monomorphic and allocation-light.
 */

export type V3 = [number, number, number];
export type M3 = number[];

export const dot = (a: V3, b: V3): number => a[0] * b[0] + a[1] * b[1] + a[2] * b[2];

export const cross = (a: V3, b: V3): V3 => [a[1] * b[2] - a[2] * b[1], a[2] * b[0] - a[0] * b[2], a[0] * b[1] - a[1] * b[0]];

export const norm = (a: V3): number => Math.hypot(a[0], a[1], a[2]);

export function normalize(a: V3): V3 {
  const n = norm(a);
  return n > 0 ? [a[0] / n, a[1] / n, a[2] / n] : [0, 0, 0];
}

export const add = (a: V3, b: V3): V3 => [a[0] + b[0], a[1] + b[1], a[2] + b[2]];
export const sub = (a: V3, b: V3): V3 => [a[0] - b[0], a[1] - b[1], a[2] - b[2]];
export const scale = (a: V3, s: number): V3 => [a[0] * s, a[1] * s, a[2] * s];

/** Angle between two unit vectors, radians — atan2 form, exact near 0 and π. */
export const angleBetween = (a: V3, b: V3): number => Math.atan2(norm(cross(a, b)), dot(a, b));

export const mulMV = (m: M3, v: V3): V3 => [
  m[0] * v[0] + m[1] * v[1] + m[2] * v[2],
  m[3] * v[0] + m[4] * v[1] + m[5] * v[2],
  m[6] * v[0] + m[7] * v[1] + m[8] * v[2],
];

/** mᵀ·v. */
export const mulMtV = (m: M3, v: V3): V3 => [
  m[0] * v[0] + m[3] * v[1] + m[6] * v[2],
  m[1] * v[0] + m[4] * v[1] + m[7] * v[2],
  m[2] * v[0] + m[5] * v[1] + m[8] * v[2],
];

export function mulMM(a: M3, b: M3): M3 {
  const r = new Array<number>(9);
  for (let i = 0; i < 3; i++) for (let j = 0; j < 3; j++) r[i * 3 + j] = a[i * 3] * b[j] + a[i * 3 + 1] * b[3 + j] + a[i * 3 + 2] * b[6 + j];
  return r;
}

export const transpose = (m: M3): M3 => [m[0], m[3], m[6], m[1], m[4], m[7], m[2], m[5], m[8]];

export const IDENTITY: M3 = [1, 0, 0, 0, 1, 0, 0, 0, 1];

/** Rotation by the rotation vector w (axis·angle) — Rodrigues' formula. */
export function expRot(w: V3): M3 {
  const t = norm(w);
  if (t < 1e-12) return [1, -w[2], w[1], w[2], 1, -w[0], -w[1], w[0], 1];
  const [x, y, z] = [w[0] / t, w[1] / t, w[2] / t];
  const c = Math.cos(t),
    s = Math.sin(t),
    C = 1 - c;
  return [
    c + x * x * C,
    x * y * C - z * s,
    x * z * C + y * s,
    y * x * C + z * s,
    c + y * y * C,
    y * z * C - x * s,
    z * x * C - y * s,
    z * y * C + x * s,
    c + z * z * C,
  ];
}

/** Any unit vector perpendicular to `a`, and a second one completing the frame. */
export function tangentBasis(a: V3): [V3, V3] {
  const helper: V3 = Math.abs(a[0]) < 0.9 ? [1, 0, 0] : [0, 1, 0];
  const t1 = normalize(cross(a, helper));
  return [t1, cross(a, t1)];
}

/**
 * Best rotation R with R·from[i] ≈ to[i] (weighted), via Davenport's q-method:
 * the optimal quaternion is the top eigenvector of a 4×4 symmetric matrix.
 * Exact least squares (Wahba's problem) — no small-angle assumptions.
 */
export function wahba(from: V3[], to: V3[], weights?: number[]): M3 {
  let Bxx = 0,
    Bxy = 0,
    Bxz = 0,
    Byx = 0,
    Byy = 0,
    Byz = 0,
    Bzx = 0,
    Bzy = 0,
    Bzz = 0;
  for (let i = 0; i < from.length; i++) {
    const w = weights ? weights[i] : 1;
    const b = to[i],
      r = from[i];
    Bxx += w * b[0] * r[0];
    Bxy += w * b[0] * r[1];
    Bxz += w * b[0] * r[2];
    Byx += w * b[1] * r[0];
    Byy += w * b[1] * r[1];
    Byz += w * b[1] * r[2];
    Bzx += w * b[2] * r[0];
    Bzy += w * b[2] * r[1];
    Bzz += w * b[2] * r[2];
  }
  const tr = Bxx + Byy + Bzz;
  const zx = Byz - Bzy,
    zy = Bzx - Bxz,
    zz = Bxy - Byx;
  // K = [[S - tr·I, z], [zᵀ, tr]], S = B + Bᵀ
  const K = [
    [2 * Bxx - tr, Bxy + Byx, Bxz + Bzx, zx],
    [Bxy + Byx, 2 * Byy - tr, Byz + Bzy, zy],
    [Bxz + Bzx, Byz + Bzy, 2 * Bzz - tr, zz],
    [zx, zy, zz, tr],
  ];
  const q = topEigenvector4(K); // [qx, qy, qz, qw]
  const [x, y, z, w] = q;
  // Davenport's convention yields the attitude matrix A with A·r = b, A = R(q)ᵀ
  // for a scalar-last quaternion; build A directly.
  return [
    w * w + x * x - y * y - z * z,
    2 * (x * y + w * z),
    2 * (x * z - w * y),
    2 * (x * y - w * z),
    w * w - x * x + y * y - z * z,
    2 * (y * z + w * x),
    2 * (x * z + w * y),
    2 * (y * z - w * x),
    w * w - x * x - y * y + z * z,
  ];
}

/** Eigenvector of the largest eigenvalue of a symmetric 4×4 matrix (cyclic Jacobi). */
function topEigenvector4(A: number[][]): number[] {
  const a = A.map((r) => r.slice());
  const v = [
    [1, 0, 0, 0],
    [0, 1, 0, 0],
    [0, 0, 1, 0],
    [0, 0, 0, 1],
  ];
  for (let sweep = 0; sweep < 60; sweep++) {
    let off = 0;
    for (let p = 0; p < 4; p++) for (let q = p + 1; q < 4; q++) off += a[p][q] * a[p][q];
    if (off < 1e-30) break;
    for (let p = 0; p < 4; p++)
      for (let q = p + 1; q < 4; q++) {
        if (Math.abs(a[p][q]) < 1e-300) continue;
        const theta = (a[q][q] - a[p][p]) / (2 * a[p][q]);
        const t = Math.sign(theta || 1) / (Math.abs(theta) + Math.sqrt(theta * theta + 1));
        const c = 1 / Math.sqrt(t * t + 1),
          s = t * c;
        for (let k = 0; k < 4; k++) {
          const akp = a[k][p],
            akq = a[k][q];
          a[k][p] = c * akp - s * akq;
          a[k][q] = s * akp + c * akq;
        }
        for (let k = 0; k < 4; k++) {
          const apk = a[p][k],
            aqk = a[q][k];
          a[p][k] = c * apk - s * aqk;
          a[q][k] = s * apk + c * aqk;
        }
        for (let k = 0; k < 4; k++) {
          const vkp = v[k][p],
            vkq = v[k][q];
          v[k][p] = c * vkp - s * vkq;
          v[k][q] = s * vkp + c * vkq;
        }
      }
  }
  let best = 0;
  for (let i = 1; i < 4; i++) if (a[i][i] > a[best][best]) best = i;
  return [v[0][best], v[1][best], v[2][best], v[3][best]];
}

/**
 * Eigen-decomposition of a small symmetric matrix (cyclic Jacobi). Returns
 * eigenvalues ascending with their unit eigenvectors.
 */
export function symEigen(M: number[][]): { values: number[]; vectors: number[][] } {
  const n = M.length;
  const a = M.map((r) => r.slice());
  const v: number[][] = Array.from({ length: n }, (_, i) => Array.from({ length: n }, (_, j) => (i === j ? 1 : 0)));
  for (let sweep = 0; sweep < 100; sweep++) {
    let off = 0;
    for (let p = 0; p < n; p++) for (let q = p + 1; q < n; q++) off += a[p][q] * a[p][q];
    if (off < 1e-30) break;
    for (let p = 0; p < n; p++)
      for (let q = p + 1; q < n; q++) {
        if (Math.abs(a[p][q]) < 1e-300) continue;
        const theta = (a[q][q] - a[p][p]) / (2 * a[p][q]);
        const t = Math.sign(theta || 1) / (Math.abs(theta) + Math.sqrt(theta * theta + 1));
        const c = 1 / Math.sqrt(t * t + 1),
          s = t * c;
        for (let k = 0; k < n; k++) {
          const akp = a[k][p],
            akq = a[k][q];
          a[k][p] = c * akp - s * akq;
          a[k][q] = s * akp + c * akq;
        }
        for (let k = 0; k < n; k++) {
          const apk = a[p][k],
            aqk = a[q][k];
          a[p][k] = c * apk - s * aqk;
          a[q][k] = s * apk + c * aqk;
        }
        for (let k = 0; k < n; k++) {
          const vkp = v[k][p],
            vkq = v[k][q];
          v[k][p] = c * vkp - s * vkq;
          v[k][q] = s * vkp + c * vkq;
        }
      }
  }
  const idx = Array.from({ length: n }, (_, i) => i).sort((x, y) => a[x][x] - a[y][y]);
  return { values: idx.map((i) => a[i][i]), vectors: idx.map((i) => v.map((row) => row[i])) };
}

/** Solve the symmetric positive-definite system A·x = b (Cholesky); null if singular. */
export function solveSPD(A: number[][], b: number[]): number[] | null {
  const n = b.length;
  const L = A.map((r) => r.slice());
  for (let j = 0; j < n; j++) {
    let d = L[j][j];
    for (let k = 0; k < j; k++) d -= L[j][k] * L[j][k];
    if (!(d > 0)) return null;
    L[j][j] = Math.sqrt(d);
    for (let i = j + 1; i < n; i++) {
      let s = L[i][j];
      for (let k = 0; k < j; k++) s -= L[i][k] * L[j][k];
      L[i][j] = s / L[j][j];
    }
  }
  const y = new Array<number>(n);
  for (let i = 0; i < n; i++) {
    let s = b[i];
    for (let k = 0; k < i; k++) s -= L[i][k] * y[k];
    y[i] = s / L[i][i];
  }
  const x = new Array<number>(n);
  for (let i = n - 1; i >= 0; i--) {
    let s = y[i];
    for (let k = i + 1; k < n; k++) s -= L[k][i] * x[k];
    x[i] = s / L[i][i];
  }
  return x;
}

/** Inverse of a symmetric positive-definite matrix; null if singular. */
export function invertSPD(A: number[][]): number[][] | null {
  const n = A.length;
  const cols: number[][] = [];
  for (let j = 0; j < n; j++) {
    const e = new Array<number>(n).fill(0);
    e[j] = 1;
    const x = solveSPD(A, e);
    if (!x) return null;
    cols.push(x);
  }
  return Array.from({ length: n }, (_, i) => Array.from({ length: n }, (_, j) => cols[j][i]));
}
