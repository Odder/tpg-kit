// The kernels geo has no plain-JS twin for (Voronoi, contours, all midpoints, the strategy) are
// pinned by what they do: their geometry checked against geo, and their output on fixed seeded
// inputs pinned by a SHA-256, so a rebuild that changes a result fails here. CSV is checked
// against @tpg-kit/import's parseCSV, its plain-JS twin.
import { createHash } from 'node:crypto';
import { beforeAll, describe, expect, it, vi } from 'vitest';
import { getDistance, getMidpoint, voronoiCellsToGeoJSON, type Coordinate } from '@tpg-kit/geo';
import { parseCSV } from '@tpg-kit/import';
import {
  init,
  wasmComputeAllMidpoints,
  wasmComputeAllMidpointsFast,
  wasmComputeStrategy,
  wasmComputeVoronoi,
  wasmGenerateMergedContours,
  wasmParseCSVBytes,
} from './index';
import { DISTANCE_REL, MIDPOINT_KM, geoWasmBytes, randomPoint, randomPoints, rng } from './equivalence.test-utils';

const sha256 = (data: string | Uint8Array) => createHash('sha256').update(data).digest('hex');
const bytesOf = (a: Float64Array) => new Uint8Array(a.buffer, a.byteOffset, a.byteLength);

beforeAll(async () => {
  expect(await init(geoWasmBytes())).toBe(true);
  // The Rust side logs its timings through console.log.
  vi.spyOn(console, 'log').mockImplementation(() => {});
});

describe('wasmComputeVoronoi', () => {
  const r = rng(7);
  const points = randomPoints(r, 400).map((p, i) => ({ ...p, setId: i % 3 }));

  it('gives every point a cell whose vertices are nearest to it', () => {
    const cells = wasmComputeVoronoi(points)!;
    expect(cells).toHaveLength(points.length);
    expect(new Set(cells.map((c) => c.point_index)).size).toBe(points.length);
    const byPoint = new Map(cells.map((c) => [c.point_index, c]));
    for (const cell of cells) {
      expect(cell.set_id).toBe(points[cell.point_index].setId);
      expect(cell.coords.length).toBeGreaterThanOrEqual(3);
      expect(cell.color_index).toBeGreaterThanOrEqual(0);
      expect(cell.color_index).toBeLessThan(8);
      for (const n of cell.neighbors) {
        expect(byPoint.get(n)!.neighbors).toContain(cell.point_index); // Delaunay edges go both ways
        expect(byPoint.get(n)!.color_index).not.toBe(cell.color_index); // a proper colouring
      }
      const own = points[cell.point_index];
      for (const [lng, lat] of cell.coords) {
        const vertex: Coordinate = { lat, lng };
        const mine = getDistance(vertex, own);
        let nearest = Infinity;
        for (const p of points) nearest = Math.min(nearest, getDistance(vertex, p));
        expect(mine - nearest).toBeLessThanOrEqual(1e-6);
      }
    }
  });

  it('feeds voronoiCellsToGeoJSON', () => {
    const cells = wasmComputeVoronoi(points)!;
    const fc = voronoiCellsToGeoJSON({ cells, generators: points, cellProperties: (c) => ({ set: c.set_id }) });
    // One fill and one outline per cell.
    expect(fc.features.filter((f) => f.properties!.kind === 'fill')).toHaveLength(cells.length);
    expect(fc.features.filter((f) => f.properties!.kind === 'outline')).toHaveLength(cells.length);
  });

  it('is pinned on a seeded input', () => {
    expect(sha256(JSON.stringify(wasmComputeVoronoi(points)))).toBe('e730e0a0c07e90d282bca41066ebef95f32cd4b03b071a7b8c710afd0a206f90');
  });
});

