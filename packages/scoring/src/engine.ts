// The engine a published board names as the one that scored it (D48). `@tpg-kit/board`'s
// `buildSnapshot` stamps it on every new board, so a board whose replay comes out differently can
// say it was scored by another version.
//
// `version` is this package's package.json version, written out here: a core package's runtime
// files can't import its own package.json (depcruise's core-src-stays-in-src), and the package
// ships as source, with no build step to fill it in. engine.test.ts pins the two together, so a
// version bump fails the tests until it's made here too.

/** A scoring engine, as a board names it: the package and its version. */
export interface ScoringEngine {
  name: string;
  version: string;
}

/** This engine: `@tpg-kit/scoring` at the version in its package.json. */
export const SCORING_ENGINE: Readonly<ScoringEngine> = Object.freeze({ name: '@tpg-kit/scoring', version: '0.0.0' });
