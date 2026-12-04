import type { Coordinate, Point, CombinationResult } from '@tpg-kit/geo';
import { getGpuDevice } from './gpu-geo';
import { startTimer } from '@tpg-kit/base';
import phase2ShaderSource from './gpu-midpoints.wgsl.ts';

const DEG_TO_RAD = Math.PI / 180;
const EARTH_RADIUS_KM = 6371;
const K_PER_A = 100; // Must match shader constant

// Phase 1 shader: best-1-per-A (fast, one vec4 output per A)
const phase1ShaderSource = /* wgsl */ `
@group(0) @binding(0) var<storage, read> points_a: array<vec4<f32>>;
@group(0) @binding(1) var<storage, read> points_b: array<vec4<f32>>;
@group(0) @binding(2) var<uniform> tgt_vec: vec4<f32>;
@group(0) @binding(3) var<uniform> counts: vec4<u32>;
@group(0) @binding(4) var<uniform> thresh: vec4<f32>;
@group(0) @binding(5) var<storage, read_write> out_best: array<vec4<f32>>;

@compute @workgroup_size(64)
fn main(@builtin(global_invocation_id) gid: vec3<u32>) {
  let i = gid.x;
  if (i >= counts.x) { return; }

  let a = points_a[i].xyz;
  var best_score = -1.0e30;
  var best_pair_dot = -1.0e30;
  var best_idx = 0.0;
  var found = 0.0;

  for (var j: u32 = 0u; j < 16384u; j = j + 1u) {
    if (j >= counts.y) { break; }
    let b = points_b[j].xyz;
    let pair_dot = dot(a, b);
    if (pair_dot > thresh.x) { continue; }
    let s = a + b;
    let den2 = dot(s, s);
    if (den2 <= 1.0e-20) { continue; }
    let mid_num = dot(s, tgt_vec.xyz);
    let score = (mid_num * abs(mid_num)) / den2;
    if (found < 0.5 || score > best_score || (score == best_score && pair_dot > best_pair_dot)) {
      best_score = score;
      best_pair_dot = pair_dot;
      best_idx = f32(j);
      found = 1.0;
    }
  }
  out_best[i] = vec4<f32>(best_score, best_pair_dot, best_idx, found);
}
`;

// Cached pipelines per device
let p1Pipeline: GPUComputePipeline | null = null;
let p2Pipeline: GPUComputePipeline | null = null;
let cachedDevice: GPUDevice | null = null;

function getPipelines(device: GPUDevice): { phase1: GPUComputePipeline; phase2: GPUComputePipeline } {
  if (p1Pipeline && p2Pipeline && cachedDevice === device) {
    return { phase1: p1Pipeline, phase2: p2Pipeline };
  }

  p1Pipeline = device.createComputePipeline({
    layout: 'auto',
    compute: { module: device.createShaderModule({ code: phase1ShaderSource }), entryPoint: 'main' },
  });
  p2Pipeline = device.createComputePipeline({
    layout: 'auto',
    compute: { module: device.createShaderModule({ code: phase2ShaderSource }), entryPoint: 'main' },
  });
  cachedDevice = device;
  return { phase1: p1Pipeline, phase2: p2Pipeline };
}

// ---- Helpers ----

function toCartesianF32(points: (Coordinate | Point)[]): Float32Array {
  const data = new Float32Array(points.length * 4);
  for (let i = 0; i < points.length; i++) {
    const latRad = points[i].lat * DEG_TO_RAD;
    const lngRad = points[i].lng * DEG_TO_RAD;
    const cosLat = Math.cos(latRad);
    const off = i * 4;
    data[off] = cosLat * Math.cos(lngRad);
    data[off + 1] = cosLat * Math.sin(lngRad);
    data[off + 2] = Math.sin(latRad);
    data[off + 3] = 0;
  }
  return data;
}

