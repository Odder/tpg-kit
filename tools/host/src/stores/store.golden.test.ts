// The host store against its recording (__fixtures__/store-goldens.json). Every case in
// store.cases.test-utils.ts, played on fresh copies of the store, must give exactly the recorded
// lines: what each call returned, each tab's notices, and every record of the host database after
// every step. The land check is "north of the equator is land", here and in the recording: the
// shell's isPointOnLand is mocked to that.
//
// Ten cases race a change against a round another tab has just locked (D63): an edit (D63's case) or
// a removal (of a submission, a target or an elimination, or through the submissions set whole), and
// the round's other inputs (Generate, a bot row, the bot's round and its setup, the Fair Draw, the
// times and a bot link's unhooking, a history round's roster). The store drops each change whole with
// a notice; the describes below pin that, from each case's race step on.
import { describe, expect, it, vi } from 'vitest';
import { goldenRecorder, recording, withoutMeta } from '../../../../tooling/vitest/goldens.test-utils';
import goldens from './__fixtures__/store-goldens.json';
import { stamps } from '../engine-stamps.test-utils';
import { SCORING_ENGINE } from '@tpg-kit/scoring';
import {
  D63_BOT_ROUND_CASE,
  D63_BOT_ROW_CASE,
  D63_CASE,
  D63_ELIMINATION_CASE,
  D63_GENERATE_CASE,
  D63_ROSTER_CASE,
  D63_SET_CASE,
  D63_SETTINGS_CASE,
  D63_STEPS,
  D63_SUBMISSION_CASE,
  D63_TARGET_CASE,
  type HostStore,
  playStore,
  storeCases,
} from './store.cases.test-utils';

vi.mock('@tpg-kit/shell/settings', async (importOriginal) => ({
  ...(await importOriginal<object>()),
  isPointOnLand: (lat: number, _lng: number) => lat >= 0,
}));

const cases = storeCases();
const recorded = goldens as unknown as Record<string, string[]>;
const recorder = goldenRecorder(import.meta.url, './__fixtures__/store-goldens.json', { ids: cases.map((c) => c.name) });

async function load(): Promise<HostStore> {
  vi.resetModules();
  return import('./host');
}

/** A D63 case's recorded lines from its race step on. */
const fromStep = (name: string): string[] => recorded[name].slice(recorded[name].indexOf(`-- ${D63_STEPS[name]}`));

/** Context X's review records (side.reviews) as saved at the step, from the record line written there. */
// biome-ignore lint/suspicious/noExplicitAny: a record read back from its line
function reviewsAt(lines: string[]): Record<string, any> | undefined {
  const head = '  ctx:ctx-x = ';
  const line = lines.find((l) => l.startsWith(head));
  return line ? JSON.parse(line.slice(head.length)).side.reviews : undefined;
}

const QUIET = '  a: on "ctx-x", notices []';
const DROPPED = (n: number) =>
  `  b: on "ctx-x", notices ["dropped: ${n} change${n > 1 ? 's were' : ' was'} dropped: what they edited was removed in another tab."]`;

describe('the host store matches its recording', () => {
  it.skipIf(recording())('has a golden for every case and a case for every golden', () => {
    expect(Object.keys(withoutMeta(recorded)).sort()).toEqual(cases.map((c) => c.name).sort());
    expect(cases.length).toBe(24);
    for (const name of Object.keys(D63_STEPS)) expect(recorded[name]?.indexOf(`-- ${D63_STEPS[name]}`), name).toBeGreaterThan(0);
  });

  it.each(cases.map((c) => [c.name, c] as const))('%s', async (_name, c) => {
    const got = await playStore(c, load);
    if (!recorder.record(c.name, got)) expect(got).toEqual(recorded[c.name]);
  });
});

describe.skipIf(recording())('D63: an edit to a round another tab has just locked', () => {
  it('is dropped with a notice: the round keeps what it was locked with', () => {
    const lines = fromStep(D63_CASE);
    // b excluded a submission and added one in the round a had just locked, and changed the season:
    // the two edits to the round are dropped with the database's notice, the round keeps what it was
    // locked with (as its frozen outcome always did), and the season, which isn't the round's, changes.
    expect(lines.slice(1, 3)).toEqual([QUIET, DROPPED(2)]);
    expect(lines).toContain('b posts = ["m-x","m2-x"]');
    expect(lines).toContain('saved rounds = ["10 locked: m-x, m2-x"]');
    expect(lines).toContain('a rounds = ["10 locked: player-x 4958, player-x2 4950"]');
    expect(lines).toContain('seasons = [42,42]');
    // The exclusion also wrote m-x's review record, beside the round (side.reviews): it is dropped with
    // the round's half, so the edit is dropped whole.
    expect(reviewsAt(lines)).toEqual({});
  });
});

