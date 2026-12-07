// workOutContract: what a verifier calls on a contract from outside before it takes it. A real
// contract passes and is left as it was; a value with a contract's first two fields that isn't one
// throws here, where the verifier's own `try` is.
import { describe, expect, it } from 'vitest';
import { DESCRIBE_CASES } from './golden.test-utils';
import { buildContract, type FairDrawContract, workOutContract } from './index';

const contract = (generation = DESCRIBE_CASES[0].generation) => buildContract({ drawTimeUtc: '2030-01-01T00:00:00Z', seed: 'note-a', generation });
/** Something a paste or a store could hold, taken as a contract the way a verifier's first look takes it. */
const taken = (value: unknown) => value as FairDrawContract;

describe('workOutContract', () => {
  it('passes every contract the describe cases build, and leaves each as it was', () => {
    for (const { name, generation } of DESCRIBE_CASES) {
      const c = contract(generation);
      const before = JSON.stringify(c);
      expect(workOutContract(c), name).toBeUndefined();
      expect(JSON.stringify(c), name).toBe(before);
    }
  });

  it('passes a contract that came through JSON, as a paste and a stored draw do', () => {
    expect(() => workOutContract(JSON.parse(JSON.stringify(contract())))).not.toThrow();
  });

  it('throws for the two fields a verifier’s first look asks for, and nothing else', () => {
    const nearly = { generation: {}, target: { drawTimeUtc: '2030-01-01T00:00:00Z' } };
    expect(() => workOutContract(taken(nearly))).toThrow(TypeError);
    expect(() => workOutContract(taken(nearly))).toThrow(/chainHash/);
  });

  it('throws for a contract cut short: no beacon, a beacon with no chain, a chain that is no text', () => {
    const whole = JSON.parse(JSON.stringify(contract())) as Record<string, unknown>;
    const { beacon: _beacon, ...noBeacon } = whole;
    expect(() => workOutContract(taken(noBeacon))).toThrow(TypeError);
    expect(() => workOutContract(taken({ ...whole, beacon: {} }))).toThrow(TypeError);
    expect(() => workOutContract(taken({ ...whole, beacon: { chainHash: 42 } }))).toThrow(TypeError);
  });

  it('throws for no generation settings and for no target', () => {
    const whole = JSON.parse(JSON.stringify(contract())) as Record<string, unknown>;
    const { generation: _generation, ...noGeneration } = whole;
    const { target: _target, ...noTarget } = whole;
    expect(() => workOutContract(taken(noGeneration))).toThrow(TypeError);
    expect(() => workOutContract(taken(noTarget))).toThrow(TypeError);
  });
});