function coordToUnitVec(c: Coordinate): [number, number, number] {
  const latR = c.lat * DEG_TO_RAD;
  const lngR = c.lng * DEG_TO_RAD;
  const cl = Math.cos(latR);
  return [cl * Math.cos(lngR), cl * Math.sin(lngR), Math.sin(latR)];
}

function unitVecToCoord(x: number, y: number, z: number): Coordinate {
  return {
    lat: Math.atan2(z, Math.sqrt(x * x + y * y)) / DEG_TO_RAD,
    lng: Math.atan2(y, x) / DEG_TO_RAD,
  };
}

function clampUnit(x: number): number {
  return Math.max(-1, Math.min(1, x));
}
function distanceFromDot(d: number): number {
  return EARTH_RADIUS_KM * Math.acos(clampUnit(d));
}

function computeF64Distance(pA: Coordinate | Point, pB: Coordinate | Point, targetVec: [number, number, number]): number {
  const [ax, ay, az] = coordToUnitVec(pA);
  const [bx, by, bz] = coordToUnitVec(pB);
  const sx = ax + bx,
    sy = ay + by,
    sz = az + bz;
  const norm = Math.sqrt(sx * sx + sy * sy + sz * sz);
  if (norm < 1e-15) return Infinity;
  const mx = sx / norm,
    my = sy / norm,
    mz = sz / norm;
  return distanceFromDot(mx * targetVec[0] + my * targetVec[1] + mz * targetVec[2]);
}

// ---- Shared dispatch logic ----

interface BTile {
  begin: number;
  count: number;
  buffer: GPUBuffer;
}

function createBTiles(device: GPUDevice, cartB: Float32Array, numB: number): BTile[] {
  const B_CHUNK = 16384;
  const tiles: BTile[] = [];
  for (let bBegin = 0; bBegin < numB; bBegin += B_CHUNK) {
    const bEnd = Math.min(numB, bBegin + B_CHUNK);
    const bSlice = cartB.subarray(bBegin * 4, bEnd * 4);
    const buf = device.createBuffer({ size: bSlice.byteLength, usage: GPUBufferUsage.STORAGE | GPUBufferUsage.COPY_DST });
    device.queue.writeBuffer(buf, 0, bSlice.buffer as ArrayBuffer, bSlice.byteOffset, bSlice.byteLength);
    tiles.push({ begin: bBegin, count: bEnd - bBegin, buffer: buf });
  }
  return tiles;
}

/**
 * Phase 1: Run best-1-per-A across all A points.
 * Returns per-A best: { globalAIdx, globalBIdx, score }[]
 */