describe('wasmGenerateMergedContours', () => {
  const r = rng(8);
  const sources = randomPoints(r, 12);
  const target = randomPoint(r);
  const thresholds = [300, 1500];

  it('draws, per threshold, where a midpoint with a source is that far from the target', () => {
    const fc = wasmGenerateMergedContours(sources, target, thresholds, 90)!;
    expect(fc.type).toBe('FeatureCollection');
    expect(fc.features.length).toBeGreaterThan(0);
    for (const f of fc.features) {
      const threshold = f.properties!.threshold as number;
      expect(thresholds).toContain(threshold);
      if (f.geometry.type !== 'LineString') {
        expect(f.geometry.type).toBe('Polygon');
        continue;
      }
      for (const [lng, lat] of f.geometry.coordinates) {
        // Some source's midpoint with this vertex lies on the threshold (the union's corners sit
        // on a straight edge between two such vertices, so allow a little).
        const off = Math.min(...sources.map((s) => Math.abs(getDistance(getMidpoint(s, { lat, lng }), target) - threshold)));
        expect(off).toBeLessThanOrEqual(threshold * 0.02);
      }
    }
  });

  it('is pinned on a seeded input', () => {
    expect(sha256(JSON.stringify(wasmGenerateMergedContours(sources, target, thresholds, 90)))).toBe(
      '9b5d4260abc13195006fb33a127711ed0aa7c00e2294d6db86508eb74c96a262',
    );
  });
});

describe('wasmComputeAllMidpoints and MidpointDataView', () => {
  it('give every pair, with geo midpoints and distances', () => {
    const r = rng(9);
    const A = randomPoints(r, 15);
    const B = randomPoints(r, 20);
    const view = wasmComputeAllMidpointsFast(A, B);
    const all = wasmComputeAllMidpoints(A, B);
    expect(view.length).toBe(A.length * B.length);
    expect(all).toEqual(view.slice(0));
    expect(view.map((c) => c.midpoint)).toEqual(view.getAllMidpoints());
    const seen = new Set<string>();
    for (let i = 0; i < view.length; i++) {
      const c = view.getResult(i);
      seen.add(`${A.indexOf(c.pointA)}:${B.indexOf(c.pointB)}`);
      expect(view.getMidpoint(i)).toEqual(c.midpoint);
      if (getDistance(c.pointA, c.pointB) < 19_900) {
        expect(getDistance(c.midpoint, getMidpoint(c.pointA, c.pointB))).toBeLessThanOrEqual(MIDPOINT_KM);
      }
      const d = getDistance(c.pointA, c.pointB);
      expect(Math.abs(view.getDistanceAB(i) - d)).toBeLessThanOrEqual(DISTANCE_REL * d + 1e-9);
    }
    expect(seen.size).toBe(A.length * B.length);
  });
});

describe('wasmParseCSVBytes', () => {
  const csvFile = (text: string) => new File([text], 'points.csv', { type: 'text/csv' });
  const cases: Record<string, string> = {
    'a lat,lng header': 'lat,lng\n48.8566,2.3522\n41.9028,12.4964\n-33.8688,151.2093\n',
    'a name column first': 'name,latitude,longitude\nPlace 1,48.8566,2.3522\nPlace 2,-22.9068,-43.1729\n',
    'longitude before latitude': 'lng,lat\n2.3522,48.8566\n12.4964,41.9028\n',
    'no header': '48.8566,2.3522\n41.9028,12.4964\n35.6762,139.6503\n',
    'CRLF, comments, blank lines and an out-of-range row': '# my points\r\nlat,lng\r\n48.8566,2.3522\r\n\r\n95,10\r\n41.9028,12.4964\r\n',
    'semicolons': 'lat;lng\n48.8566;2.3522\n41.9028;12.4964\n',
  };

  for (const [label, text] of Object.entries(cases)) {
    it(`reads ${label} as parseCSV does`, async () => {
      const wasm = await wasmParseCSVBytes(csvFile(text), 7);
      const js = parseCSV(text, { defaultRadius: 7 });
      expect(wasm.map((p) => [p.lat, p.lng])).toEqual(js.map((p) => [p.lat, p.lng]));
      expect(wasm.every((p) => p.radius === 7)).toBe(true);
    });
  }
});

