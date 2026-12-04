/**
 * Levenberg–Marquardt on a manifold, for whitened residuals (each residual
 * already divided by its σ, so cost = ½·χ²).
 *
 * The state is opaque: `retract(state, step)` applies a parameter increment
 * (rotations compose, unit vectors renormalise), and every iteration
 * linearises around the CURRENT state with a zero increment — so there are no
 * gimbal or pole singularities to worry about.
 *
 * The Jacobian is by central differences with a per-parameter step. Damping is
 * Marquardt-scaled (diag·(1+λ)), never additive: the parameters here span
 * radians, pixels and dimensionless distortion terms, and an additive λ would
 * swamp the small-curvature ones (the same lesson as Pinpoint's solver).
 */

import { invertSPD, solveSPD } from './vec';

export interface LmProblem<S> {
  /** Number of parameters in an increment. */
  dim: number;
  residuals: (s: S) => Float64Array;
  retract: (s: S, step: ArrayLike<number>) => S;
  /** Finite-difference step per parameter. */
  steps: number[];
}

export interface LmResult<S> {
  state: S;
  /** ½·Σr² at the solution. */
  cost: number;
  residuals: Float64Array;
  /** Jacobian at the solution, row-major (rows = residuals). */
  jacobian: Float64Array;
  /** (JᵀJ)⁻¹ — the parameter covariance for whitened residuals; null if singular. */
  covariance: number[][] | null;
  iterations: number;
  converged: boolean;
}

export function jacobianAt<S>(p: LmProblem<S>, s: S, r0?: Float64Array): Float64Array {
  const m = (r0 ?? p.residuals(s)).length;
  const J = new Float64Array(m * p.dim);
  const step = new Float64Array(p.dim);
  for (let j = 0; j < p.dim; j++) {
    const h = p.steps[j];
    step.fill(0);
    step[j] = h;
    const rp = p.residuals(p.retract(s, step));
    step[j] = -h;
    const rm = p.residuals(p.retract(s, step));
    for (let i = 0; i < m; i++) J[i * p.dim + j] = (rp[i] - rm[i]) / (2 * h);
  }
  return J;
}

export function normalMatrix(J: Float64Array, m: number, n: number, rows?: (i: number) => boolean): number[][] {
  const A = Array.from({ length: n }, () => new Array<number>(n).fill(0));
  for (let i = 0; i < m; i++) {
    if (rows && !rows(i)) continue;
    const o = i * n;
    for (let a = 0; a < n; a++) {
      const ja = J[o + a];
      if (ja === 0) continue;
      for (let b = a; b < n; b++) A[a][b] += ja * J[o + b];
    }
  }
  for (let a = 0; a < n; a++) for (let b = 0; b < a; b++) A[a][b] = A[b][a];
  return A;
}

const half2 = (r: Float64Array) => {
  let s = 0;
  for (let i = 0; i < r.length; i++) s += r[i] * r[i];
  return s / 2;
};

export function levenbergMarquardt<S>(p: LmProblem<S>, start: S, opts: { maxIter?: number; tol?: number } = {}): LmResult<S> {
  const maxIter = opts.maxIter ?? 50,
    tol = opts.tol ?? 1e-10;
  let s = start;
  let r = p.residuals(s);
  let cost = half2(r);
  let lambda = 1e-3;
  let iter = 0,
    converged = false;
  const n = p.dim;
  for (; iter < maxIter; iter++) {
    const J = jacobianAt(p, s, r);
    const m = r.length;
    const A = normalMatrix(J, m, n);
    const g = new Array<number>(n).fill(0);
    for (let i = 0; i < m; i++) for (let a = 0; a < n; a++) g[a] += J[i * n + a] * r[i];
    let improved = false;
    for (let tries = 0; tries < 12; tries++) {
      const D = A.map((row, a) => row.map((v, b) => (a === b ? v * (1 + lambda) + 1e-12 : v)));
      const dx = solveSPD(
        D,
        g.map((v) => -v),
      );
      if (!dx) {
        lambda *= 10;
        continue;
      }
      const sNew = p.retract(s, dx);
      const rNew = p.residuals(sNew);
      const cNew = half2(rNew);
      if (Number.isFinite(cNew) && cNew <= cost) {
        const rel = (cost - cNew) / Math.max(cost, 1e-300);
        s = sNew;
        r = rNew;
        cost = cNew;
        lambda = Math.max(1e-9, lambda / 5);
        improved = true;
        if (rel < tol) converged = true;
        break;
      }
      lambda *= 8;
    }
    if (!improved) {
      converged = true;
      break;
    }
    if (converged) break;
  }
  const J = jacobianAt(p, s, r);
  return {
    state: s,
    cost,
    residuals: r,
    jacobian: J,
    covariance: invertSPD(normalMatrix(J, r.length, n)),
    iterations: iter,
    converged,
  };
}
