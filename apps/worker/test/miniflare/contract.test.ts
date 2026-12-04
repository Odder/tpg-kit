// The contract suite (@tpg-kit/client/contract, 113 scenarios) on the Worker: Miniflare, a fresh
// instance per scenario, on the mock's world (contract-subject.test-utils.ts). Every scenario must
// give the outcome the mock gives, and the same raw answers (statuses, the headers the Worker sets):
// every scenario is judged.
//
// The suite's recording, __fixtures__/contract-goldens.json, holds each scenario's result: every one
// as expected.
//
// An instance takes about a second to be ready with its bucket seeded (R2's first access is most
// of it), so the scenarios run a few at a time: each has its own world and its own instance, and
// nothing in Node is shared between them.
import { expected, scenarios } from '@tpg-kit/client/contract';
import { beforeAll, describe, expect, it } from 'vitest';
import { expectSource, goldenRecorder, recording } from '../../../../tooling/vitest/goldens.test-utils';
import goldenFile from '../__fixtures__/contract-goldens.json';
import { buildWorker } from './build.test-utils';
import { miniflareSubject } from './contract-subject.test-utils';

const SCENARIOS = scenarios();
let script: Promise<string>;
beforeAll(() => {
  script = buildWorker();
});
const subject = miniflareSubject('the Worker', () => script);

/** The scenarios the Worker judged. */
const judged = new Set<string>();
/** Each scenario's result in the golden's form: the Worker gave the expected outcome, or the test failed (and nothing is written). */
const recorder = goldenRecorder(import.meta.url, '../__fixtures__/contract-goldens.json', {
  ids: SCENARIOS.map((s) => s.name),
  format: { build: (recorded, p) => ({ ...p, scenarios: Object.fromEntries(recorded) }) },
});

describe.concurrent('the contract suite on the Worker (Miniflare)', () => {
  for (const s of SCENARIOS) {
    it(s.name, async (ctx) => {
      const outcome = await subject.run(s);
      judged.add(s.name);
      ctx.expect(outcome).toEqual(await expected(s));
      recorder.record(s.name, 'as expected');
    }, 60_000);
  }
});

describe('the run', () => {
  it('judged every scenario', () => {
    expect(SCENARIOS.length).toBe(113);
    expect(judged.size).toBe(SCENARIOS.length);
  });
});

describe.skipIf(recording())('the recorded contract golden', () => {
  const golden = goldenFile as { source: string; scenarios: Record<string, string> };

  it('carries its source, on every scenario', () => {
    expectSource(golden.source);
    expect(Object.keys(golden.scenarios)).toEqual(SCENARIOS.map((s) => s.name));
  });

  it('holds every scenario as expected, as the Worker gives it', () => {
    expect(Object.entries(golden.scenarios).filter(([, r]) => r !== 'as expected')).toEqual([]);
  });
});