async function runPhase1(
  device: GPUDevice,
  pipeline: GPUComputePipeline,
  cartA: Float32Array,
  numA: number,
  bTiles: BTile[],
  targetBuffer: GPUBuffer,
  countsBuffer: GPUBuffer,
  threshBuffer: GPUBuffer,
  pointsA: (Coordinate | Point)[],
  pointsB: (Coordinate | Point)[],
  targetVec: [number, number, number],
  limit: number,
): Promise<{ aIdx: number; bIdx: number; score: number; dist: number }[]> {
  const A_CHUNK = 8192;
  const countsData = new Uint32Array(4);

  // Per-A tracking
  const bestScore = new Float32Array(numA);
  const bestBIdx = new Int32Array(numA);
  const bestFound = new Uint8Array(numA);
  bestScore.fill(-1e30);
  bestBIdx.fill(-1);

  for (let aBegin = 0; aBegin < numA; aBegin += A_CHUNK) {
    const aEnd = Math.min(numA, aBegin + A_CHUNK);
    const aCount = aEnd - aBegin;
    const aSlice = cartA.subarray(aBegin * 4, aEnd * 4);

    const aBuffer = device.createBuffer({ size: aSlice.byteLength, usage: GPUBufferUsage.STORAGE | GPUBufferUsage.COPY_DST });
    device.queue.writeBuffer(aBuffer, 0, aSlice.buffer as ArrayBuffer, aSlice.byteOffset, aSlice.byteLength);

    const outSize = aCount * 16; // 1 vec4 per A
    const outBuffer = device.createBuffer({ size: outSize, usage: GPUBufferUsage.STORAGE | GPUBufferUsage.COPY_SRC });
    const readBuffer = device.createBuffer({ size: outSize, usage: GPUBufferUsage.MAP_READ | GPUBufferUsage.COPY_DST });

    for (const bTile of bTiles) {
      countsData[0] = aCount;
      countsData[1] = bTile.count;
      device.queue.writeBuffer(countsBuffer, 0, countsData);

      const bindGroup = device.createBindGroup({
        layout: pipeline.getBindGroupLayout(0),
        entries: [
          { binding: 0, resource: { buffer: aBuffer } },
          { binding: 1, resource: { buffer: bTile.buffer } },
          { binding: 2, resource: { buffer: targetBuffer } },
          { binding: 3, resource: { buffer: countsBuffer } },
          { binding: 4, resource: { buffer: threshBuffer } },
          { binding: 5, resource: { buffer: outBuffer } },
        ],
      });

      const encoder = device.createCommandEncoder();
      const pass = encoder.beginComputePass();
      pass.setPipeline(pipeline);
      pass.setBindGroup(0, bindGroup);
      pass.dispatchWorkgroups(Math.ceil(aCount / 64));
      pass.end();
      encoder.copyBufferToBuffer(outBuffer, 0, readBuffer, 0, outSize);
      device.queue.submit([encoder.finish()]);

      await readBuffer.mapAsync(GPUMapMode.READ);
      const out = new Float32Array(readBuffer.getMappedRange().slice(0));
      readBuffer.unmap();

      for (let i = 0; i < aCount; i++) {
        const base = i * 4;
        if (out[base + 3] < 0.5) continue;
        const score = out[base];
        const localB = Math.round(out[base + 2]);
        const globalB = bTile.begin + Math.max(0, Math.min(bTile.count - 1, localB));
        const globalA = aBegin + i;

        if (!bestFound[globalA] || score > bestScore[globalA]) {
          bestFound[globalA] = 1;
          bestScore[globalA] = score;
          bestBIdx[globalA] = globalB;
        }
      }
    }

    aBuffer.destroy();
    outBuffer.destroy();
    readBuffer.destroy();
  }

  // Collect results with f64 re-ranking.
  // The f32 GPU scores lack precision for midpoints near the target (all round to ~1.0),
  // so we recompute f64 distances on CPU to break ties accurately.
  const results: { aIdx: number; bIdx: number; score: number; dist: number }[] = [];
  for (let i = 0; i < numA; i++) {
    if (!bestFound[i] || bestBIdx[i] < 0) continue;
    results.push({ aIdx: i, bIdx: bestBIdx[i], score: bestScore[i], dist: 0 });
  }

  // Adaptive threshold approach to handle f32 precision limits:
  // 1) Take initial top-limit by f32 score, compute their true f64 distances
  // 2) Find the Nth (worst) f64 distance among those
  // 3) Convert (Nth distance + margin) to an f32 score threshold
  // 4) Include ALL A points whose f32 score >= threshold (they might beat Nth in f64)
  // 5) Recompute f64 for the expanded set, sort by true distance
  //
  // Near score=1.0, f32 has ~1 ULP = 2^-23 ≈ 1.19e-7 precision, which corresponds
  // to ~3km of indistinguishable distances. We use 5km margin to be safe.
  results.sort((a, b) => b.score - a.score);
  const initialCut = Math.min(results.length, limit);

  // Compute f64 distances for initial top-limit candidates
  let nthDist = 0;
  for (let i = 0; i < initialCut; i++) {
    results[i].dist = computeF64Distance(pointsA[results[i].aIdx], pointsB[results[i].bIdx], targetVec);
    if (results[i].dist > nthDist) nthDist = results[i].dist;
  }

  // Convert (Nth distance + margin) to f32 score threshold
  const F64_MARGIN_KM = 5.0;
  const angleThreshold = (nthDist + F64_MARGIN_KM) / EARTH_RADIUS_KM;
  const scoreThreshold = angleThreshold < Math.PI ? Math.cos(angleThreshold) ** 2 : 0;

  // Expand: include all results beyond initialCut that have f32 score >= threshold
  // (results are sorted by score desc, so we can stop at first miss)
  let expandedCount = initialCut;
  for (let i = initialCut; i < results.length; i++) {
    if (results[i].score >= scoreThreshold) {
      expandedCount = i + 1;
    } else {
      break;
    }
  }

  // Compute f64 for newly included entries
  for (let i = initialCut; i < expandedCount; i++) {
    results[i].dist = computeF64Distance(pointsA[results[i].aIdx], pointsB[results[i].bIdx], targetVec);
  }

  console.log(
    `[GPU] Phase 1 f64 re-rank: initial=${initialCut}, expanded=${expandedCount} (+${expandedCount - initialCut}), nthDist=${nthDist.toFixed(3)}km, scoreThreshold=${scoreThreshold}`,
  );

  // Sort the expanded set by true f64 distance
  const expanded = results.slice(0, expandedCount);
  expanded.sort((a, b) => a.dist - b.dist);
  return expanded;
}

