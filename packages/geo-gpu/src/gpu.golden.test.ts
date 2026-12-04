// The WebGPU code against its recording, on the fake GPU (gpu.golden.test-utils.ts says how the
// digests were made). Each scenario gets a fresh copy of the modules (the
// device, the pipelines and the perf settings are module state) and a fresh fake.
//
// Per scenario: [trace events, console lines, results, digest]. 31 scenarios, 1,877 events, 292
// lines, 1,033 results.
import { describe, expect, it, vi } from 'vitest';
import { digest, type Load, runScenario, scenarios } from './gpu.golden.test-utils';
import { digestGoldens } from '../../../tooling/vitest/digests.test-utils';

const golden = digestGoldens(import.meta.url);

const load: Load = async () => {
  vi.resetModules();
  const [api, base] = await Promise.all([import('./index'), import('@tpg-kit/base')]);
  return { api, perfConfig: base.perfConfig };
};

describe('geo-gpu, against the recorded gpu-geo.ts and gpu-midpoints.ts', () => {
  it('runs every recorded scenario', () => {
    golden.keys(
      scenarios().map((s) => s.name),
      'GOLDEN',
    );
  });

  for (const scenario of scenarios()) {
    it(`makes the recorded WebGPU calls, logs and results: ${scenario.name}`, async () => {
      const run = await runScenario(load, scenario);
      golden.check([run.events, run.lines, run.results, digest(run.text)], 'GOLDEN', scenario.name);
      // nothing the fake would refuse, and only the two old shaders compiled
      expect(run.text).not.toContain('s:"validation"');
      expect(run.text).not.toContain('s:"unknown');
    });
  }
});
