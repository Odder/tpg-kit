// E1: the generator gives the recorded targets, seed for seed. Every case in
// golden.test-utils.ts (every target mode and line anchor, bands and wraps, masks, bias, sampling
// modes and scopes, over the world, custom GeoJSON, the OpenStreetMap maps and the Natural Earth
// boundaries) runs through generateTargets under every algorithm id and four seeded streams, and
// through samplePointPool and the rig's path. The digests are the recording of the same cases
// (with robust-predicates 3.0.2, as here).
//
// tpg-gen.v5 keeps the Natural Earth file's order instead of sorting it by name. Off Natural
// Earth it draws exactly what v4 draws; on it, PINNED_V5, from this package (the recording has no v5).

import { beforeAll, describe, expect, it } from 'vitest';
import { digest, fakeOsmMaps, GOLDEN_CASES, NATURAL_EARTH, runCase, runCaseAt, runHelpers } from './golden.test-utils';
import * as targets from './index';
import { digestGoldens } from '../../../tooling/vitest/digests.test-utils';

const golden = digestGoldens(import.meta.url);

const { maps, log } = fakeOsmMaps();
beforeAll(() => {
  targets.setOsmMaps(maps);
  targets.setBoundariesLoader(async () => JSON.parse(JSON.stringify(NATURAL_EARTH)));
});

describe('the generator, against its recording', () => {
  it('pins every case', () => {
    const names = [...GOLDEN_CASES.map((c) => c.name), 'the area helpers', 'the land seed pool'];
    golden.keys(names, 'PINNED');
  });

  for (const c of GOLDEN_CASES) {
    it(c.name, async () => {
      golden.check(digest(await runCase(targets, c, log)), 'PINNED', c.name);
    });
  }

  it('the area helpers', async () => {
    golden.check(digest(await runHelpers(targets)), 'PINNED', 'the area helpers');
  });

  it('the land seed pool', async () => {
    const small = await targets.getLandSeedPoolOfSize(300);
    const big = await targets.getLandSeedPoolOfSize(600);
    expect(big.slice(0, 300)).toEqual(small); // one fixed stream: a bigger pool starts with the smaller one
    expect(await targets.getLandSeedPoolOfSize(300)).toBe(small); // cached
    golden.check(digest(JSON.stringify([small, big])), 'PINNED', 'the land seed pool');
  });
});

describe('v5: the Natural Earth file order', () => {
  it('pins every Natural Earth case', () => {
    golden.keys(
      GOLDEN_CASES.filter((c) => c.dataset === 'natural-earth').map((c) => c.name),
      'PINNED_V5',
    );
  });

  for (const c of GOLDEN_CASES) {
    it(c.name, async () => {
      const v5 = await runCaseAt(targets, c, targets.GEN_ALGO_V5);
      if (c.dataset === 'natural-earth') golden.check(digest(v5), 'PINNED_V5', c.name);
      else expect(v5).toBe(await runCaseAt(targets, c, targets.GEN_ALGO_V4));
    });
  }
});