/**
 * Phase 2: Run top-K-per-A for a small set of refined A points.
 * Returns all candidates { globalAIdx, globalBIdx, score }[]
 */
async function runPhase2(
  device: GPUDevice,
  pipeline: GPUComputePipeline,
  cartA: Float32Array,
  refinedAIndices: number[],
  bTiles: BTile[],
  targetBuffer: GPUBuffer,
  countsBuffer: GPUBuffer,
  threshBuffer: GPUBuffer,
): Promise<{ aIdx: number; bIdx: number; score: number; dist: number }[]> {
  const refinedCount = refinedAIndices.length;
  if (refinedCount === 0) return [];

  // Pack refined A points into a contiguous buffer
  const refinedCart = new Float32Array(refinedCount * 4);
  for (let i = 0; i < refinedCount; i++) {
    const srcOff = refinedAIndices[i] * 4;
    refinedCart[i * 4] = cartA[srcOff];
    refinedCart[i * 4 + 1] = cartA[srcOff + 1];
    refinedCart[i * 4 + 2] = cartA[srcOff + 2];
    refinedCart[i * 4 + 3] = 0;
  }

  const aBuffer = device.createBuffer({ size: refinedCart.byteLength, usage: GPUBufferUsage.STORAGE | GPUBufferUsage.COPY_DST });
  device.queue.writeBuffer(aBuffer, 0, refinedCart);

  const outSize = refinedCount * K_PER_A * 16; // K_PER_A vec4s per A
  const outBuffer = device.createBuffer({ size: outSize, usage: GPUBufferUsage.STORAGE | GPUBufferUsage.COPY_SRC });
  const readBuffer = device.createBuffer({ size: outSize, usage: GPUBufferUsage.MAP_READ | GPUBufferUsage.COPY_DST });
  const countsData = new Uint32Array(4);

  // Per-refined-A tracking: K_PER_A slots each
  const slotScores = new Float32Array(refinedCount * K_PER_A);
  const slotBIdxs = new Int32Array(refinedCount * K_PER_A);
  const slotCounts = new Uint8Array(refinedCount);
  slotScores.fill(-1e30);
  slotBIdxs.fill(-1);

  try {
    for (const bTile of bTiles) {
      countsData[0] = refinedCount;
      countsData[1] = bTile.count;
      device.queue.writeBuffer(countsBuffer, 0, countsData);

      const bindGroup = device.createBindGroup({
        layout: pipeline.getBindGroupLayout(0),
        entries: [
          { binding: 0, resource: { buffer: aBuffer } },
          { binding: 1, resource: { buffer: bTile.buffer } },
          { binding: 2, resource: { buffer: targetBuffer } },
          { binding: 3, resource: { buffer: countsBuffer } },
          { binding: 4, resource: { buffer: threshBuffer } },
          { binding: 5, resource: { buffer: outBuffer } },
        ],
      });

      const encoder = device.createCommandEncoder();
      const pass = encoder.beginComputePass();
      pass.setPipeline(pipeline);
      pass.setBindGroup(0, bindGroup);
      pass.dispatchWorkgroups(Math.ceil(refinedCount / 64));
      pass.end();
      encoder.copyBufferToBuffer(outBuffer, 0, readBuffer, 0, outSize);
      device.queue.submit([encoder.finish()]);

      await readBuffer.mapAsync(GPUMapMode.READ);
      const out = new Float32Array(readBuffer.getMappedRange().slice(0));
      readBuffer.unmap();

      // Merge tile results into per-refined-A slots
      for (let i = 0; i < refinedCount; i++) {
        const gpuBase = i * K_PER_A * 4;
        const slotBase = i * K_PER_A;

        for (let k = 0; k < K_PER_A; k++) {
          const off = gpuBase + k * 4;
          if (out[off + 3] < 0.5) continue;

          const score = out[off];
          const localB = Math.round(out[off + 2]);
          const globalB = bTile.begin + Math.max(0, Math.min(bTile.count - 1, localB));
          const curCount = slotCounts[i];

          if (curCount < K_PER_A) {
            const slot = slotBase + curCount;
            slotScores[slot] = score;
            slotBIdxs[slot] = globalB;
            slotCounts[i] = curCount + 1;
          } else {
            let worstSlot = slotBase;
            let worstScore = slotScores[slotBase];
            for (let s = 1; s < K_PER_A; s++) {
              if (slotScores[slotBase + s] < worstScore) {
                worstScore = slotScores[slotBase + s];
                worstSlot = slotBase + s;
              }
            }
            if (score > worstScore) {
              slotScores[worstSlot] = score;
              slotBIdxs[worstSlot] = globalB;
            }
          }
        }
      }
    }
  } finally {
    aBuffer.destroy();
    outBuffer.destroy();
    readBuffer.destroy();
  }

  // Collect all valid candidates
  const candidates: { aIdx: number; bIdx: number; score: number; dist: number }[] = [];
  for (let i = 0; i < refinedCount; i++) {
    const globalA = refinedAIndices[i];
    const cnt = slotCounts[i];
    const slotBase = i * K_PER_A;
    for (let k = 0; k < cnt; k++) {
      if (slotBIdxs[slotBase + k] < 0) continue;
      candidates.push({ aIdx: globalA, bIdx: slotBIdxs[slotBase + k], score: slotScores[slotBase + k], dist: 0 });
    }
  }
  return candidates;
}