describe('wasmComputeStrategy', () => {
  // A small synthetic group game: 3 teams of 3, a pool of 64 places.
  const r = rng(11);
  const teams = 3;
  const members = 3;
  const poolSize = 64;
  const input = () => ({
    memberCounts: new Uint32Array(teams).fill(members),
    currentDistances: Float64Array.from({ length: teams * members }, () => Math.round(r() * 3000)),
    enabledMask: new Uint8Array(teams * members).fill(1),
    hasPointsMask: new Uint8Array(teams * members).fill(1),
    poolDistances: Float64Array.from({ length: teams * members * poolSize }, () => Math.round(r() * 5000)),
  });
  const fixed = input();
  const config = {
    myTeamIndex: 0,
    poolSize,
    numFutureSamples: 32,
    samplingSeed: 7,
    maxIterations: 20,
    refinementK: 3,
    round2Samples: 4,
    round3Samples: 2,
    round4Samples: 1,
    innerFpIterations: 4,
    innerHungarianSamples: 4,
    lookaheadDepth: 1,
    algorithm: 0,
  };
  const run = () => {
    const progress: number[][] = [];
    const reports: unknown[] = [];
    const out = wasmComputeStrategy(
      fixed.memberCounts,
      fixed.currentDistances,
      fixed.enabledMask,
      fixed.hasPointsMask,
      fixed.poolDistances,
      config,
      (...args: number[]) => progress.push(args),
      (report: unknown) => reports.push(report),
    );
    return { out, progress, reports };
  };

  it('ranks my team’s members, reports progress and one report', () => {
    const { out, progress, reports } = run();
    const numResults = out[0];
    expect(numResults).toBeGreaterThan(0);
    expect(numResults).toBeLessThanOrEqual(members);
    expect(out).toHaveLength(3 + numResults * 4);
    const indices = Array.from({ length: numResults }, (_, i) => out[3 + i * 4]);
    expect(new Set(indices).size).toBe(numResults);
    for (const i of indices) expect(i >= 0 && i < members).toBe(true);
    expect(progress.length).toBeGreaterThan(0);
    expect(reports).toHaveLength(1);
    expect(reports[0]).toMatchObject({ myTeamIndex: 0, numTeamsInField: teams });
  });

  it('is deterministic for a seed, and pinned', () => {
    const a = run();
    const b = run();
    expect(Array.from(b.out)).toEqual(Array.from(a.out));
    expect(sha256(bytesOf(a.out))).toBe('865099e170c80f30bf225446b971f617153ceafd4ecab0ad319fb179dc5e98ed');
    expect(sha256(JSON.stringify(a.reports[0]))).toBe('c0361e62840de955e68a6e059805121269ace7ba0c8531e4cfec7c023d1f46f5');
  });
});

