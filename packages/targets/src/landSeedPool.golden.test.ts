// E1: the land seed pool when the maps can't load (here: none are installed): a uniform-on-sphere
// pool from the same fixed seed, with a warning, and not cached, so the next request tries the
// maps again. The digest is the recorded pool.

import { describe, expect, it, vi } from 'vitest';
import { digest } from './golden.test-utils';
import { getLandSeedPoolOfSize, isLandSeedPoolReady } from './landSeedPool';
import { digestGoldens } from '../../../tooling/vitest/digests.test-utils';

const golden = digestGoldens(import.meta.url);

describe('the land seed pool without maps', () => {
  it('falls back to the recorded uniform-on-sphere pool, uncached', async () => {
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => {});
    const a = await getLandSeedPoolOfSize(300);
    const b = await getLandSeedPoolOfSize(300);
    golden.check(digest(JSON.stringify(a)), 'POOL');
    expect(b).not.toBe(a);
    expect(b).toEqual(a);
    expect(isLandSeedPoolReady()).toBe(false);
    expect(warn).toHaveBeenCalledTimes(2);
    warn.mockRestore();
  });
});