// ---- Public API ----

/**
 * Find top N midpoints using WebGPU (two-phase approach).
 *
 * Phase 1: Fast best-1-per-A across all N points → identify top A points
 * Phase 2: Detailed top-100-per-A for just those A points → exhaustive ranking
 *
 * Phase 2 dispatches only ~limit threads (e.g. 100), so it's nearly free.
 */
export async function gpuFindTopMidpoints(
  pointsA: (Coordinate | Point)[],
  pointsB: (Coordinate | Point)[],
  target: Coordinate,
  limit: number,
  minDistanceKm: number = 0,
): Promise<CombinationResult[]> {
  const device = getGpuDevice();
  if (!device) throw new Error('GPU not initialized');

  const timer = startTimer('GPU', 'findTopMidpoints');
  const numA = pointsA.length;
  const numB = pointsB.length;

  const convertTimer = startTimer('GPU', 'findTopMidpoints:convert');
  const cartA = toCartesianF32(pointsA);
  const cartB = toCartesianF32(pointsB);
  const targetVec = coordToUnitVec(target);
  const minDistM = minDistanceKm * 1000;
  const maxDotForMin = minDistM > 0 ? Math.cos(minDistM / (EARTH_RADIUS_KM * 1000)) : 1;
  convertTimer.stop({ numA, numB });

  const { phase1, phase2 } = getPipelines(device);

  // Shared uniforms
  const targetBuffer = device.createBuffer({ size: 16, usage: GPUBufferUsage.UNIFORM | GPUBufferUsage.COPY_DST });
  device.queue.writeBuffer(targetBuffer, 0, new Float32Array([targetVec[0], targetVec[1], targetVec[2], 0]));

  const countsBuffer = device.createBuffer({ size: 16, usage: GPUBufferUsage.UNIFORM | GPUBufferUsage.COPY_DST });

  const threshBuffer = device.createBuffer({ size: 16, usage: GPUBufferUsage.UNIFORM | GPUBufferUsage.COPY_DST });
  device.queue.writeBuffer(threshBuffer, 0, new Float32Array([maxDotForMin, 0, 0, 0]));

  const bTiles = createBTiles(device, cartB, numB);

  try {
    // Phase 1: fast best-1-per-A
    const p1Timer = startTimer('GPU', 'findTopMidpoints:phase1');
    const phase1Results = await runPhase1(device, phase1, cartA, numA, bTiles, targetBuffer, countsBuffer, threshBuffer, pointsA, pointsB, targetVec, limit);
    const refinedCount = Math.min(phase1Results.length, limit);
    p1Timer.stop({ totalA: numA, bTiles: bTiles.length, candidates: phase1Results.length, refined: refinedCount });

    // Phase 2: detailed top-K-per-A for top A points only
    const p2Timer = startTimer('GPU', 'findTopMidpoints:phase2');
    const refinedAIndices = phase1Results.slice(0, refinedCount).map((r) => r.aIdx);
    const phase2Candidates = await runPhase2(device, phase2, cartA, refinedAIndices, bTiles, targetBuffer, countsBuffer, threshBuffer);
    p2Timer.stop({ refinedA: refinedCount, bTiles: bTiles.length, candidates: phase2Candidates.length });

    // Recompute f64 distances for Phase 2 candidates and sort by actual distance
    const sortTimer = startTimer('GPU', 'findTopMidpoints:sort');
    for (const c of phase2Candidates) {
      c.dist = computeF64Distance(pointsA[c.aIdx], pointsB[c.bIdx], targetVec);
    }
    phase2Candidates.sort((a, b) => a.dist - b.dist);
    const picked = phase2Candidates.slice(0, limit);
    sortTimer.stop({ picked: picked.length });

    // Build final results (f64 midpoint + distances already computed)
    const finalTimer = startTimer('GPU', 'findTopMidpoints:final');
    const results: CombinationResult[] = [];
    for (const c of picked) {
      const pA = pointsA[c.aIdx];
      const pB = pointsB[c.bIdx];

      const [ax, ay, az] = coordToUnitVec(pA);
      const [bx, by, bz] = coordToUnitVec(pB);
      const sx = ax + bx,
        sy = ay + by,
        sz = az + bz;
      const norm = Math.sqrt(sx * sx + sy * sy + sz * sz);
      const mx = norm > 1e-15 ? sx / norm : ax;
      const my = norm > 1e-15 ? sy / norm : ay;
      const mz = norm > 1e-15 ? sz / norm : az;

      const midpoint = unitVecToCoord(mx, my, mz);
      const pairDot = ax * bx + ay * by + az * bz;
      const distAB = distanceFromDot(pairDot);

      results.push({ pointA: pA, pointB: pB, midpoint, distanceToTarget: c.dist, distanceAB: distAB });
    }
    finalTimer.stop({ results: results.length });

    timer.stop({ numA, numB, combinations: numA * numB, limit, returned: results.length, refinedA: refinedCount, bTiles: bTiles.length });
    return results;
  } finally {
    for (const tile of bTiles) tile.buffer.destroy();
    targetBuffer.destroy();
    countsBuffer.destroy();
    threshBuffer.destroy();
  }
}
