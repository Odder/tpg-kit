// The handler with fake kernels: what it hands the kernel, what it makes of the kernel's answer,
// and the one load every message waits for.
import { beforeAll, describe, expect, it, vi } from 'vitest';
import { field } from './golden.test-utils';
import { createStrategyHandler, type StrategyKernels } from './strategyWorker';
import type { StrategyReportData, WorkerInput, WorkerOutput } from './types';

beforeAll(() => {
  vi.spyOn(console, 'log').mockImplementation(() => {});
});

const input = (over: Partial<WorkerInput> = {}): WorkerInput => ({
  requestId: 1,
  myTeamId: 'team-b',
  teams: field({ seed: 21, teams: 2, members: 3, poolSize: 4, disabled: ['1.2'] }),
  poolSize: 4,
  numFutureSamples: 16,
  maxIterations: 5,
  samplingSeed: -2,
  refinementK: 2,
  round2Samples: 3,
  round3Samples: 2,
  round4Samples: 1,
  innerFpIterations: 2,
  innerHungarianSamples: 4,
  lookaheadDepth: 2,
  algorithm: 'monteCarlo',
  ...over,
});

const kernels = (over: Partial<StrategyKernels> = {}): StrategyKernels => ({
  init: async () => true,
  computeStrategy: () => Float64Array.of(0, 0, 1),
  threadCount: () => 1,
  ...over,
});

describe('createStrategyHandler', () => {
  it('loads the kernels once, on the first message, and every message waits for that load', async () => {
    let loaded!: () => void;
    const init = vi.fn(() => new Promise<void>((resolve) => (loaded = resolve)));
    const posts: WorkerOutput[] = [];
    const handle = createStrategyHandler(kernels({ init }), (m) => posts.push(m));
    const first = handle(input({ requestId: 1 }));
    const second = handle(input({ requestId: 2 }));
    await Promise.resolve();
    expect(init).toHaveBeenCalledTimes(1);
    expect(posts).toEqual([]);
    loaded();
    await Promise.all([first, second]);
    await handle(input({ requestId: 3 }));
    expect(init).toHaveBeenCalledTimes(1);
    expect(posts.map((p) => [p.requestId, p.type])).toEqual([
      [1, 'done'],
      [2, 'done'],
      [3, 'done'],
    ]);
  });

  it('hands the kernel flat arrays and its config, and decodes the ranking', async () => {
    const calls: unknown[][] = [];
    const report = {
      teams: [],
      myCandidates: [],
      averageGame: null,
      myTeamIndex: 1,
      numTeamsInField: 2,
      numRound1Samples: 4,
      iterationsRun: 3,
    } satisfies StrategyReportData;
    const computeStrategy: StrategyKernels['computeStrategy'] = (...args) => {
      calls.push(args);
      const [, , , , , , progress, done] = args;
      progress(0, 1, 5, 0);
      progress(0, 2, 5, 1);
      progress(1, 1, 2, 0);
      done(report);
      // two results: member 1, then member 0 (my team is the second; its third member is disabled)
      return Float64Array.of(2, 3, 1, 1, 0.5, 3, 3.5, 0, 0.25, 1, 1.25);
    };
    const posts: WorkerOutput[] = [];
    const msg = input();
    await createStrategyHandler(kernels({ computeStrategy }), (m) => posts.push(m))(msg);

    const [memberCounts, current, enabled, hasPoints, pool, config] = calls[0] as [
      Uint32Array,
      Float64Array,
      Uint8Array,
      Uint8Array,
      Float64Array,
      Record<string, number>,
    ];
    expect(Array.from(memberCounts)).toEqual([3, 3]);
    const members = msg.teams.flatMap((t) => t.members);
    expect(Array.from(current)).toEqual(members.map((m) => m.currentDistance));
    expect(Array.from(enabled)).toEqual([1, 1, 1, 1, 1, 0]);
    expect(Array.from(hasPoints)).toEqual([1, 1, 1, 1, 1, 1]);
    expect(Array.from(pool)).toEqual(members.flatMap((m) => Array.from(m.poolDistances)));
    expect(config).toEqual({
      myTeamIndex: 1,
      poolSize: 4,
      numFutureSamples: 16,
      samplingSeed: -2 >>> 0,
      maxIterations: 5,
      refinementK: 2,
      round2Samples: 3,
      round3Samples: 2,
      round4Samples: 1,
      innerFpIterations: 2,
      innerHungarianSamples: 4,
      lookaheadDepth: 2,
      algorithm: 1, // monteCarlo
    });

    const mine = msg.teams[1].members;
    expect(posts).toEqual([
      { type: 'progress', requestId: 1, phase: 'fp', step: 1, totalSteps: 5, converged: false },
      { type: 'progress', requestId: 1, phase: 'fp', step: 2, totalSteps: 5, converged: true },
      { type: 'progress', requestId: 1, phase: 'refining', step: 1, totalSteps: 2, converged: false },
      {
        type: 'done',
        requestId: 1,
        recommendations: [
          // two of my members are eligible, so one future round: the sum is that round's points
          {
            memberId: mine[1].id,
            memberName: mine[1].name,
            currentDistance: mine[1].currentDistance,
            currentPoints: 0.5,
            expectedFuturePointsPerRound: 3,
            totalExpectedPoints: 3.5,
            rank: 1,
          },
          {
            memberId: mine[0].id,
            memberName: mine[0].name,
            currentDistance: mine[0].currentDistance,
            currentPoints: 0.25,
            expectedFuturePointsPerRound: 1,
            totalExpectedPoints: 1.25,
            rank: 2,
          },
        ],
        iterationsRun: 3,
        converged: true,
        report,
      },
    ]);
  });

  it('turns a failed load or a throwing kernel into an error reply', async () => {
    const posts: WorkerOutput[] = [];
    const failing = createStrategyHandler(kernels({ init: () => Promise.reject('no module') }), (m) => posts.push(m));
    await failing(input({ requestId: 4 }));
    await failing(input({ requestId: 5 }));
    const throwing = createStrategyHandler(
      kernels({
        computeStrategy: () => {
          throw new Error('kernel broke');
        },
      }),
      (m) => posts.push(m),
    );
    await throwing(input({ requestId: 6 }));
    expect(posts).toEqual([
      { type: 'error', requestId: 4, error: 'no module' },
      { type: 'error', requestId: 5, error: 'no module' },
      { type: 'error', requestId: 6, error: 'kernel broke' },
    ]);
  });
});
