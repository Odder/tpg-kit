// The @tpg-kit/shell/flags entry: its names, a live FLAGS, undeclared names off, and the names
// typed through declaration merging (D47), the way a tool adds its own.
import { describe, expect, expectTypeOf, it, vi } from 'vitest';
import type { FlagName as EntryFlagName } from '@tpg-kit/shell/flags';
import type { FlagDefinition } from '../types';

// What a tool writes to type the flags its manifest declares.
declare module '@tpg-kit/shell/flags' {
  interface FlagRegistry {
    fairDraw: true;
  }
}

const fairDraw: FlagDefinition = { id: 'fairDraw', default: true, note: 'a test flag, on by default' };

async function freshEntry() {
  vi.resetModules();
  const entry = await import('./index');
  const state = await import('./state');
  return { entry, state };
}

describe('@tpg-kit/shell/flags', () => {
  it('types the names the shell and the tools declare, and nothing else', () => {
    expectTypeOf<EntryFlagName>().toEqualTypeOf<'analysisLinks' | 'fairDraw'>();
    type Enabled = typeof import('./index')['flagEnabled'];
    expectTypeOf<Parameters<Enabled>[0]>().toEqualTypeOf<'analysisLinks' | 'fairDraw'>();
  });

  it('exports its names, and FLAGS follows the declared list', async () => {
    const { entry, state } = await freshEntry();
    expect(Object.keys(entry).sort()).toEqual(['FLAGS', 'flagEnabled', 'flagSnapshot', 'parseFlagOverrides', 'setFlagOverride']);
    expect(entry.FLAGS).toEqual({});
    state.startFlags([fairDraw]);
    expect(entry.FLAGS).toEqual({ fairDraw: true });
    expect(entry.flagEnabled('fairDraw')).toBe(true);
    expect(entry.flagSnapshot()).toEqual({ fairDraw: true });
    expect(entry.parseFlagOverrides('-fairDraw,analysisLinks')).toEqual({ fairDraw: false });
  });

  it('counts two flips made in one tick: the second starts from the first, not from what the signal still shows', async () => {
    localStorage.clear();
    const { entry, state } = await freshEntry();
    const { flush } = await import('solid-js');
    const pairing: FlagDefinition = { id: 'pairingFormats', default: false, note: 'a second test flag, off by default' };
    state.startFlags([fairDraw, pairing]);
    state.setFlagOverride('fairDraw', false);
    state.setFlagOverride('pairingFormats', true);
    // Nothing shows before the flush; both show after it, and both are stored.
    expect(entry.flagSnapshot()).toEqual({ fairDraw: true, pairingFormats: false });
    flush();
    expect(entry.flagSnapshot()).toEqual({ fairDraw: false, pairingFormats: true });
    expect(JSON.parse(localStorage.getItem('tpg_flags') ?? '{}')).toEqual({ fairDraw: false, pairingFormats: true });
    // And a flip back to the shipped value in the same tick as another flip.
    state.setFlagOverride('fairDraw', null);
    state.setFlagOverride('pairingFormats', false);
    flush();
    expect(entry.flagSnapshot()).toEqual({ fairDraw: true, pairingFormats: false });
    expect(JSON.parse(localStorage.getItem('tpg_flags') ?? '{}')).toEqual({ pairingFormats: false });
    localStorage.clear();
  });

  it('reads a name nothing declared as off, before and after the start', async () => {
    const { entry, state } = await freshEntry();
    expect(entry.flagEnabled('analysisLinks')).toBe(false);
    state.startFlags([fairDraw]);
    expect(entry.flagEnabled('analysisLinks')).toBe(false);
    expect(entry.flagSnapshot()).not.toHaveProperty('analysisLinks');
  });
});
