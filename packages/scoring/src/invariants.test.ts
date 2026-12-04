// The compiler keeps the backup format and the explanations complete. These run when
// `pnpm typecheck` compiles the tests: each @ts-expect-error fails the typecheck the day the
// incomplete object below it stops being an error, and each expectTypeOf pins a vocabulary's keys
// to exactly its union.
//
// - Field coverage: context-yaml.test.ts's EVERY_FIELD is a Record over keyof HostConfig, so a new
//   HostConfig field doesn't compile until the YAML code and the maximal fixture carry it.
// - Explanation coverage: scoring-explain.ts's vocabularies are Records over their unions, so a new
//   term kind or setting doesn't compile until it's explained.

import type { TargetMode } from '@tpg-kit/geo';
import { describe, expect, expectTypeOf, it } from 'vitest';
import {
  BASIS_RULE,
  FORMAT_RULE,
  FORMAT_SHORT,
  MEASURE_RULE,
  TARGET_RULE,
  TEAM_RULE,
  TERM_EXPLAINERS,
  TIE_RULE,
  type FormatMode,
  type GauntletBasis,
  type HostConfig,
  type ScorerKind,
  type ScoreTermKind,
  type TeamMode,
  type TieMode,
} from './index';

describe('field coverage', () => {
  it('a list of HostConfig fields that misses one does not compile', () => {
    // @ts-expect-error: a Record over keyof HostConfig needs every field, as EVERY_FIELD does
    const partial: Record<keyof HostConfig, true> = { id: true, name: true };
    expect(Object.keys(partial)).toEqual(['id', 'name']);
  });
});

describe('explanation coverage', () => {
  it('keys each vocabulary on exactly its union', () => {
    expectTypeOf<keyof typeof TERM_EXPLAINERS>().toEqualTypeOf<ScoreTermKind>();
    expectTypeOf<keyof typeof MEASURE_RULE>().toEqualTypeOf<ScorerKind>();
    expectTypeOf<keyof typeof TARGET_RULE>().toEqualTypeOf<TargetMode>();
    expectTypeOf<keyof typeof TIE_RULE>().toEqualTypeOf<TieMode>();
    expectTypeOf<keyof typeof TEAM_RULE>().toEqualTypeOf<TeamMode>();
    expectTypeOf<keyof typeof BASIS_RULE>().toEqualTypeOf<GauntletBasis>();
    expectTypeOf<keyof typeof FORMAT_RULE>().toEqualTypeOf<FormatMode>();
    expectTypeOf<keyof typeof FORMAT_SHORT>().toEqualTypeOf<FormatMode>();
  });

  it('a vocabulary that misses a member does not compile', () => {
    const { review: _review, ...noReview } = TERM_EXPLAINERS;
    // @ts-expect-error: TERM_EXPLAINERS needs every ScoreTermKind
    const terms: typeof TERM_EXPLAINERS = noReview;
    const { midpoint: _midpoint, ...noMidpoint } = MEASURE_RULE;
    // @ts-expect-error: MEASURE_RULE needs every ScorerKind
    const measure: typeof MEASURE_RULE = noMidpoint;
    const { circle: _circle, ...noCircle } = TARGET_RULE;
    // @ts-expect-error: TARGET_RULE needs every TargetMode
    const target: typeof TARGET_RULE = noCircle;
    const { none: _none, ...noNone } = TIE_RULE;
    // @ts-expect-error: TIE_RULE needs every TieMode
    const tie: typeof TIE_RULE = noNone;
    const { any: _any, ...noAny } = TEAM_RULE;
    // @ts-expect-error: TEAM_RULE needs every TeamMode
    const team: typeof TEAM_RULE = noAny;
    const { rollingSum: _rollingSum, ...noRollingSum } = BASIS_RULE;
    // @ts-expect-error: BASIS_RULE needs every GauntletBasis
    const basis: typeof BASIS_RULE = noRollingSum;
    const { swiss: _swiss, ...noSwiss } = FORMAT_RULE;
    // @ts-expect-error: FORMAT_RULE needs every FormatMode
    const format: typeof FORMAT_RULE = noSwiss;
    const { group: _group, ...noGroup } = FORMAT_SHORT;
    // @ts-expect-error: FORMAT_SHORT needs every FormatMode
    const short: typeof FORMAT_SHORT = noGroup;
    expect([terms, measure, target, tie, team, basis, format, short].map((v) => Object.keys(v).length)).toEqual([7, 2, 2, 2, 2, 2, 4, 4]);
  });

  it('explains every member at run time too', () => {
    expect(Object.keys(TERM_EXPLAINERS).sort()).toEqual(['constant', 'custom', 'distance', 'meters', 'rank', 'rankValue', 'review', 'when']);
    expect(Object.keys(MEASURE_RULE).sort()).toEqual(['closest', 'furthest', 'midpoint']);
    expect(Object.keys(TARGET_RULE).sort()).toEqual(['circle', 'line', 'point']);
    expect(Object.keys(TIE_RULE).sort()).toEqual(['dense', 'none', 'standard']);
    expect(Object.keys(TEAM_RULE).sort()).toEqual(['all', 'any', 'individual']);
    expect(Object.keys(BASIS_RULE).sort()).toEqual(['rollingAvg', 'rollingSum', 'round']);
    expect(Object.keys(FORMAT_RULE).sort()).toEqual(['gauntlet', 'group', 'standard', 'swiss', 'tournament']);
    expect(Object.keys(FORMAT_SHORT).sort()).toEqual(['gauntlet', 'group', 'standard', 'swiss', 'tournament']);
  });
});
