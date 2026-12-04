// The package against its recording. Every board baked, live round folded, replay, breakdown,
// survival reading and link in golden.test-utils.ts's corpus digests to the recorded digest for
// the same cases. The land check, the analysisLinks flag and the origin are the options the app
// passes, set to the values the recording ran with.
//
// Pinned so no machine changes the digests: the default locale (en-US, as the recording had; the
// engine's recaps use toLocaleString() and the name sort localeCompare() with no locale named)
// and the time zone (UTC).
//
// A board baked here records the scoring engine (D48: `engine`). The corpus bakes through a wrapper
// that takes the field off and checks it, so the digests don't change with the engine's version, and
// a board without the field (every board published before D48) still reads, replays and folds.

import { createHmac } from 'node:crypto';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { pinDefaultLocale } from './default-locale.test-utils';
import {
  COMPETITION_CASES,
  REGISTRY,
  LIVE_ID_ACCOUNTS,
  SALTS,
  competition,
  goldenDigests,
  nameOf,
  usesLand,
  type GoldenApi,
  type GoldenHooks,
} from './golden.test-utils';
import * as board from './index';
import { computeRoundOutcome, competitorKey, FORMULA_PRESETS, SCORING_ENGINE } from '@tpg-kit/scoring';
import { getDestination } from '@tpg-kit/geo';
import { digestGoldens } from '../../../tooling/vitest/digests.test-utils';

const golden = digestGoldens(import.meta.url);

/** What the corpus exercised when it was recorded: the same counts here mean the same paths ran. */
const COVERAGE: Record<string, number> = {
  bakes: 608,
  bakesRefused: 192,
  botCompetitions: 64,
  breakdownRows: 1369,
  competitions: 200,
  distanceOnly: 168,
  folds: 800,
  foldsUnchanged: 400,
  gauntletLive: 348,
  landFormulas: 53,
  links: 3288,
  replayDiffers: 2,
  replayMatches: 1369,
  replayRows: 1371,
};

/** Rows the replay test compares, and the manual ties it only counts. */
const REPLAYED = [1439, 26];

/** The corpus's bakes that succeed (COVERAGE's 608, and the 200 the breakdowns bake afresh): each records the engine. */
const STAMPED = 808;

const hooks: GoldenHooks = {
  land: (isLand) => (isLand ? { isLand } : {}),
  links: (choice) => choice,
};

const api: GoldenApi = { ...board, computeRoundOutcome, competitorKey, FORMULA_PRESETS, getDestination };

let restoreLocale: () => void;
let tz: string | undefined;
beforeAll(() => {
  tz = process.env.TZ;
  process.env.TZ = 'UTC';
  restoreLocale = pinDefaultLocale();
});
afterAll(() => {
  restoreLocale();
  if (tz === undefined) delete process.env.TZ;
  else process.env.TZ = tz;
});

describe('the board core against the recording', () => {
  it('gives every batch of the corpus its recorded digest', async () => {
    const stamps: unknown[] = [];
    const bakedAsBefore: GoldenApi = {
      ...api,
      buildSnapshot: (args) => {
        const { engine, ...before } = board.buildSnapshot(args);
        stamps.push(engine);
        return before;
      },
    };
    const { digests, coverage } = await goldenDigests(bakedAsBefore, hooks);
    golden.check(digests, 'PINNED');
    expect(coverage).toEqual(COVERAGE);
    expect(stamps).toEqual(Array.from({ length: STAMPED }, () => SCORING_ENGINE));
  });
});

describe('replay = board, over the whole corpus', () => {
  // Every round of every competition (teams, pairs, golf, bot players with their public ids),
  // published with its rules and replayed through the Scoring page's sandbox with the same land
  // check the host scored it with: each row's place and points come back as published. The one
  // kind of row the sandbox doesn't model is a host's manual tie (a "score as" link: it isn't a
  // spot), so those rows are counted, not compared; the digests above pin them to the recording.
  it('reproduces every published row, a manual tie aside', async () => {
    let rows = 0;
    let manualTies = 0;
    for (let i = 0; i < COMPETITION_CASES; i++) {
      const c = competition(api, hooks, i);
      const publicIds = await board.bakePublicIds(REGISTRY, c.rounds, c.teams, c.format, SALTS[0]);
      const snap = board.buildSnapshot({
        title: c.title,
        rounds: c.rounds,
        format: c.format,
        teams: c.teams,
        nameOf,
        scorer: c.settings.scorer,
        lowerWins: !!c.settings.lowerWins,
        status: 'live',
        includeImages: false,
        generatedAt: 1,
        scoring: c.settings,
        publicIds,
      });
      for (const round of snap.rounds) {
        const rules = board.rulesForRound(snap, round.index);
        if (!rules || round.rows.length === 0) continue;
        const options = c.land ? { isLand: c.land } : {};
        const result = board.scoreSandbox(rules, undefined, board.sandboxRoundOf(round), board.entriesFromRound(round), options);
        const byId = new Map(result.rows.map((r) => [r.id, r]));
        round.rows.forEach((row, k) => {
          if (row.scoreAs?.tiedWith) {
            manualTies++;
            return;
          }
          const replayed = byId.get(`r${k + 1}`)!;
          expect([replayed.rank, replayed.points], `competition ${i} round ${round.index} row ${k}`).toEqual([row.rank, row.points]);
          expect(replayed.distanceKm).toBeCloseTo(row.distanceKm, 9);
          rows++;
        });
      }
    }
    expect([rows, manualTies]).toEqual(REPLAYED);
  });

  it('needs the land check on both sides: without it, a land formula replays differently', () => {
    let differs = 0;
    for (let i = 0; i < COMPETITION_CASES && differs === 0; i++) {
      const c = competition(api, hooks, i);
      if (!c.land || !usesLand(c.settings) || c.bots) continue;
      const snap = board.buildSnapshot({
        title: c.title,
        rounds: c.rounds,
        format: c.format,
        teams: c.teams,
        nameOf,
        scorer: c.settings.scorer,
        lowerWins: !!c.settings.lowerWins,
        status: 'live',
        includeImages: false,
        generatedAt: 1,
        scoring: c.settings,
      });
      for (const round of snap.rounds) {
        const rules = board.rulesForRound(snap, round.index);
        if (!rules || round.rows.length === 0) continue;
        const withLand = board.scoreSandbox(rules, undefined, board.sandboxRoundOf(round), board.entriesFromRound(round), { isLand: c.land });
        const without = board.scoreSandbox(rules, undefined, board.sandboxRoundOf(round), board.entriesFromRound(round));
        if (JSON.stringify(withLand.rows.map((r) => r.points)) !== JSON.stringify(without.rows.map((r) => r.points))) differs++;
      }
    }
    expect(differs).toBeGreaterThan(0);
  });
});

describe('livePlayerId', () => {
  it('is HMAC-SHA-256 of the account under the board salt, its first 16 bytes in base64url', async () => {
    for (const salt of SALTS) {
      for (const account of LIVE_ID_ACCOUNTS) {
        const key = Buffer.from(salt.replace(/-/g, '+').replace(/_/g, '/'), 'base64');
        const mac = createHmac('sha256', key).update(account, 'utf8').digest().subarray(0, 16).toString('base64url');
        expect(await board.livePlayerId(account, salt)).toBe(`p-h-${mac}`);
      }
    }
  });
});
