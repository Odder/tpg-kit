import { describe, it, expect } from 'vitest';
import type { FlagDefinition } from '../types';
import { createFlagRegistry } from './registry';

// Four flags and their shipped values, as a site declares them. Here a note only has to be there.
const SITE_FLAGS: FlagDefinition[] = [
  { id: 'fairDraw', default: false, note: 'lib/flags.ts:29-43' },
  { id: 'pairingFormats', default: false, note: 'lib/flags.ts:45-64' },
  { id: 'analysisLinks', default: false, note: 'lib/flags.ts:66-82' },
  { id: 'botHook', default: false, note: 'lib/flags.ts:84-100' },
];
const { parseFlagOverrides, FLAGS } = createFlagRegistry(SITE_FLAGS);

describe('parseFlagOverrides', () => {
  it('distinguishes a missing param from an empty one', () => {
    // Missing → keep whatever is stored; empty → clear every override.
    expect(parseFlagOverrides(null)).toBeNull();
    expect(parseFlagOverrides('')).toEqual({});
  });

  it('reads on/off tokens, several at a time', () => {
    expect(parseFlagOverrides('fairDraw')).toEqual({ fairDraw: true });
    expect(parseFlagOverrides('-fairDraw')).toEqual({ fairDraw: false });
    expect(parseFlagOverrides(' fairDraw , -fairDraw ')).toEqual({ fairDraw: false });
  });

  it('ignores names that are not flags, so a typo leaves nothing behind', () => {
    expect(parseFlagOverrides('nope,-alsoNope')).toEqual({});
  });

  it('keeps every flag boolean — a flag is on or off, never a string', () => {
    for (const value of Object.values(FLAGS)) expect(typeof value).toBe('boolean');
  });
});
