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

  it('reads a name nothing declared as off, before and after the start', async () => {
    const { entry, state } = await freshEntry();
    expect(entry.flagEnabled('analysisLinks')).toBe(false);
    state.startFlags([fairDraw]);
    expect(entry.flagEnabled('analysisLinks')).toBe(false);
    expect(entry.flagSnapshot()).not.toHaveProperty('analysisLinks');
  });
});