describe.skipIf(recording())('D63: a removal from a round another tab has just locked', () => {
  it('of a submission: dropped whole with a notice, its review record kept', () => {
    const lines = fromStep(D63_SUBMISSION_CASE);
    expect(lines.slice(1, 3)).toEqual([QUIET, DROPPED(1)]);
    expect(lines).toContain('b posts = ["m-x","m2-x"]');
    expect(lines).toContain('saved rounds = ["10 locked: m-x, m2-x"]');
    expect(Object.values(reviewsAt(lines) ?? {}).map((r) => [r.reviewed, r.excluded])).toEqual([[true, false]]);
    // The round was locked with m-x in it.
    expect(lines).toContain('b rounds = ["10 locked: player-x 4958, player-x2 4950"]');
  });

  it('of a target: dropped with a notice', () => {
    const lines = fromStep(D63_TARGET_CASE);
    expect(lines.slice(1, 3)).toEqual([QUIET, DROPPED(1)]);
    expect(lines).toContain('b targets = ["1, 1","2, 2"]');
    expect(lines).toContain('saved targets = ["10 locked: 1, 1 | 2, 2"]');
  });

  it('of an elimination: dropped with a notice', () => {
    const lines = fromStep(D63_ELIMINATION_CASE);
    expect(lines.slice(1, 3)).toEqual([QUIET, DROPPED(1)]);
    expect(lines).toContain('b eliminations = ["p-x"]');
    expect(lines).toContain('saved eliminations = ["10 locked: p-x"]');
  });

  it('through the submissions set whole: dropped with a notice', () => {
    const lines = fromStep(D63_SET_CASE);
    expect(lines.slice(1, 3)).toEqual([QUIET, DROPPED(1)]);
    expect(lines).toContain('b posts = ["m-x","m2-x"]');
    expect(lines).toContain('saved rounds = ["10 locked: m-x, m2-x"]');
  });
});

describe.skipIf(recording())("D63: a round's other inputs, on a round another tab has just locked", () => {
  it("Generate: dropped with a notice, the locked round's targets kept", () => {
    const lines = fromStep(D63_GENERATE_CASE);
    expect(lines.slice(1, 3)).toEqual([QUIET, DROPPED(1)]);
    expect(lines).toContain('b targets = ["1, 1"]');
    expect(lines).toContain('saved targets = ["10 locked: point 1, 1"]');
  });

  it("a bot row's decision: dropped with a notice, the locked round's submissions kept", () => {
    const lines = fromStep(D63_BOT_ROW_CASE);
    expect(lines.slice(1, 3)).toEqual([QUIET, DROPPED(1)]);
    expect(lines).toContain('b posts = ["m-x","m2-x"]');
    expect(lines).toContain('saved rounds = ["10 locked: m-x, m2-x"]');
  });

  it("the bot's round and its setup: both dropped whole, the newcomer too", () => {
    const lines = fromStep(D63_BOT_ROUND_CASE);
    // All or nothing: the bot's post and the registry's newcomer it brought go together.
    expect(lines.slice(1, 3)).toEqual([QUIET, DROPPED(2)]);
    expect(lines).toContain('b posts = ["m-x","m2-x"]');
    expect(lines).toContain('players = [[],[]]');
    expect(lines).toContain('saved rounds = ["10 locked: m-x, m2-x"]');
    expect(lines).toContain('saved targets = ["10 locked: point "]');
    expect(lines).toContain('saved round fields = [[10,"locked",null,null]]');
  });

  it("the Fair Draw, the times and a bot link's unhooking: each dropped with a notice, the link itself kept", () => {
    const lines = fromStep(D63_SETTINGS_CASE);
    expect(lines.slice(1, 3)).toEqual([QUIET, DROPPED(3)]);
    expect(lines).toContain('saved round fields = [[10,"locked",null,null,"bot-round-x"]]');
    expect(lines).toContain('saved link = ["game-x",7]');
  });

  it("a history round's roster: dropped with the approval it follows from", () => {
    const lines = fromStep(D63_ROSTER_CASE);
    // Two edits: the approval (roundInputEdit) and the roster it brings, live and the round's.
    expect(lines.slice(1, 3)).toEqual([QUIET, DROPPED(2)]);
    expect(lines).toContain('saved teams = ["t-x","t2-x"]');
    expect(lines).toContain('saved round teams = ["10 locked: t-x, t2-x","11 active: t-x, t2-x"]');
    expect(reviewsAt(lines)).toEqual({});
  });
});

describe.skipIf(recording())('the engine a locked round names (D50), which the golden leaves out', () => {
  it('a round the store locks names this engine where it is stored', () => {
    // engine-stamps.test-utils.ts takes each off what the cases write and keeps it here: the golden doesn't follow the engine's version.
    expect([...new Set(stamps.map((s) => s.in))].sort()).toEqual(['record']);
    for (const s of stamps) expect(s.engine, s.in).toEqual(SCORING_ENGINE);
  });
});