// A fix. Deep mode trapped ("unreachable") when another team had more eligible
// members than mine, and both modes trapped on an empty seed pool. The inputs that trapped are
// pinned from the fixed build. The inputs around them, which never trapped, were pinned from the
// build before the fix, so the fix provably moved nothing else.
describe('wasmComputeStrategy: unequal teams and an empty pool', () => {
  const POOL = 48;
  /** Teams of `sizes` members, mine first. `off` lists ineligible members as `team.member`. */
  const field = (seed: number, sizes: number[], poolSize: number, off: string[] = []) => {
    const r = rng(seed);
    const total = sizes.reduce((a, b) => a + b, 0);
    const currentDistances = new Float64Array(total);
    const enabledMask = new Uint8Array(total).fill(1);
    const hasPointsMask = new Uint8Array(total).fill(1);
    const poolDistances = new Float64Array(total * poolSize);
    let g = 0;
    sizes.forEach((n, t) => {
      for (let m = 0; m < n; m++, g++) {
        if (off.includes(`${t}.${m}`)) {
          enabledMask[g] = 0;
          currentDistances[g] = Number.POSITIVE_INFINITY;
          poolDistances.fill(Number.POSITIVE_INFINITY, g * poolSize, (g + 1) * poolSize);
          continue;
        }
        currentDistances[g] = Math.round(r() * 3000);
        for (let k = 0; k < poolSize; k++) poolDistances[g * poolSize + k] = Math.round(r() * 5000);
      }
    });
    return { memberCounts: Uint32Array.from(sizes), currentDistances, enabledMask, hasPointsMask, poolDistances };
  };
  type Field = ReturnType<typeof field>;
  const config = (poolSize: number, over: Record<string, number>) => ({
    myTeamIndex: 0,
    poolSize,
    numFutureSamples: 32,
    samplingSeed: 7,
    maxIterations: 10,
    refinementK: 4,
    round2Samples: 3,
    round3Samples: 2,
    round4Samples: 2,
    innerFpIterations: 2,
    innerHungarianSamples: 4,
    lookaheadDepth: 1,
    algorithm: 0,
    ...over,
  });
  const run = (f: Field, cfg: Record<string, number>) => {
    const progress: number[][] = [];
    const reports: unknown[] = [];
    const out = wasmComputeStrategy(
      f.memberCounts,
      f.currentDistances,
      f.enabledMask,
      f.hasPointsMask,
      f.poolDistances,
      cfg,
      (...args: number[]) => progress.push(args),
      (report: unknown) => reports.push(report),
    );
    const pin = sha256(`${sha256(bytesOf(out))} ${JSON.stringify(progress)} ${JSON.stringify(reports)}`);
    return { out, progress, reports, pin };
  };

  // Three triggers: my team has fewer eligible members than another.
  const TRIGGERS: Record<string, [seed: number, sizes: number[], off: string[]]> = {
    '2 against 3': [21, [2, 3, 3], []],
    '4 against 5': [22, [4, 5, 4], []],
    '4 against 4, one of mine disabled': [23, [4, 4, 4], ['0.2']],
  };
  /** Pinned from the fixed build: these trapped before it. */
  const FIXED: Record<string, string> = {
    '2 against 3, depth 1': 'ba5067613ef8f8ecf77926fab560f16275932442110496eab47494f108a84de3',
    '2 against 3, depth 2': '063b78b38f48e517974ac89c6a51c03feadaab0c043dff32c6f1e001272bf322',
    '2 against 3, depth 3': '063b78b38f48e517974ac89c6a51c03feadaab0c043dff32c6f1e001272bf322',
    '2 against 3, depth 4': '063b78b38f48e517974ac89c6a51c03feadaab0c043dff32c6f1e001272bf322',
    '4 against 5, depth 1': '64ee383a4dec079252b083e4f19bb4b5f1bbea94288b86af551fcba840c7891e',
    '4 against 5, depth 2': '06920958e95fb6ffede591cb3236e47f01f496831d6ba6d49c02b1ac0686ada2',
    '4 against 5, depth 3': 'e9e20a3bff6d4093d91a391fb4f0e68a657b4fc632fec994dca116dcd2ef9933',
    '4 against 5, depth 4': 'ac51f5ea9add4506e1898861453bf2e63613f3c498042a982ad40bb38882ae65',
    '4 against 4, one of mine disabled, depth 1': '87c463efeeb758aa14bc90ed3803af217746838376a09f17652275a17fb0e871',
    '4 against 4, one of mine disabled, depth 2': 'bfa37ef061e7d4a49d652c6232a629ad494bbc4baa7ec678a45c21859cc4d111',
    '4 against 4, one of mine disabled, depth 3': '9968d354619d64233432ddab0860eb75d80aa088b1f3ddaf05f9743e7d05dbbd',
    '4 against 4, one of mine disabled, depth 4': '9968d354619d64233432ddab0860eb75d80aa088b1f3ddaf05f9743e7d05dbbd',
  };
  for (const [name, [seed, sizes, off]] of Object.entries(TRIGGERS)) {
    const mine = Array.from({ length: sizes[0] }, (_, m) => m).filter((m) => !off.includes(`0.${m}`));
    for (const depth of [1, 2, 3, 4]) {
      const key = `${name}, depth ${depth}`;
      it(`answers ${key}`, () => {
        const { out, progress, reports, pin } = run(field(seed, sizes, POOL, off), config(POOL, { lookaheadDepth: depth }));
        expect(out[0]).toBe(mine.length);
        expect(out).toHaveLength(3 + mine.length * 4);
        expect(Array.from({ length: mine.length }, (_, i) => out[3 + i * 4]).sort()).toEqual(mine);
        expect(progress.length).toBeGreaterThan(0);
        expect(reports).toHaveLength(1);
        expect(reports[0]).toMatchObject({ myTeamIndex: 0, numTeamsInField: sizes.length });
        if (process.env.T029_PRINT) console.info(`T029 FIXED ${JSON.stringify([key, pin])}`);
        expect(pin).toBe(FIXED[key]);
      });
    }
  }

  // An empty pool, where deep mode's refinement or Monte Carlo's report needs pool rows: the
  // kernel's empty bail-out, as for its other unusable inputs.
  const EMPTY_POOL: Record<string, [seed: number, sizes: number[], over: Record<string, number>]> = {
    'deep, depth 2': [24, [3, 3, 3], { lookaheadDepth: 2 }],
    'deep, depth 4, 2 against 3': [25, [2, 3, 3], { lookaheadDepth: 4 }],
    'monte carlo': [24, [3, 3, 3], { algorithm: 1 }],
  };
  for (const [name, [seed, sizes, over]] of Object.entries(EMPTY_POOL)) {
    it(`bails out on an empty pool: ${name}`, () => {
      const { out, progress, reports } = run(field(seed, sizes, 0), config(0, over));
      expect(Array.from(out)).toEqual([0, 0, 1]);
      expect(progress).toEqual([]);
      expect(reports).toEqual([]);
    });
  }

  // Around them, inputs that never trapped: pinned from the build before the fix.
  const UNCHANGED: Record<string, [seed: number, sizes: number[], poolSize: number, over: Record<string, number>, off?: string[]]> = {
    'my team of one against three, depth 2': [26, [1, 3, 3], POOL, { lookaheadDepth: 2 }],
    '2 against 3 with no future samples, depth 2': [21, [2, 3, 3], POOL, { lookaheadDepth: 2, numFutureSamples: 0 }],
    '2 against 3 with no iterations, depth 2': [21, [2, 3, 3], POOL, { lookaheadDepth: 2, maxIterations: 0 }],
    'mine bigger, 3 against 2, depth 3': [27, [3, 2, 2], POOL, { lookaheadDepth: 3 }],
    '3 against 3, depth 4': [28, [3, 3, 3], POOL, { lookaheadDepth: 4 }],
    'monte carlo, 2 against 3': [21, [2, 3, 3], POOL, { algorithm: 1 }],
    'monte carlo, 4 against 5': [22, [4, 5, 4], POOL, { algorithm: 1 }],
    'monte carlo, 4 against 4, one of mine disabled': [23, [4, 4, 4], POOL, { algorithm: 1 }, ['0.2']],
    'an empty pool, deep, depth 1': [24, [3, 3, 3], 0, { lookaheadDepth: 1 }],
    'an empty pool, deep, depth 2 with no refinement': [24, [3, 3, 3], 0, { lookaheadDepth: 2, refinementK: 0 }],
    'an empty pool, deep, depth 2, my team of one': [29, [1, 3, 3], 0, { lookaheadDepth: 2 }],
    'an empty pool, monte carlo, my team of one': [29, [1, 3, 3], 0, { algorithm: 1 }],
  };
  const BEFORE: Record<string, string> = {
    'my team of one against three, depth 2': 'fc36b58fd30ca9dc1d786ee0432f977c44c6a50c7a2dee0ac77304f9fcf0ba3f',
    '2 against 3 with no future samples, depth 2': 'aa4eb72474d51e3d034e79dac1382c25cef5c32e6778b7e62fc685b4610fc1bc',
    '2 against 3 with no iterations, depth 2': 'dedc955617757a04f67dd5702f1bbee8e92ad7e17f50e5dec07fb9ab0c6e959d',
    'mine bigger, 3 against 2, depth 3': '592c5ddfeb8a591e708c8f8bf4d2abf6bb8a1337b8c005bd97f74c560c292b5d',
    '3 against 3, depth 4': 'e838898ac736e3d0bf44ab02a33a44b9596b4ed59cf865f3e691ebf655feba01',
    'monte carlo, 2 against 3': '93b62d204b0680ccd1eaa5aa7282a24bac134c6092275696ce0cfd86203b686e',
    'monte carlo, 4 against 5': '3c77426d4120d921be4d9a57bc16d7dbb390f44efece244ab140d1aa9aacecc4',
    'monte carlo, 4 against 4, one of mine disabled': 'dfa4d70f5a2d75551a955f7cf73b86f6b47df88539d3362f757f53056e766da8',
    'an empty pool, deep, depth 1': 'a72d8bf8a679bb8c96f18e014cda034e0ae436b613ddc87bac2fa28005633eac',
    'an empty pool, deep, depth 2 with no refinement': 'a72d8bf8a679bb8c96f18e014cda034e0ae436b613ddc87bac2fa28005633eac',
    'an empty pool, deep, depth 2, my team of one': 'dbce7637e6438a9b39eddd0cf094bda81c7577bb26ff5c064d60709ca8801c30',
    'an empty pool, monte carlo, my team of one': 'e866aa9b20cef52d9126e1a0c6fb4b91f93ca927e10177792e99c03df897d2cf',
  };
  for (const [name, [seed, sizes, poolSize, over, off]] of Object.entries(UNCHANGED)) {
    it(`is unchanged: ${name}`, () => {
      const { pin } = run(field(seed, sizes, poolSize, off), config(poolSize, over));
      if (process.env.T029_PRINT) console.info(`T029 BEFORE ${JSON.stringify([name, pin])}`);
      expect(pin).toBe(BEFORE[name]);
    });
  }
});
