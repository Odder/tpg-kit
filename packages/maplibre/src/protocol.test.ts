// The claim on a protocol, and the two structural types: maplibre-gl and a DOM Worker are what the
// clients take, as they are (the typecheck of this file is the check).
import type * as maplibre from 'maplibre-gl';
import { describe, expect, it } from 'vitest';
import { claimProtocol, type ProtocolHost, type WorkerLike } from './protocol';

// Compile-time: these two lines fail the typecheck if maplibre-gl 5.x or a DOM Worker stop fitting.
export const fromMaplibre = (m: typeof maplibre): ProtocolHost => m;
export const fromWorker = (w: Worker): WorkerLike => w;

const host = (): ProtocolHost => ({ addProtocol: () => {}, removeProtocol: () => {} });

describe('claimProtocol', () => {
  it('gives a protocol on a host to one claim at a time', () => {
    const h = host();
    const release = claimProtocol(h, 'tpgradius');
    expect(() => claimProtocol(h, 'tpgradius')).toThrow('tpgradius:// is already claimed on this MapLibre by another client; dispose() that one first');
    release();
    const again = claimProtocol(h, 'tpgradius');
    expect(typeof again).toBe('function');
  });

  it('keeps protocols and hosts apart', () => {
    const a = host();
    const b = host();
    claimProtocol(a, 'tpgradius');
    expect(() => claimProtocol(a, 'tpghash')).not.toThrow();
    expect(() => claimProtocol(b, 'tpgradius')).not.toThrow();
  });

  it('frees a claim once, however often it is released', () => {
    const h = host();
    const first = claimProtocol(h, 'tpghash');
    first();
    const second = claimProtocol(h, 'tpghash');
    first(); // a stale release must not free the second claim
    expect(() => claimProtocol(h, 'tpghash')).toThrow('already claimed');
    second();
    expect(() => claimProtocol(h, 'tpghash')).not.toThrow();
  });
});
