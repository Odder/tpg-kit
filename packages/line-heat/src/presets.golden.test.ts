// The presets against their recording: the same settings and fields bit for bit, except the source
// line, which no longer names the board's host (D24).
import { expect, it } from 'vitest';
import { canon, digest } from './golden.test-utils';
import { europeanLines, presets } from './presets';
import { digestGoldens } from '../../../tooling/vitest/digests.test-utils';

/** The fixture's GOLDEN, the recorded presets(): the settings, and every preset without its source line. */
const golden = digestGoldens(import.meta.url);

it('gives the recorded presets, with the source line generalised', () => {
  const ps = presets();
  golden.check(
    {
      count: ps.length,
      settings: digest(canon(ps[0].settings)),
      withoutSource: digest(canon(ps.map(({ source: _source, ...rest }) => rest))),
      keys: Object.keys(ps[0]),
    },
    'GOLDEN',
  );
  expect(ps[0].source).toBe('CG — rebuilt from the board');
});

it('makes a fresh preset every call', () => {
  const a = europeanLines(),
    b = europeanLines();
  expect(a).not.toBe(b);
  expect(a.settings).not.toBe(b.settings);
  expect(a.settings.exclusions).not.toBe(b.settings.exclusions);
  expect(canon(a)).toBe(canon(b));
});
